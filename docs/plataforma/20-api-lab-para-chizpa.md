---
title: API de WiwoLab para Chizpa (diseño y estado)
fecha: 2026-12-28
---

# 20. API de WiwoLab para Chizpa (diseño y estado)

Estado: el lado de Chizpa de las fases F4 y F6 está implementado (ver §7); la API de Lab se consume según su contrato (`docs/partner-api.md` y `partner-api.openapi.yaml` en el repo de Lab). El resto del documento es el diseño original: §7 manda donde difieran. Convención: **[V]** verificado en código; **[S]** supuesto o por confirmar.

## 0. Punto de partida

**Lab (WiwoLab)**
- Hoy no tiene API pública, API keys ni organizaciones. La auth es Firebase→JWT. [V]
- El saldo de cada usuario está en `users.balance/held`, con ledger `credit_transactions` y `credit_reservations`. 1 crédito = 1000 millicréditos. [V]
- `CreditsService` ofrece `reserveFixed`, `settle`, `settleChat` y `release` (`apps/api/src/modules/credits/credits.service.ts:94,188,180,198`). [V]
- Las imágenes se generan de forma síncrona dentro del request (`images.service.ts:308`, que reserva `priceMilli × count`). La clave de idempotencia es `randomUUID()`, así que no se puede dar desde fuera. [V]
- El servicio inyecta la marca del proyecto (`images.service.ts:300`). [V]
- El precio de cada modelo vive en código (`image-models.ts:80`, `priceMilli`). `cost_rules` y `PricingService` son código muerto. [V]
- El costo real queda en `AiUsage.costMicroUsd` (`packages/db/prisma/schema.prisma:1130`), y `Generation` guarda `creditsCharged` y `providerCostMicroUsd` (`:1026`). [V]
- Hay `ThrottlerModule` en `app.module.ts:42` y una utilidad anti-SSRF `requestPublic` en `modules/turbo-api/public-url.ts:173`. [V]

**Chizpa**
- El precio al usuario es fijo por operación (`credit_costs`, en centésimas): imagen = 1 crédito (doc 08). [V]
- Flujo de cobro: `reserve` (agente, `apps/agent/src/agent/tools.ts:142`) → `capture` en el worker (`apps/worker/src/processors/generation.ts:47`), o `release` si falla (`:67,107`). [V]
- `capture` **recorta al monto reservado** (`packages/credits/src/ledger.ts:268`): nunca cobra más de lo retenido. [V]
- El costo para Chizpa se registra en `provider_costs` (`packages/db/src/schema/observability.ts`, `costMicros`, `creditsHundredths`, `outcome`) mediante `apps/worker/src/processors/job-cost.ts:48`. [V]
- `ProviderSpec` exige `language` y deja `image(model, env)` como opcional (`packages/ai/src/providers.ts:16-22`). `generateImages` usa `generateImage` del AI SDK (`packages/ai/src/images.ts:172`). [V]

## 1. Arquitectura propuesta (Lab)

### 1.1 Cliente externo = cuenta de servicio
- Tabla nueva `Partner`: `id`, `name`, `status` (active/suspended), `serviceUserId` (FK única a `User`), `webhookUrl`, `dailySpendCapMilli`, `maxConcurrentJobs`, `allowedModelKeys[]`.
- Cada partner tiene un `User` con `kind = SERVICE`, campo nuevo que no admite login Firebase. Su saldo y su ledger reutilizan `users.balance/held`, `credit_transactions` y `credit_reservations` sin crear un ledger paralelo. Cada partner queda aislado por construcción: un saldo por partner.
- Recargas: por `adminGrant` (ya existe). No hay Stripe; se factura a Chizpa por fuera, prepago.

### 1.2 API keys
- Tabla `PartnerApiKey`: `id`, `partnerId`, `prefix` (8 caracteres visibles, p. ej. `lab_live_ab12cd34`), `hash` (sha256 del secreto), `scopes[]`, `rateLimitPerMin`, `expiresAt`, `lastUsedAt`, `revokedAt`.
- El secreto se muestra una sola vez.
- Rotación: hasta 2 keys activas por partner, con solapamiento; revocar es inmediato.
- Scopes: `models:read`, `quote`, `images:write`, `jobs:read`, `balance:read`, `usage:read`, más adelante `videos:write`, `chat:write` y `music:write`.
- `PartnerAuthGuard` lee `Authorization: Bearer lab_live_…`, compara el hash en tiempo constante, exige el scope y construye el `AuthUser` del usuario de servicio. No pasa por Firebase ni por `X-Lab-User`.
- Rate limit: `ThrottlerGuard` con `getTracker` = `apiKeyId`. Además, tope de jobs concurrentes y de gasto diario por partner, comprobados al reservar.

### 1.3 Endpoints (`/api/v1/partner`, versión en la ruta)

