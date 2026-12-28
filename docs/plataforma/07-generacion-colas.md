---
title: Generación y colas
fecha: 2026-11-18
---

# 07. Generación y colas

Todo el trabajo pesado corre en `apps/worker` (VPS) con BullMQ sobre Redis.

## Colas

| Cola | Jobs | Concurrencia | Reintentos |
|---|---|---|---|
| `generate.image` | imagen, variaciones, carrusel | 8 global; por equipo = `plans.max_parallel_jobs` | 2, backoff exponencial |
| `generate.video` | video, clone, UGC, traducción, edición, subtítulos | 3 global | 1 |
| `generate.text` | email, blog (también los artículos SEO, con `seoArticleId`), captions, ideas y guiones del wizard | 10 | 2 |
| `research` | crawl de la web, extracción de Brand DNA, productos, competidores | 2 | 1 |
| `scrape` | anuncios de competidores (Meta Ad Library), import de producto por URL | 2 | 2 |
| `publish` | posts sociales, artículos SEO | 5 | 3 (solo errores transitorios) |
| `ads` | lanzar campaña, cambiar estado, sync de insights; anuncios de competidores (`competitors` al guardar o refrescar, `competitors-sync` diario 07:40 para los leídos hace más de 20 h) | 2 | 0 para lanzar, 3 para sync |
| `agent.scheduler` | disparo de tareas recurrentes (la procesa `apps/agent`) | 1 | — |
| `media` | thumbnails, transcodificación HLS, ZIP de descargas | 2 | 2 |
| `maintenance` | purga de papelera, vencimiento de grants, bonus diario, reconciliación; con Lab activo (`IMAGE_MODEL=lab:*`), `lab-reconcile` (04:15 diario) y `lab-balance-check` (cada hora, minuto 10), que no hacen nada con Lab apagado | 1 | 1 |

El límite por equipo se implementa con BullMQ *groups* o, si no está disponible,
con un semáforo en Redis (`team:{id}:slots`). Es la cifra "generaciones en
paralelo" de los planes [holo pricing].

## Ciclo de un job de generación

1. **La tool del agente** calcula el costo (`credit_costs` × unidades) y llama a `credits.reserve()` en una transacción. Si no alcanza, error `CREDITS_INSUFFICIENT` y widget `topup`.
2. Crea `creative_assets` con `status = pending` y encola con `jobId = asset:{id}`, que es idempotente.
3. **El worker** pone `processing`, llama al proveedor, sube a R2 (`brands/{brandId}/assets/{assetId}/…`), genera el thumbnail y guarda las dimensiones.
4. Con éxito: `ready` + `credits.capture()` en la misma transacción. Publica `progress:{threadId}` y `credits:{teamId}`.
5. Con fallo definitivo: `failed` + `credits.release()`; el agente informa el error. Un error de Lab que repetir no arregla (no disponible, modelo ausente del catálogo, saldo, precio o contenido rechazado) falla de inmediato, sin gastar los reintentos de la cola.
5b. Con éxito, el worker también guarda el costo estimado del proveedor en `provider_costs` (una fila `succeeded` por reserva, idempotente; `packages/credits/src/provider-cost.ts`). Cada intento fallido guarda además su propia fila `failed` (columna `outcome`, CHECK `succeeded|failed`, índice único parcial solo para `succeeded`): sin créditos y con las unidades en 0, solo los tokens medidos. Texto: tokens medidos por `usageMiddleware` (`packages/ai/src/usage.ts`) en `createLanguageModel`; imagen y video: unidades por operación. Los precios son estimaciones y se ajustan con `PROVIDER_PRICING_JSON`. Si el registro falla, solo se avisa en el log. Con Lab como proveedor (`provider='lab'`) la fila guarda además el id del job de Lab (`external_job_id`) y su cobro (`external_cost_milli`), que usa la reconciliación diaria (`processors/lab-reconcile.ts`).
6. Las reservas `held` con `expires_at` vencido (30 min) se liberan en el job `maintenance`, como red de seguridad.

## Proveedores de IA (`packages/ai`)

Interfaz común por capacidad, para cambiar de proveedor sin tocar tools:

```ts
interface ImageProvider { generate(input: ImageInput, signal: AbortSignal): Promise<ImageOutput[]> }
interface VideoProvider { start(input: VideoInput): Promise<{ externalId: string }>; poll(id: string): Promise<VideoStatus> }
interface TextProvider  { /* AI SDK directo */ }
```

