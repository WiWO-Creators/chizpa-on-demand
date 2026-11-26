---
title: Observabilidad
fecha: 2026-11-25
---

# 17. Observabilidad

Reemplaza a Sentry y PostHog con un paquete propio, `@chizpa/observability`, sobre el Postgres y Drizzle existentes. Sin servicios externos: los datos no salen de la base y no hay SDKs de terceros en el navegador.

## Qué cubre

- **Errores**: captura en las cuatro apps (`app`, `site`, `agent`, `worker`) más los errores de navegador (`browser`), agrupados por huella.
- **Eventos de producto**: pocos eventos clave para medir el recorrido de alta.
- **Feature flags**: encendido por flag, porcentaje y lista de equipos.
- **Panel de staff**: pestañas Errores y Producto en `/staff`.

No incluye performance/tracing, grabación de sesión ni experimentos A/B; los logs siguen siendo pino (ver `12-operacion-deploy.md`).

## Tablas (migración `0014_observabilidad`)

| Tabla | Contenido |
|---|---|
| `error_events` | Una fila por grupo: `fingerprint` + `app` únicos, `release`, `environment`, `name`, `message`, `stack`, `context` (jsonb), `count`, `first_seen`, `last_seen`, `status` (`open`, `resolved`, `ignored`). |
| `product_events` | Un evento por fila: `name`, `props` (jsonb), `user_id`, `team_id`, `brand_id`, `ts`. |
| `feature_flags` | `key` (PK), `enabled`, `rollout_percent`, `teams_allowlist` (jsonb), `description`. |

## Errores

`captureError(err, ctx)` nunca lanza ni rechaza, y no bloquea la respuesta si la base está lenta (`OBSERVABILITY_DB_TIMEOUT_MS`; ante fallo cae a un log).

- **Huella**: sha256 del nombre del error, el mensaje normalizado (números, UUID, hashes y rutas variables se reemplazan) y las 3 primeras líneas del stack sin línea:columna. El mismo fallo agrupa aunque cambie el build.
- **Upsert**: si la huella existe suma `count` y actualiza `last_seen`; si no, crea el grupo.
- **Redacción**: claves sensibles (`password`, `token`, `secret`, `authorization`, `cookie`, `apikey`, etc.) (también con prefijo: `access_token`, `client_secret`...), valores con forma de correo, claves de proveedor (`sk_live_`, `sk-ant-`/`sk-proj-`, `AKIA...`, `ghp_...`) y credenciales en URLs (`://usuario:clave@host`) se enmascaran antes de guardar, en el contexto y también en el mensaje y el stack (`OBSERVABILITY_REDACT_EMAIL=false` deja pasar los correos). El contexto se acota a `OBSERVABILITY_MAX_CONTEXT_BYTES`.
- **Límite de ritmo**: en memoria, por proceso y huella (`OBSERVABILITY_RATE_LIMIT_MS`, 10 s). Las ocurrencias omitidas se suman al siguiente guardado, así `count` no pierde eventos.
- **Alerta**: solo para huellas **nuevas** o **reabiertas** (un grupo `resolved` que vuelve a ocurrir pasa a `open`). Un grupo `ignored` no avisa ni se reabre. Se envía un `POST` JSON (compatible con Slack/Discord: lleva `text`) a `OBSERVABILITY_ALERT_WEBHOOK_URL` con timeout `OBSERVABILITY_ALERT_TIMEOUT_MS`. Si falla, se registra y se sigue.

### Dónde se captura

| Proceso | Mecanismo |
|---|---|
| `app` y `site` | `instrumentation.ts` con `onRequestError` (solo runtime Node; el import es dinámico para no entrar al bundle Edge). |
| `agent` | `uncaughtException`, `unhandledRejection`, error handler de Fastify (`route`, `method`) y eventos `failed`/`error` de los workers BullMQ del scheduler. |
| `worker` | `uncaughtException`, `unhandledRejection` y `failed`/`error` de cada worker BullMQ (contexto: cola, job, intentos). |
| Navegador | `POST /api/observability/client` (ver abajo). |

`release` sale de `OBSERVABILITY_RELEASE`, `VERCEL_GIT_COMMIT_SHA` o `GIT_SHA`, en ese orden. En el VPS exporta `GIT_SHA` al desplegar.

### Endpoint de errores del navegador

`POST /api/observability/client` (app). Lo usan los error boundaries (`error.tsx`, `global-error.tsx`, `not-found`) con `fetch(..., { keepalive: true })`. Es público (la ruta está en los prefijos públicos del proxy) para cubrir login y páginas de error, y está acotado:

- Los errores se guardan con `app = "browser"` (filtro propio en `/staff`) y **no disparan el webhook de alertas**, porque el endpoint es público: cualquiera podría generar alertas ilimitadas con mensajes distintos. `OBSERVABILITY_ALERT_BROWSER=true` los incluye.
- Cuerpo JSON estricto, máx. 16 KB (también sin `content-length`: el stream se lee con tope y se aborta al superarlo): `{ message, name?, stack?, componentStack?, digest?, url?, userAgent?, source? }`. `source` es `error-boundary` (por defecto), `global-error`, `window-error` o `unhandled-rejection`. Campos desconocidos se rechazan.
- Origen: `Origin` ausente o igual a `APP_URL` / al host de la petición; otro origen recibe 403.
- Límite por IP (`OBSERVABILITY_CLIENT_RATE_PER_MINUTE`, 10 por minuto) y un tope global por instancia; excederlo da 429. Es en memoria y por instancia, no un límite global exacto. Al llenarse la tabla de IPs se descartan las ventanas vencidas y luego las más antiguas (rotar IPs no reinicia los contadores). La IP sale de `OBSERVABILITY_CLIENT_IP_HEADER` si se define, luego de `x-vercel-forwarded-for` / `x-real-ip` (que fija la plataforma) y, si faltan, de `x-forwarded-for` leído desde la derecha (`OBSERVABILITY_CLIENT_TRUSTED_HOPS`, 1): el primer valor lo controla el cliente y no se usa.
- De `url` solo se guarda la **ruta** (la query puede traer tokens); el `user-agent` se toma de la cabecera y se acota a 200 caracteres.
- Respuestas: 204 guardado, 400 cuerpo inválido, 403 origen ajeno, 413 demasiado grande, 429 demasiadas peticiones. El cliente debe ignorar cualquier respuesta.