| Método y ruta | Scope | Uso |
|---|---|---|
| `GET /models?type=image` | models:read | Catálogo apto para partners: key, tipo, aspectRatios, maxImages, refs y `priceMilli` del partner, más `priceVersion` |
| `POST /quote` | quote | `{model, type, params}` → `{quoteId, priceMilli, priceVersion, expiresAt}`. No reserva |
| `POST /images` | images:write | `{model, prompt, aspectRatio, count, references[], quoteId?, externalRef, metadata}` → `202 {jobId, status, reservedMilli}` |
| `GET /jobs/:id` | jobs:read | Estado, outputs (URLs firmadas con TTL de 24 h), `chargedMilli`, `error` |
| `POST /jobs/:id/cancel` | images:write | Libera la reserva si el job no empezó |
| `GET /balance` | balance:read | `{balanceMilli, heldMilli}` |
| `GET /usage?from&to&cursor` | usage:read | Líneas del ledger del partner con `jobId`, `externalRef`, `reservedMilli`, `chargedMilli` y `releasedMilli` |

Fases posteriores: `POST /videos`, `POST /music` y `POST /chat/completions`, con la misma semántica de job.

### 1.4 Idempotencia
- Header `Idempotency-Key` obligatorio en los POST que crean algo. Tabla `PartnerIdempotency(partnerId, key)` única, con `requestHash`, `jobId` y `response`.
- Misma key con el mismo body devuelve el mismo job. Si el body cambia: `409 idempotency_conflict`.
- `reserveFixed` acepta la key externa en vez de `randomUUID()` (cambio en `images.service.ts:313`). Así se descarta una doble reserva en el ledger de Lab.
- Chizpa envía como key su `reservationId` (`asset:{id}`), estable entre reintentos de BullMQ.

### 1.5 Jobs, webhook y polling
- Estados: `queued → running → succeeded | failed | canceled | expired`. Se mapean a `GenerationStatus`.
- Se separa el núcleo de generación de `images.service.ts` en una función sin usuario Firebase, sin proyecto y **sin ADN de marca** (`applyBrand=false` forzado). La comparten la UI de Lab y la ruta de partners.
- La ejecución va en la cola de `apps/worker` de Lab. [S] Falta confirmar que tenga BullMQ; si no, una cola en proceso para la fase 1.
- Polling: `GET /jobs/:id` con `Retry-After`. Es el método principal para Chizpa, cuyo worker ya hace polling de video (`VIDEO_POLL_MS`).
- Webhook (fase 2): evento `job.succeeded|failed|canceled` con body `{eventId, jobId, externalRef, status, chargedMilli}`.
  - Headers `Lab-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, t + "." + rawBody)>` y `Lab-Event-Id`.
  - Reintentos exponenciales durante 24 h, registrados en `PartnerWebhookDelivery`.
  - El webhook nunca trae binarios: solo avisa, y Chizpa confirma con `GET /jobs/:id`.

### 1.6 Errores (RFC 9457 `application/problem+json`, campo `code` estable)
- `400 invalid_request`, `401 unauthorized`
- `403 forbidden_scope` / `model_not_allowed`
- `402 insufficient_balance`
- `409 idempotency_conflict` / `quote_expired`
- `422 content_rejected`
- `429 rate_limited` (con `Retry-After`)
- `502 provider_error`, con `retryable` true o false (reutiliza `providerError` en `images.service.ts:893`)
- `503 model_unavailable`

## 2. Modelo de cobro

### 2.1 Fuente única de precios en Lab
- La fuente de verdad es el catálogo TS (`priceMilli` en `image-models.ts`, `video-models.ts:216`, `chat-models.ts`, `music-models.ts`).
- Se elimina `CostRule` y `PricingService`, o se reescribe para leer del catálogo. No se mantienen dos fuentes.
- Se añade `partnerEnabled` por modelo (excluye `internalOnly`) y, si hace falta, `PartnerPrice(partnerId, modelKey, priceMilli)` como override.
- `priceVersion` = hash del catálogo efectivo. `quote`, `reserve` y `/models` usan la misma función `priceFor(partner, model, params)`.

### 2.2 Precio al usuario de Chizpa (recomendado: opción A)
- **A. Precio fijo por operación (recomendado).** `credit_costs` sigue siendo el precio que ve el usuario, estable y coherente con `approvals.ts:166`. Cada operación se asocia a un modelo de Lab (p. ej. `chat_image` → `seedream-5.0`). Los modelos caros se exponen como operaciones nuevas (`chat_image_premium`) con su propio precio.
- Guardia de margen: antes de reservar, Chizpa convierte el costo de Lab a créditos de Chizpa con `convert(labMilli) = ceil(labMilli/1000 × USD_por_crédito_de_Lab × CHIZPA_CREDITS_PER_USD × 100)` centésimas. El USD por crédito de Lab lo deriva Chizpa del catálogo (ver abajo), no es un valor propio. Si `convert × (1 + MIN_MARGIN)` supera el precio de `credit_costs`, no ejecuta y alerta (precio mal configurado). Es necesaria porque `capture` no puede cobrar más de lo reservado.
- **B. Precio dinámico (descartado de momento).** Reservar `ceil(convert(labMilli) × (1 + MARGIN))` vía `multiplier`. El usuario vería precios cambiantes y el agente tendría que llamar a Lab en cada aprobación.
- Constantes en env o config, no en código: `CHIZPA_CREDIT_USD` y, solo como respaldo, `LAB_CREDIT_USD`.
  - **El valor del crédito de Lab lo fija únicamente Lab** (`PARTNER_CREDIT_USD` en Lab). `GET /models` publica `priceUsd` por modelo (y `creditUsd`); Chizpa deriva el USD por crédito de cada modelo como `priceUsd ÷ (priceMilli/1000)`. Prioridad: `LAB_CREDIT_USD_BY_MODEL[modelo]` (override explícito) > tasa implícita del catálogo > `LAB_CREDIT_USD`.
  - `LAB_CREDIT_USD`: solo respaldo cuando el catálogo no trae `priceUsd` (Lab antiguo). Por defecto ≈ $0,00875 (el comentario de Seedream, 4 créditos ≈ $0,035). [S]
  - `CHIZPA_CREDIT_USD`: los top-ups dan 4 créditos/$ = $0,25. El Starter da $0,39 por crédito.
  - Con esos valores una imagen de 1 crédito Chizpa (≈ $0,25) cubre de sobra 4 créditos Lab (≈ $0,035). El riesgo de margen está en video y modelos premium. [S]