| Capacidad | Primario | Alternativo | Notas |
|---|---|---|---|
| Agente y texto | xAI Grok | OpenAI, Google, Anthropic, `openai-compatible` | AI SDK; ver «Proveedores de lenguaje e imagen» |
| Imagen | xAI Grok Imagine | Google (Gemini), OpenAI, `openai-compatible`, fal | Edición con referencias (hasta 4) |
| Video | fal (Kling, Veo y similares) | Gemini Veo | Asíncrono: `start` + `poll` cada 5 s desde el worker |
| Lipsync, UGC, traducción de video | fal | — | Costo por segundo |
| Subtítulos | Whisper (OpenAI) + ffmpeg | — | Se queman con ffmpeg |
| Embeddings (búsqueda de assets y memorias) | OpenAI | — | `pgvector` en Neon |

### Proveedores de lenguaje e imagen (implementado)

`packages/ai/src/providers.ts` es el único lugar que mapea proveedor a fábrica de modelo (lenguaje e imagen); `models.ts` e `images.ts` solo lo consultan. Las rutas son `proveedor:modelo` en `AGENT_MODEL`, `AGENT_FALLBACK_MODEL`, `TEXT_MODEL` e `IMAGE_MODEL`.

| Proveedor | Variables obligatorias | Imagen |
|---|---|---|
| `xai` | `XAI_API_KEY` | sí |
| `openai` | `OPENAI_API_KEY` | sí |
| `google` | `GOOGLE_GENERATIVE_AI_API_KEY` | sí (modelos Gemini `gemini-*`, p. ej. Nano Banana) |
| `anthropic` | `ANTHROPIC_API_KEY` | no |
| `openai-compatible` | `OPENAI_COMPATIBLE_BASE_URL`, `OPENAI_COMPATIBLE_API_KEY` | sí, si el endpoint expone `/images/generations` |

- **Cadena del agente**: `AGENT_MODELS` (rutas separadas por comas, en orden de preferencia) tiene prioridad sobre `AGENT_MODEL` y `AGENT_FALLBACK_MODEL`. Una ruta inválida, una lista vacía o una ruta repetida lanzan error al arrancar; no se omite ninguna en silencio.
- **Claves**: si falta una variable del proveedor elegido, el error nombra la variable y el proveedor. El agente exige la clave del modelo primario; los respaldos cuya clave falta se omiten (con `AI_PROVIDER=fake` no se lee ninguna). Los defaults de agente, texto e imagen son de `xai`: basta `XAI_API_KEY` para arrancar.
- **Imagen**: `IMAGE_MODEL` con un proveedor sin imagen (`anthropic`) falla al configurar.
- **BytePlus ModelArk (Ark) u otro endpoint compatible con OpenAI**: usar el proveedor `openai-compatible` con `OPENAI_COMPATIBLE_BASE_URL` (en Ark, la URL base de la API v3 de su región, p. ej. `https://ark.<región>.bytepluses.com/api/v3`; confirmar en la consola) y `OPENAI_COMPATIBLE_API_KEY` (la API key de Ark). El id del modelo es el que acepta el endpoint (en Ark, el model id o el endpoint id `ep-...`). Ejemplo: `AGENT_MODELS=openai-compatible:<id-del-modelo>,openai:gpt-6.2-sol`. Se usa Chat Completions, así que el modelo debe soportar tool calling para servir al agente. No hay verificación contra Ark en CI (sin claves).
- **Perfil económico** (opcional, comentado en los `.env.example`): `AGENT_MODELS=google:gemini-4-hydrogen,openai:gpt-6-luna`, `TEXT_MODEL=google:gemini-3.5-flash-lite`, `IMAGE_MODEL=google:gemini-nano-banana-2.1`. Ids y precios según ai.google.dev (`/gemini-api/docs/models` y `/pricing`, consultados el 2026-11-26): Gemini 4 Hydrogen USD 1,50 entrada y 7,50 salida por millón de tokens; Gemini 3.5 Flash-Lite USD 0,30 y 2,50; Nano Banana 2.1 unos USD 0,0336 por imagen de 1K. `gpt-6-luna` (OpenAI): USD 0,10 y 0,50.
- **Imagen y 4:5**: xAI no admite la proporción 4:5 (la de feed por defecto). `images.ts` pide 3:4 a xAI y recorta al centro hasta 4:5 (`requestedRatio` y `cropToRatio`); Google sí admite 4:5. OpenAI ignora `aspectRatio` en el SDK.

#### Política: usar siempre los últimos modelos

Decisión del producto: los defaults son siempre los modelos más recientes con mejor relación costo/eficacia; los ids anticuados (p. ej. `gpt-5`, `gpt-image-1`, `grok-4`) suben el costo y bajan la eficacia. Última verificación: 2026-11-26, en la documentación oficial de cada proveedor (docs.x.ai/developers/models y /pricing, developers.openai.com/api/docs/models, ai.google.dev/gemini-api/docs/models, fal.ai/models). Ids vigentes por defecto:

| Uso | Id | Precio por millón de tokens (entrada / salida) |
|---|---|---|
| Agente | `xai:grok-4.7` | USD 2 / 6 |
| Respaldo del agente | `openai:gpt-6.2-sol` | USD 2 / 10 |
| Texto | `xai:grok-4.3` | USD 1,25 / 2,50 |
| Imagen | `xai:grok-imagine-image-2.0` | unos USD 0,04–0,08 por imagen |
| Video UGC | `fal-ai/veo3.1/fast` (y `/image-to-video`) | USD 0,10/s sin audio, 0,15/s con audio |

Kling sigue en v2.1: las versiones nuevas (v2.6, v3, v4) cambian el contrato de entrada y salida, así que no se tocan sin migrar `video.ts`. Los ids de subtítulos y traducción de fal no se revisaron en busca de versiones más nuevas. Al revisar, confirmar cada id en la documentación del proveedor antes de cambiarlo; no inventar ids.

### Video (implementado)

`packages/ai/src/video.ts` expone `generateVideo(config, {prompt, aspectRatio
1:1|9:16|16:9, durationSeconds 5|10, image?})` y devuelve el MP4, sus medidas,
duración y una portada WebP.

- **fal**: `POST https://queue.fal.run/{modelo}` con `Authorization: Key
  $FAL_KEY`, consulta de `status_url` cada `VIDEO_POLL_MS` (3 s) hasta
  `COMPLETED`, lectura de `response_url` y descarga de `video.url` (solo HTTPS,
  tope de 200 MB). Corta a los `VIDEO_TIMEOUT_MS` (15 min, menor que el TTL de
  la reserva). Modelos: `VIDEO_MODEL` (texto a video) y `VIDEO_IMAGE_MODEL`
  (imagen a video, la imagen va como data URI).
- **ffprobe/ffmpeg** (`media.ts`) leen medidas y duración reales y extraen el
  fotograma de portada; siempre con `spawn` y arreglo de argumentos sobre un
  directorio temporal que se borra al terminar.
- **Modo fake**: ffmpeg convierte la imagen de muestra en un MP4 H.264 de la
  duración pedida, sin red.
- **Cobro**: texto a video usa `video_broll` por segundo (`units` = duración);
  imagen a video usa `video_image_to_video`. Job sin reintentos
  (`attempts: 1`): un fallo libera la reserva.

### AI UGC (implementado)

Job `generate.video` con `kind: "ugc"`. El catálogo de actores (id, género y
descripción física para el prompt) vive en `packages/shared/src/ugc.ts`; los
nombres visibles, en los mensajes de la app. `packages/ai/src/ugc.ts` arma un
prompt de selfie casero con el guion literal y llama a `VIDEO_UGC_MODEL`
(Veo 3 fast, con `generate_audio`) o, si hay imagen de producto, a
`VIDEO_UGC_IMAGE_MODEL`. Duraciones 4, 6 u 8 s; formatos 9:16 y 16:9. El
producto tiene que ser una imagen lista de la misma marca.

### Traducción (implementada)

`packages/ai/src/translate.ts` traduce a `es`, `en`, `pt`, `fr`, `de`, `it`,
`ja` y `ko`. Los jobs reutilizan las colas existentes:

- **Imagen**: job `generate.image` con la original como única referencia y un
  prompt que pide recrearla con el texto visible traducido.
- **Email y blog**: job `generate.text` con `translation: {sourceAssetId,
  language}`; el worker lee el origen de la misma marca y lo traduce con salida
  estructurada (el blog recibe un slug nuevo).
- **Artículo SEO**: el job de blog lleva `seoArticleId`. Al terminar, el worker
  enlaza el blog y pasa la idea de `writing` a `draft`; si falla el último
  intento, la idea vuelve a `idea` con el error para reintentar.
- **Video**: job `generate.video` con `kind: "translate"`. Envía la URL firmada
  del original a `VIDEO_TRANSLATE_MODEL` (`video_url` + `output_language`) y
  guarda el MP4 doblado con el formato del original. En modo fake copia el
  original. Cobra `video_translate` por segundo del original.

La Library ofrece «Traducir» en imágenes, videos, emails y blogs listos: abre
el chat con el id y el agente pregunta el idioma.

### Carruseles (implementado)