## Eventos de producto

`track(name, props, { userId, teamId, brandId })` nunca lanza. El nombre debe ser snake_case en minúsculas (puede llevar puntos para agrupar); uno inválido se descarta. Las props pasan por la misma redacción y se acotan a `OBSERVABILITY_MAX_PROPS_BYTES` (2 KB).

Eventos instrumentados (`PRODUCT_EVENTS`):

| Evento | Dónde |
|---|---|
| `signup` | hook `user.create.after` de Better Auth (`lib/auth.ts`) |
| `brand_created` | `createBrand` (`lib/brands.ts`), tras confirmar la transacción |
| `onboarding_completed` | `PUT /api/brands/:id/onboarding` al pasar a `done` por primera vez |
| `checkout_started` | `POST /api/teams/:id/billing/checkout`, con `plan` y `cadence` |
| `subscription_activated` | webhook de Stripe, en `checkout.session.completed` de suscripción (el `userId` viaja en los metadatos del checkout) |

`first_content_generated` está definido pero **no** instrumentado: hay varias rutas de creación de contenido (herramientas del agente, URL tools, SEO, worker de texto) y ninguna es un punto único limpio donde saber que es el primero. Queda pendiente decidir dónde.

## Feature flags

`isFeatureEnabled(key, { userId, teamId }, fallback)`:

- Flag inexistente o `enabled=false`: apagado.
- Equipo en `teams_allowlist`: encendido.
- `rollout_percent`: bucket determinista = sha256(`key:sujeto`) % 100, con el usuario como sujeto (o el equipo si no hay usuario); encendido si el bucket es menor que el porcentaje. Un mismo sujeto siempre cae en el mismo lado, y subir el porcentaje solo suma sujetos.
- Caché en memoria de `OBSERVABILITY_FLAG_CACHE_MS` (30 s). Si la base falla devuelve `fallback` (por defecto apagado).

Los flags se crean por SQL o migración (no hay editor en el panel todavía).

## Panel de staff

`/staff` tiene tres pestañas: Equipos (soporte), **Errores** y **Producto**. Las rutas protegidas con `authed` + `requireStaff`:

- `GET /api/staff/observability/errors` (`app`, `status`, `search`, `limit` hasta 100, `offset`).
- `GET` y `PATCH /api/staff/observability/errors/:id` (detalle con stack y contexto; cambia el estado a `open`, `resolved` o `ignored`).
- `GET /api/staff/observability/events` (`days` hasta 90, `names`): conteos por día y nombres vistos.
- `GET /api/staff/observability/funnel` (`steps` separados por coma, 2 a 8; `days`): usuarios o equipos únicos que pasan por los pasos en orden. Sin `steps` usa el recorrido de alta. Lee como máximo 100 000 filas.

## Retención

El job `purge-observability` de la cola `maintenance` corre a las 03:40 y borra, en lotes de 5000, eventos de producto con más de `OBSERVABILITY_RETENTION_DAYS` días (90 por defecto) y grupos de errores cuyo `last_seen` supere ese plazo (un error que sigue ocurriendo renueva su `last_seen` y no se purga).

## Variables de entorno

| Variable | Dónde | Por defecto |
|---|---|---|
| `OBSERVABILITY_ENABLED` | todas | `true` |
| `OBSERVABILITY_ALERT_WEBHOOK_URL` | todas | vacío (sin alertas) |
| `OBSERVABILITY_ALERT_TIMEOUT_MS` | todas | 3000 |
| `OBSERVABILITY_DB_TIMEOUT_MS` | todas | 3000 |
| `OBSERVABILITY_RATE_LIMIT_MS` | todas | 10000 |
| `OBSERVABILITY_REDACT_EMAIL` | todas | `true` |
| `OBSERVABILITY_MAX_PROPS_BYTES` / `OBSERVABILITY_MAX_CONTEXT_BYTES` | todas | 2048 / 8192 |
| `OBSERVABILITY_FLAG_CACHE_MS` | todas | 30000 |
| `OBSERVABILITY_DASHBOARD_URL` | todas | vacío (enlace del panel en las alertas) |
| `OBSERVABILITY_RELEASE`, `VERCEL_GIT_COMMIT_SHA`, `GIT_SHA` | todas | sin release |
| `OBSERVABILITY_CLIENT_RATE_PER_MINUTE` | app | 10 |
| `OBSERVABILITY_CLIENT_IP_HEADER` / `OBSERVABILITY_CLIENT_TRUSTED_HOPS` | app | vacío / 1 |
| `OBSERVABILITY_ALERT_BROWSER` | app | `false` (los errores de navegador no avisan) |
| `OBSERVABILITY_RETENTION_DAYS` | worker | 90 |

`site` no tiene base propia: sin `DATABASE_URL` los errores solo se escriben a la consola.

## Pruebas

Pruebas unitarias en `packages/observability/src` (huella, redacción, flags, validación de eventos, funnel e instancia con un store en memoria) y en `apps/app/src/lib/observability-client.test.ts` (contrato del endpoint de cliente).