### 2.3 Flujo entre los dos ledgers
1. El agente reserva en Chizpa (`reserve`, ref `asset:{id}`), como hoy.
2. El worker de Chizpa llama a `POST /quote`, aplica la guardia de margen y luego llama a `POST /images` con `Idempotency-Key = reservationId` y `externalRef = assetId`. Lab reserva en su ledger.
3. Lab genera y liquida lo realmente producido (`settle`) o libera si falla.
4. Chizpa obtiene el resultado por polling y descarga los binarios. Solo entonces hace `capture(reservationId)` (precio fijo, o proporcional si se generan menos imágenes de las pedidas: `actualHundredths`) y registra en `provider_costs`.
5. Si falla:
   - Lab `failed`: Lab ya liberó su reserva y Chizpa libera la suya.
   - Lab `succeeded` pero Chizpa no logra descargar: se reintenta la **descarga** con el mismo `jobId` (las URLs viven 24 h), nunca se regenera. Si se agota el plazo, Chizpa libera al usuario y anota `provider_costs.outcome='failed'`, con el costo absorbido como fuga registrada.
   - Timeout de red en el POST: se reintenta con la misma key, que devuelve el mismo job.
6. Reconciliación diaria (job nuevo en el worker de Chizpa): `GET /usage` del día comparado con `provider_costs`, por `externalJobId`.
   - Alertas: job cobrado en Lab sin fila en Chizpa (fuga), fila en Chizpa sin cargo en Lab, diferencias de `chargedMilli` y margen negativo.
   - `reconcile()` de `packages/credits/src/ledger.ts:469` sigue cubriendo la consistencia interna de Chizpa.
7. Saldo del partner: Chizpa consulta `GET /balance` cada hora y alerta bajo un umbral. `402 insufficient_balance` es un error de infraestructura, no del usuario: se libera la reserva y se aplica el fallback (§3). [Superado: el dueño decidió sin fallback; ver §7.3 y §7.6.]

## 3. Cambios en Chizpa

- **`packages/ai/src/lab.ts` (nuevo):** cliente HTTP (base URL, key y timeouts por env) e implementación de `ImageModel` del AI SDK. `doGenerate` hace el POST, el polling con `abortSignal`, la descarga y devuelve bytes junto con `providerMetadata.lab = {jobId, chargedMilli, modelKey}`. Así `generateImages` no cambia de forma.
- **`packages/ai/src/providers.ts`:** `lab: { requiredEnv: ["LAB_API_URL","LAB_API_KEY"], image: (m, env) => labImageModel(env, m), language: … }`. `language` es obligatorio en `ProviderSpec`: hasta la fase de chat, lanzar un error claro o hacerlo opcional (preferible).
- **`packages/ai/src/images.ts`:** añadir `cost?: { externalJobId; externalCostMilli }` a `GeneratedImage`, leído de `providerMetadata`. Revisar `requestedRatio` para `lab`: Lab acepta 1:1, 16:9, 9:16, 4:3, 3:4, 3:2 y 2:3, pero no 4:5, así que se pide 3:4 y se recorta con `cropToRatio`.
- **`packages/ai/src/config.ts`:** `IMAGE_MODEL=lab:seedream-5.0` y un nuevo `IMAGE_FALLBACK_MODEL` (p. ej. `xai:…`), usado ante `402`, `503` o un `502` reintentable agotado. El modelo concreto se elige en la tabla operación→modelo, en config o en una columna nueva `credit_costs.lab_model_key`. [S] Decisión pendiente.
- **`packages/credits/src/provider-cost.ts`:** si `provider='lab'`, `costMicros = externalCostMilli/1000 × USD_por_crédito_del_modelo × 1e6` (tasa del catálogo de Lab; `LAB_CREDIT_USD` solo como respaldo), con la conversión en `providerPricing(env)`.
- **`packages/db/src/schema/observability.ts`:** añadir a `provider_costs` las columnas `external_job_id` (texto, índice único parcial) y `external_cost_milli`, con su migración Drizzle.
- **`apps/worker/src/processors/image.ts` y `job-cost.ts`:** propagar `cost` a `recordJobCost`; la guardia de margen va antes de generar.
- **Worker:** job nuevo `lab-reconcile` (repetible diario) y `lab-balance-check` (horario).
- **Fallos:** errores `retryable` → reintento de BullMQ con la misma key; no reintentables (`content_rejected`) → `failGeneration` con un mensaje para el usuario; `402`/`503` → fallback de proveedor y alerta.