Un carrusel es un asset `carousel` con filas en `carousel_slides` (posición →
imagen). La tool crea las slides nuevas como imágenes `is_library_visible =
false`, reserva `chat_image` por cada una y encola jobs `generate.image` con
`carousel: {assetId, threadId, itemId}` y sin widget propio. Al terminar o
fallar definitivamente cada slide, el worker llama a `settleCarousel`
(`@chizpa/db`): si todas están listas, el carrusel pasa a `ready` con la portada
de la primera; si alguna falló, a `failed`. Las slides que reutilizan imágenes
existentes no cobran; un carrusel solo con imágenes existentes queda listo en
el mismo turno.

El modelo concreto por operación sale de la configuración
(`AI_MODELS_JSON` o la tabla `ai_model_routes`), no del código. El modo `fake`
devuelve media de muestra desde `fixtures/`.

## Media en el VPS

- **ffmpeg**: transcodificación a MP4 H.264 + HLS para la vista previa, primer frame como thumbnail, subtítulos quemados, concatenación.
- **sharp**: redimensionar, convertir a WebP para la librería y aplicar recortes por aspect ratio.
- **ZIP**: descarga masiva en streaming a R2 y URL firmada de 1 h.
- **Proxy de imágenes**: `media.chizpa.com/proxy?url=` para imágenes externas (competidores, productos), con lista de dominios permitidos y caché en R2. Reemplaza `/api/proxy-image` de Holo, que en Vercel saldría caro.

## Scheduler

- **Tareas recurrentes**: `scheduled_tasks.cron_expression` (cron de 5 campos, como `cron_expression` de Holo) + `timezone` de la marca; mínimo una hora entre ejecuciones y hasta 20 tareas activas por marca. Las ediciones llevan `expected_revision` (concurrencia optimista). La cola `agent.scheduler` la procesa `apps/agent`, que es quien corre los turnos: un job scheduler de BullMQ cada 15 s reclama las tareas con `next_run_at <= now()` (con `FOR UPDATE SKIP LOCKED`) y avanza `next_run_at` en la misma transacción; por cada una abre un hilo `origin = scheduled_task`, agrega el prompt como mensaje de quien creó la tarea (si sigue en el equipo) y corre el turno, registrando el resultado en `scheduled_task_runs`. Las ejecuciones colgadas más de 30 min se marcan fallidas. «Ejecutar ahora» pone `next_run_at = now()`; el horario regular sigue igual.
- **Tools del agente**: `create_scheduled_task`, `update_scheduled_task` (pausar, reanudar o editar con revisión), `list_scheduled_tasks`, `list_scheduled_task_executions`. El agente confirma el horario con el usuario antes de crear.
- **Plantillas** [holo]: Weekly social content (lun 9:00), Ads performance check (días hábiles 8:00), Weekly marketing report (vie 16:00), Competitor watch (lun 9:00), Weekly blog post (mar 9:00), Trend ideas (mié 10:00).
- **Posts y artículos**: jobs *delayed* por elemento (ver [02](02-arquitectura.md#publicación-programada)).
- **Bonus diario de créditos**: a las 00:05 en la zona del equipo; grant `daily_bonus` que vence a las 24 h.
- **Renovación de créditos del plan**: la dispara el webhook `invoice.paid` de Stripe, no un cron.

## Research de marca

1. Crawl de la web (home + hasta 15 páginas internas por sitemap o links), con el fetch del worker, robots.txt respetado y timeout por página.
2. Extracción del logo, los colores dominantes (desde el CSS y el logo) y las fuentes declaradas.
3. LLM con salida estructurada (zod) que llena `brand_dna`.
4. Detección de productos (schema.org `Product`, Shopify `products.json`, OpenGraph) → `brand_products`.
5. Sugerencia de competidores → `brand_competitors`.
6. `research_status = done`, recalcula el `dna_score` y notifica por SSE si hay un hilo abierto.

Para sitios con JavaScript pesado se usa un navegador headless (Playwright
Chromium instalado en el VPS) solo como fallback.

## Observabilidad de colas

- **Hoy**: no hay Bull Board ni API de administración del worker. `worker.chizpa.com` solo expone `GET /healthz` (Nginx, `deploy/nginx/worker.chizpa.com.conf`; el proceso escucha en `WORKER_HEALTH_PORT`, 127.0.0.1 por defecto). Los fallos de cada worker BullMQ (cola, job, intentos) se registran como errores del grupo `worker` en la observabilidad propia (doc 17) y avisan por el webhook de alertas cuando la huella es nueva; el estado de las colas se inspecta con `redis-cli` (ver `runbooks/colas-atascadas-redis-lleno.md`).
- **Pendiente**: Bull Board detrás de autenticación y lista de IPs, y métricas por cola (espera p95, duración p95, tasa de fallo) con alerta si la tasa de fallo supera el 10 % en 15 min. No existen en el código.