## 4. Seguridad

- **SSRF en Lab.** Las referencias llegan solo en base64, o por URL validada con `requestPublic`: https pública, sin IPs privadas ni redirecciones a ellas, con tamaño y MIME máximos. Hay que revisar los `fetch(item.url)` de las respuestas del proveedor (`images.service.ts:1073,1299`): hoy confían en el proveedor, aceptable, pero conviene limitar el tamaño.
- **SSRF en Chizpa.** Solo descarga outputs cuyo host esté en `LAB_ALLOWED_HOSTS` (API y storage de Lab), por https, con tope de bytes y MIME de imagen. Nunca sigue URLs arbitrarias que vengan en el JSON.
- **Webhooks.** HMAC con secreto por partner (rotación con dos secretos válidos), tolerancia de 5 min, comparación en tiempo constante y dedupe por `Lab-Event-Id`. El `webhookUrl` del partner se valida con `requestPublic` al registrarlo y en cada envío (DNS rebinding).
- **Aislamiento.** Un usuario de servicio por partner. Todas las consultas filtran por `partnerId` y `GET /jobs/:id` devuelve 404 para jobs ajenos. Los modelos `internalOnly` y el ADN de marca nunca están disponibles por esta API. Las URLs firmadas caducan.
- **Abuso.** Rate limit por key, tope de concurrencia, tope de gasto diario y moderación del proveedor (`content_rejected`). Auditoría en `AuditLog` (creación y revocación de keys, recargas). Los prompts nunca van a logs en claro.
- **Secretos.** `LAB_API_KEY` solo en el env del worker de Chizpa, nunca en `apps/app`. En Lab solo se guarda el hash.
- **Despliegue de Lab sin Docker.** Node 24 con systemd o pm2, Postgres y Redis nativos, migraciones con `prisma migrate deploy` en el paso de release. [S] Falta adaptar `infra/` y su documentación (hoy usa Docker).

## 5. Plan por fases

**F0. Decisiones (sin código).** Responder §6 y fijar `LAB_CREDIT_USD`, `CHIZPA_CREDIT_USD`, `MIN_MARGIN` y la tabla operación→modelo.

**F1. Lab: precios unificados**
1. Crear `priceFor()` y `partnerEnabled` en los catálogos (`image-models.ts`, `video-models.ts`, `chat-models.ts`, `music-models.ts`).
2. Retirar `CostRule`/`PricingService` (`schema.prisma:996` y el módulo pricing).
- Pruebas: unitarias de `priceFor` y snapshot de `priceVersion`.

**F2. Lab: partners y keys**
1. Migración Prisma: `Partner`, `PartnerApiKey`, `PartnerIdempotency`, `User.kind`.
2. `apps/api/src/modules/partner/` (nuevo): guard, service y controller (`models`, `quote`, `balance`); registro en `app.module.ts`.
3. Script CLI de admin para crear partner y key, y para rotar.
- Pruebas: e2e con key válida, revocada, expirada, sin scope y con rate limit (429).

**F3. Lab: imágenes asíncronas**
1. Extraer el núcleo de `images.service.ts` (sin marca ni proyecto) y hacer que `reserveFixed` acepte la key externa (`credits.service.ts:94`).
2. `POST /images`, `GET /jobs/:id`, `POST /jobs/:id/cancel` y `GET /usage`; ejecución en la cola del worker.
- Pruebas: misma key → mismo job y una sola reserva; body distinto → 409; fallo del proveedor → reserva liberada; menos imágenes que `count` → `settle` parcial; saldo insuficiente → 402 sin efectos.

**F4. Chizpa: proveedor `lab`**
1. `packages/ai/src/lab.ts`, `providers.ts`, `images.ts` y `config.ts`, con fake HTTP en `providers.test.ts`/`images.test.ts`.
2. Migración de `provider_costs` y cambios en `provider-cost.ts`, `job-cost.ts` e `image.ts`, con la guardia de margen.
- Pruebas: happy path (capture y fila de costo); Lab `failed` → release; timeout del POST → reintento con la misma key; falla la descarga → se reintenta solo la descarga; guardia de margen → bloqueo; 402 → fallback.

**F5. Reconciliación y operación**
1. Jobs `lab-reconcile` y `lab-balance-check` en `apps/worker`, con alertas en observabilidad (doc 17).
2. Actualizar los docs 07, 08 y 11 y `.env.example`.
- Pruebas: reconciliación con casos de fuga, huérfano y diferencia de monto.

**F6. Webhook firmado.** `PartnerWebhookDelivery` y emisor en Lab; ruta receptora en Chizpa con verificación y dedupe.
- Pruebas: firma inválida o expirada, evento duplicado y reintento.

**F7. Video, música y chat.** Mismo patrón de job. Video: precio por segundo (`video-models.ts:216`) y operaciones por segundo en Chizpa. Chat: `POST /chat/completions`, liquidado por tokens (`settleChat`), y proveedor `lab` también para `language`.

## 6. Preguntas abiertas para el dueño

1. ¿Cuánto vale en USD 1 crédito de Lab para Chizpa (precio interno o de costo)? ¿Habrá precio especial para partners?
2. ¿Qué margen mínimo se exige por operación? ¿Se acepta el precio fijo por operación (opción A)?
3. ¿Qué modelos de Lab se ofrecen en Chizpa y con qué operación o precio cada uno?
4. Recarga del partner: ¿prepago manual (`adminGrant`) o crédito con factura mensual? ¿Qué pasa al llegar a 0?
5. ¿El fallback a un proveedor directo (xai u otro) es aceptable o todo debe pasar por Lab?
6. ¿Cuánto tiempo se retienen los outputs y los prompts en Lab para trabajos de Chizpa (privacidad, borrado)?
7. ¿Habrá otros clientes externos además de Chizpa? (Define si conviene `Organization` completa desde el inicio.)
8. ¿Dónde y cómo se despliega Lab sin Docker (servidor, Redis/cola disponible)?

## 7. Estado real en Chizpa (2026-12-28)

### 7.1 Qué hay implementado

| Pieza | Archivo |
| --- | --- |
| Cliente HTTP tipado (models, quote, images, jobs, cancel, balance, usage, descarga) | `packages/ai/src/lab.ts` |
| Proveedor `lab` en el registro y la config (`directImages`, sin texto) | `packages/ai/src/providers.ts`, `config.ts` |
| Rama de Lab en `generateImages` (referencias en base64, 4:5 se pide como 3:4 y se recorta) | `packages/ai/src/images.ts` |
| Costo real de Lab en el colector de uso | `packages/ai/src/usage.ts` |
| Costo real en `provider_costs` (`provider='lab'`) | `packages/credits/src/provider-cost.ts`, `apps/worker/src/processors/job-cost.ts` |
| Guardia de margen y llave de idempotencia | `apps/worker/src/processors/image.ts` |
| Verificación de firma y forma del evento | `packages/integrations/src/lab-webhook.ts` |
| Ruta receptora del webhook | `apps/app/src/app/api/webhooks/lab/route.ts` |
| Lab falso local para pruebas (como `fake-agent`) | `packages/ai/src/fake-lab.ts` |
| Id del job y cobro de Lab en `provider_costs` (`external_job_id`, `external_cost_milli`, migración 0016) | `packages/db/src/schema/observability.ts`, `packages/credits/src/provider-cost.ts`, `apps/worker/src/processors/job-cost.ts` |
| Reconciliación diaria (`lab-reconcile`) y vigilancia horaria del saldo (`lab-balance-check`) | `apps/worker/src/processors/lab-reconcile.ts`, registrados en `maintenance.ts` |

El cobro al usuario no cambia: reserva (agente) → `capture` al terminar el job en el worker → `release` en el fallo definitivo (`failGeneration`). Lab entra solo como proveedor de la imagen. El precio al usuario sigue siendo el de `credit_costs` por operación (opción A de §2.2); lo que depende del modelo es el **costo de Lab** (guardia de margen y `provider_costs`), no lo que se cobra al usuario.

### 7.2 Activación y configuración

Lab está apagado por defecto: el proveedor de imágenes sigue siendo el de `IMAGE_MODEL` (`xai:…`). Se activa solo con `IMAGE_MODEL=lab:<modelo>` (por ejemplo `lab:seedream-5.0`) más las variables del worker. `lab` no sirve como modelo de texto ni de agente (la config lo rechaza).

| Variable | Dónde | Por defecto | Uso |
| --- | --- | --- | --- |
| `LAB_API_URL` | worker | sin valor | Base completa de la API partner, con ruta (`https://lab.wiwo.center/api/v1/partner`). Solo https, o http hacia localhost |
| `LAB_API_KEY` | worker | sin valor | `lab_live_…`. Nunca en `apps/app`; no se registra en logs ni errores |
| `LAB_ALLOWED_HOSTS` | worker | host de `LAB_API_URL` | Hosts extra para descargar imágenes |
| `LAB_REQUEST_TIMEOUT_MS` | worker | 30000 | Tope de cada petición |
| `LAB_JOB_TIMEOUT_MS` | worker | 300000 | Espera total de un job (polling) |
| `LAB_POLL_MS` / `LAB_POLL_MAX_MS` | worker | 1000 / 8000 | Intervalo del polling (×1,5 hasta el tope; respeta `Retry-After`) |
| `LAB_MAX_RETRIES` | worker | 3 | Reintentos de una petición por red, timeout, 429 o 5xx, con la misma `Idempotency-Key` |
| `LAB_RETRY_BASE_MS` / `LAB_RETRY_MAX_MS` | worker | 500 / 30000 | Backoff exponencial con jitter y espera máxima aceptada (si `Retry-After` la supera, falla) |
| `LAB_MAX_JOB_ATTEMPTS` | worker | 1 | Jobs nuevos por llamada ante un fallo reintentable (la cola de BullMQ ya reintenta) |
| `LAB_MAX_IMAGE_BYTES` | worker | 26214400 | Tope por imagen descargada |
| `LAB_CREDIT_USD` | worker | 0.00875 [S] | Solo respaldo: USD por crédito de Lab cuando el catálogo no trae `priceUsd` (Lab antiguo). Con Lab actual se ignora: el valor sale del catálogo |
| `LAB_CREDIT_USD_BY_MODEL` | worker | `{}` | Opcional. Override explícito `{"modelo": usd}` que manda sobre el catálogo y sobre `LAB_CREDIT_USD` para ese modelo. Inválido o con valores no positivos: el worker no arranca |
| `LAB_MODELS_TTL_SECONDS` | worker | 300 | Caché del catálogo `GET /models` (precio vigente por modelo). `0` = consultarlo en cada imagen |
| `CHIZPA_CREDIT_USD` | worker | 0.25 | USD por crédito de Chizpa |
| `LAB_MIN_MARGIN` | worker | 0.3 [S] | Margen mínimo exigido sobre el costo de Lab |
| `LAB_BALANCE_ALERT_MILLI` | worker | 500000 [S] | Alerta si el saldo disponible de Lab baja de este umbral (milésimas de crédito de Lab; 500000 = 500 créditos ≈ US$4,4 ≈ 125 imágenes de 4 créditos). `0` desactiva |
| `LAB_RECONCILE_WINDOW_HOURS` | worker | 48 | Horas hacia atrás que cubre cada reconciliación (el solape entre corridas diarias cubre una corrida perdida) |
| `LAB_RECONCILE_GRACE_MINUTES` | worker | 60 | Lo más reciente no se juzga (jobs en vuelo); también es el margen previo para casar filas del borde |
| `LAB_RECONCILE_TOLERANCE_MILLI` | worker | 0 | Diferencia aceptada entre el cobro de Lab y el registrado |
| `LAB_RECONCILE_PAGE_SIZE` / `LAB_RECONCILE_MAX_PAGES` | worker | 200 / 50 | Paginado de `GET /usage` y tope de páginas por corrida |
| `LAB_WEBHOOK_SECRET` | app | sin valor | `whsec_…`; varios separados por comas durante una rotación. Sin él la ruta responde 503 |
| `LAB_WEBHOOK_TOLERANCE_SECONDS` | app | 300 | Ventana de repetición |

### 7.3 Decisiones de diseño

- **Llave de idempotencia.** `chizpa:{reservationId}:s{n}`. La misma reserva siempre produce el mismo job: un reintento de la cola tras un timeout o una descarga fallida recupera el mismo job sin generar ni cobrar otra vez. Lab devuelve también un job fallido para la misma llave, así que si la repetición trae un job `failed` reintentable se pasa a la secuencia siguiente (`:s1`…) y ese salto no cuenta como intento nuevo. Un fallo no reintentable (`content_rejected`) corta de inmediato.
- **No se envía `quoteId`.** La misma llave con otro cuerpo da 409 en Lab y una cotización cambia entre reintentos. La cotización se usa solo como guardia de precio.
- **Costo por modelo.** El precio sale del catálogo (`GET /models`, caché `LAB_MODELS_TTL_SECONDS`): `priceMilli` del modelo de `IMAGE_MODEL=lab:<modelo>` × cantidad de imágenes (ya no se llama a `/quote`). Un modelo ausente del catálogo falla con `LabModelNotFoundError` (`model_not_found`, no reintentable, sin crear job). El USD por crédito sale del catálogo: `priceUsd ÷ (priceMilli/1000)` del modelo (Lab es la única fuente del valor del crédito). `LAB_CREDIT_USD_BY_MODEL[modelo]` lo sobrescribe si está definido, y `LAB_CREDIT_USD` solo se usa si el catálogo no trae `priceUsd` (Lab antiguo) o no responde. El cobro real (`chargedMilli`) sigue mandando en `provider_costs`/`external_cost_milli`.
- **Guardia de margen.** Antes del POST el máximo es `floor(((reservado/100) × CHIZPA_CREDIT_USD / (1 + LAB_MIN_MARGIN)) / USD_por_crédito_del_modelo × 1000)` millicréditos de Lab. Si el precio del catálogo lo supera no se crea el job (`price_guard`, no reintentable). Si el job ya creado reservó más, se cancela y falla igual. Como el precio al usuario es fijo por operación, un modelo caro no sube lo cobrado: la guardia lo frena en vez de vender con pérdida.
- **Lab caído: sin fallback.** Red caída, timeout, 5xx o 503 que agotan `LAB_MAX_RETRIES`, o `IMAGE_MODEL=lab:*` sin `LAB_API_URL`/`LAB_API_KEY`, lanzan `LabUnavailableError`. Antes de existir el job es terminal: el worker (`withFailure` en `main.ts`) corta los reintentos de la cola con `UnrecoverableError`, hace `failGeneration` (asset `failed`, `release` de la reserva) y guarda y notifica el mensaje fijo «El servicio de generación de imágenes no está disponible por ahora. Inténtalo más tarde.» (`LAB_UNAVAILABLE_MESSAGE`; en `creative_assets.error`, `AssetView.error` y el snapshot en tiempo real). Con el job ya creado en Lab (consultar el estado o descargar) el error es reintentable para que la cola recupere el mismo job con la misma llave, sin generar ni cobrar dos veces. Queda en observabilidad como fallo final del job (`describeJobFailure` captura los `UnrecoverableError`). No hay `IMAGE_FALLBACK_MODEL` ni otro proveedor: decisión del dueño. Todo `LabError` no reintentable (402, `price_guard`, `content_rejected`, `model_not_found`) también es terminal inmediato.
- **`lab-balance-check`/`lab-reconcile` con Lab caído.** Fallan con `LabUnavailableError` sin tocar la base ni emitir hallazgos falsos; el handler `failed` del worker lo captura y la siguiente corrida programada reintenta.
- **Polling dentro del worker (fuente de verdad).** El worker espera el job en bloque, descarga y solo entonces captura la reserva. Es la recomendación de Lab: el webhook es un acelerador.
- **Descarga segura.** Solo https (o http a localhost) y hosts permitidos; sin seguir redirecciones; MIME png, jpeg o webp; tope de bytes; la clave de API no viaja en la descarga.
- **Costo real.** El `chargedMilli` de Lab se anota en el colector solo tras una descarga exitosa (así un reintento no lo suma dos veces) y `provider_costs` lo guarda como `chargedMilli/1000 × USD_por_crédito_del_modelo` en lugar de la estimación por imagen.

- **Reconciliación (`lab-reconcile`, 04:15 UTC).** Lee `GET /usage` por cursor para `[ahora − LAB_RECONCILE_WINDOW_HOURS − gracia, ahora]` (tope `LAB_RECONCILE_MAX_PAGES`) y lo compara por `jobId` con las filas `provider='lab'` de `provider_costs`. Se juzga solo lo anterior a `ahora − gracia`. Casos: **fuga** (línea con `chargedMilli > 0` sin fila), **huérfano** (fila con `external_cost_milli > 0` sin cobro en Lab) y **diferencia** (`|chargedMilli − external_cost_milli| > LAB_RECONCILE_TOLERANCE_MILLI`). Si un job tiene una fila fallida y otra exitosa, se compara con la exitosa. Si la lectura se trunca por el tope de páginas, se avisa y no se juzgan huérfanos (la ausencia no prueba nada). No modifica créditos ni filas.
- **Alertas.** Un `captureError` por tipo, con mensaje fijo (agrupa en una huella en `/staff`) y contexto `{ source, windowFrom, windowTo, count, samples (máx. 20) }`; el webhook de alertas solo avisa huellas nuevas o reabiertas (doc 17), así que una fuga repetida cada día incrementa `count` sin reenviar. El saldo bajo (`lab-balance-check`, cada hora) alerta con `availableMilli` (saldo menos retenido) y el umbral. Un error de Lab (red, 5xx, 401) hace fallar la tarea y lo captura el handler `failed` del worker.
- **Apagado por defecto.** Las dos tareas se programan siempre en la cola `maintenance`, pero con `IMAGE_MODEL` distinto de `lab:*` o sin `LAB_API_URL`/`LAB_API_KEY` terminan sin consultar nada.

### 7.4 Webhook frente a polling

Se eligió **polling como camino de verdad y webhook solo como detector de fugas**. Razones: el worker ya está esperando el job (no hay un segundo estado que sincronizar), la captura y el reembolso quedan en un único lugar y el webhook puede perderse o llegar tarde sin consecuencias para el cobro.

`POST /api/webhooks/lab` verifica la cabecera `Lab-Signature: t=<unix>,v1=<hex>[,v1=<hex>]` (HMAC-SHA256 con la cadena `whsec_…` completa sobre `"<t>." + cuerpo crudo`, comparación en tiempo constante contra cada `v1`, ventana de 5 min). Responde 503 sin secreto, 400 con firma inválida o vencida o cuerpo inválido, y deduplica por el `eventId` del cuerpo firmado en `webhook_events` (tipo `lab.<evento>`, igual que Zernio; un fallo libera el evento para que Lab reintente). Con un `job.succeeded` con `chargedMilli > 0` cuyo `externalRef` (el id del asset) no existe o quedó `failed`, registra un error en observabilidad: Lab cobró algo que Chizpa no entregó. No modifica créditos.

### 7.5 Pruebas

- `packages/ai/src/lab.test.ts`: contra un Lab falso local (`fake-lab.ts`) cubre éxito, 402, 400, 5xx con reintento y la misma llave, 429 con `Retry-After`, tope diario, timeout de petición y de job, jobs fallidos y secuencia de llaves, `content_rejected`, guardia de margen, descarga (host, redirección, MIME, tamaño) y que la clave no aparezca en errores. También el precio por modelo y cantidad con dos modelos, el modelo desconocido, la caché del catálogo (TTL y expiración), `LAB_CREDIT_USD_BY_MODEL` y `LabUnavailableError` (conexión rechazada, 5xx/503 persistente, timeout; reintentable solo con el job ya creado).
- `apps/worker/src/processors/lab-generation.test.ts` (Postgres real): captura y fila de `provider_costs` con `provider='lab'` y costo real, repetición de la cola, fallo con reembolso, 402, descarga fallida con recuperación del mismo job, guardia de margen. Costo por modelo: dos modelos con precios y USD por crédito distintos dejan costos distintos, la guardia frena solo al modelo que no cabe y el modelo ausente es terminal. Lab caído (conexión rechazada, 503 persistente, sin configurar): error terminal, `failGeneration` libera la reserva, `creative_assets.error` = mensaje fijo y `reconcile` ok.
- `apps/worker/src/processors/lab-reconcile.test.ts` (Postgres real): sin diferencias, fuga, huérfano (ausente o sin cargo), diferencia de monto con tolerancia, jobs en vuelo o fuera de la ventana, paginado y truncado, fila fallida más exitosa, saldo bajo y ok, Lab apagado (sin ninguna petición) y Lab caído (fallan con `LabUnavailableError` sin reportes ni cambios en la base). El saldo y `/usage` se prueban también contra el Lab falso.
- `packages/integrations/src/lab-webhook.test.ts` y `apps/app/src/app/api/webhooks/lab/route.test.ts`: firma válida, inválida, vencida, rotación con dos firmas, evento duplicado y alerta de cobros sin entrega.

### 7.6 Pendiente y límites conocidos

- **Migración `0016_costos_proveedor_lab` (develop).** Crea `provider_costs` completa, con las columnas de Lab, y es idempotente (`IF NOT EXISTS`). La rama `feat/plataforma-infra` tiene sus propias migraciones 0016 a 0021 sin commitear, que también crean y alteran `provider_costs`. Al integrarlas: descartar su 0016 y su 0021 (lo cubre esta), renumerar el resto desde 0017 y regenerar el snapshot con drizzle-kit; no aplicar ambas cadenas sobre la misma base. Las bases de desarrollo que ya corrieron esa cadena aceptan esta migración sin error.

- **Sin fallback de proveedor** (decisión del dueño, 2026-12-28): si Lab cae, la generación falla, se reembolsa y se muestra el mensaje fijo. Esto supera la pregunta 5 de §6 y el punto de fallback de §2.3.
- **La UI aún no muestra `asset.error`.** El mensaje fijo llega a `creative_assets.error`, a `AssetView.error` (`apps/app/src/lib/assets.ts`) y al snapshot en tiempo real, pero las tarjetas solo pintan el texto genérico `status.failed` («No se pudo generar»). Falta renderizar `asset.error` en `asset-card.tsx`/`widgets.tsx` y su i18n (no se tocó por trabajo ajeno en `messages/*.json`).
- **Precio al usuario fijo por operación.** Un modelo de Lab más caro que el margen permite se frena con `price_guard`; aún no hay tarifas de usuario por modelo (`credit_costs` por operación y modelo) si se quisiera vender los modelos caros.
- **Outage al crear el job.** Si la red cae justo al crear la imagen, Lab pudo haber creado el job; el error es terminal y, si cobró, lo detecta la reconciliación como fuga.
- **F5 (reconciliación y saldo) hecha**, con dos límites: el costo absorbido se **detecta** (fuga) pero no se registra solo en `provider_costs`; y no se calcula aún el «margen negativo» de §2.3 (cobro de Lab frente a los créditos cobrados al usuario), que sigue en el panel de calidad. Tampoco se actualizó el doc 11.
- **Un job por llamada en las columnas externas.** El colector de uso guarda el último `jobId` y la suma de `chargedMilli` de la llamada; con `LAB_MAX_JOB_ATTEMPTS > 1` y varios jobs cobrados en una misma llamada, la fila quedaría con el último id y el total, y la reconciliación marcaría una fuga del job anterior y una diferencia de monto. Con el valor por defecto (1) no ocurre. Las filas anteriores a la migración 0016 no tienen `external_job_id`: sus cobros de Lab aparecerían como fugas si caen en la ventana de la primera corrida.
- **Costo absorbido sin registrar.** Si Lab cobra un job pero la descarga no llega a funcionar nunca, `provider_costs` no guarda ese costo (solo el intento fallido en cero). La reconciliación de F5 lo detecta como fuga y la alerta del webhook lo cubre.
- `LAB_BALANCE_ALERT_MILLI` (500000) y la ventana de 48 h son supuestos [S] a ajustar con el consumo real.
- Un `content_rejected` (y cualquier `LabError` no reintentable) ya es fallo definitivo inmediato; el texto que ve el usuario es aún el del error técnico recortado, solo `LabUnavailableError` usa mensaje fijo.
- No se probó contra el Lab real ni con un receptor de webhook real: las pruebas usan el contrato documentado y un servidor falso.
- El valor del crédito de Lab no es un supuesto de Chizpa: lo publica Lab (`priceUsd`) y el dueño lo fija en Lab con `PARTNER_CREDIT_USD` (mientras no esté definido, Lab usa 0,00875 y avisa al arrancar). `LAB_CREDIT_USD` solo respalda a un Lab sin `priceUsd`.
- `LAB_MIN_MARGIN` es un supuesto [S] a confirmar con el dueño (pregunta 2 de §6).
