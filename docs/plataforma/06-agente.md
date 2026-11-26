---
title: Agente
fecha: 2026-11-18
---

# 06. Agente

El agente es el núcleo del producto [holo §7]. En Holo corre sobre un servidor
OpenAI ChatKit en Fly; aquí es `apps/agent` (Fastify + Vercel AI SDK) en el VPS,
y conserva el mismo contrato de ítems y widgets.

## Runtime

- **Loop**: `streamText` del AI SDK con tools y `stopWhen` por número de pasos (máx. 12 por turno). Cada paso persiste sus ítems antes de emitirlos.
- **Modelo principal**: configurable por variable (`AGENT_MODEL`), por defecto un modelo de xAI Grok, con fallback a OpenAI (`AGENT_FALLBACK_MODEL`) si el proveedor falla antes de emitir salida. `AGENT_MODELS` define una cadena de fallback de cualquier largo (`proveedor:modelo,...`) y tiene prioridad. Proveedores: xAI, OpenAI, Google, Anthropic y `openai-compatible` (p. ej. BytePlus ModelArk); detalle en [07-generacion-colas.md](07-generacion-colas.md#proveedores-de-lenguaje-e-imagen-implementado).
- **Contexto por turno**: prompt del sistema, Brand DNA resumido, memorias de marca relevantes, integraciones conectadas, saldo de créditos, fecha y zona horaria de la marca, y los últimos N ítems del hilo. Los ítems antiguos se resumen en `threads.summary`.
- **Concurrencia**: un turno activo por hilo (lock en Redis `thread:{id}:lock`). Un segundo mensaje mientras corre devuelve 409, y la UI lo encola.
- **Cancelación**: `stop` aborta el `AbortController` del turno, persiste `response_stopped` y libera las reservas no iniciadas.
- **Persistencia**: cada ítem se guarda en `thread_items` con `seq` creciente. El SSE emite exactamente lo persistido, así que `resume` es determinista.

## Protocolo de streaming

`text/event-stream`; cada evento es `event: <tipo>` + `data: <json>`. Se
mantiene la semántica de ChatKit observada [holo §13]:

| Evento | Payload |
|---|---|
| `thread.created` | `{ thread }` |
| `thread.item.added` | `{ item }`: ítem nuevo (puede llegar incompleto) |
| `thread.item.delta` | `{ itemId, delta }`: texto incremental del asistente |
| `thread.item.done` | `{ item }`: ítem final |
| `thread.item.replaced` | `{ item }`: reemplazo (task que termina, widget actualizado) |
| `progress_update` | `{ itemId, text, percent? }` |
| `credits.updated` | `{ available, reserved }` |
| `error` | `{ code, message, retryable }` |
| `done` | `{ status }`: fin del turno |

Heartbeat `: ping` cada 15 s. Nginx con `proxy_buffering off` y
`X-Accel-Buffering: no`.

## Tipos de ítem

- `user_message`: `{ content: [{type:"input_text", text}], quotedText, attachments[] }`.
  Los adjuntos son siempre assets de la marca (las subidas terminan como asset
  vía `uploadFile`). El agente los valida al recibir el mensaje: descarta los
  de otra marca, no listos, borrados o repetidos, y guarda `{ kind, id,
  assetType, title? }`. El modelo los ve al final del mensaje como
  `[Adjuntos de la Library: image <id> "título", …]`. La UI muestra su
  miniatura con `GET /api/assets/{id}/thumbnail` (redirige a la URL firmada).
- `assistant_message`: markdown.
- `task`: `{ title, statusIndicator: "loading"|"complete"|"error", detail? }`, por ejemplo "Listing scheduled tasks" [holo].
- `structured_input`: pregunta de `ask_user` con `{ question, options[], multiple, allowSkip }`. La respuesta llega por `/structured-input` con `{ itemId, answers: { values[], skipped } }`.
- `widget`: árbol JSON (ver abajo).

## Widgets

El agente emite widgets como datos; la UI los renderiza con un registro de
componentes. Primitivas [holo]: `Card`, `Row`, `Col`, `Image`, `Text`, `Title`,
`Caption`, `Markdown`, `Badge`, `Button`, `Spacer`, `Select`, `RadioGroup`,
`Checkbox`, `Transition`. Esquema zod en `packages/shared/contracts/widgets.ts`.

Widgets compuestos de alto nivel (los arma el servidor):

| Widget | Uso |
|---|---|
| `asset.preview` | Imagen, carrusel, video, email o blog generado, con acciones (Publish, Edit in chat, Download, Favourite) |
| `connect` | Conectar un proveedor (`platform`); abre OAuth o el modal de WordPress o Shopify |
| `topup` | Créditos insuficientes: abre el modal de compra |
| `post.review` | Post a aprobar: caption, plataforma, fecha, "Approve and schedule" |
| `ad.review` | Resumen de campaña antes de lanzar |
| `task.summary` | Tarea programada creada o editada |
| `approval` | Implementado: pedido de aprobación (`spend_credits` o `disconnect`) con resumen, créditos estimados y botones Aprobar/Rechazar; guarda `tool` y `args` de la llamada y, una vez decidido, `decision` |

**Acciones de cliente** (`onClickAction.handler = "client"`), con prefijo
`chizpa.` (equivale a `holo.*`): `connect`, `top_up`, `select_from_library`,
`preview_image`, `preview_carousel`, `preview_email`, `preview_blog`,
`play_video`, `widget_result`, `resume`, `response_stopped`,
`continue_stopped_response`, `social.oauth.pending`, `meta_ads.oauth.pending`,
`website.oauth.pending`. Las acciones con `handler = "server"` se envían a
`/actions`.

## Tools

Directas en el prompt (siempre disponibles):

| Tool | Efecto | Créditos |
|---|---|---|
| `ask_user {question, options[], multiple}` | Pregunta estructurada; corta el turno | 0 |
| `ask_user_for_assets {message, assetType image\|video\|any, max 1..6}` | Widget `assets.request` que abre el selector de adjuntos; corta el turno (hilo `idle`) | 0 |
| `get_brand_dna` · `save_brand_dna` | Leer o actualizar el perfil | 0 |
| `search_assets {query, type}` | Busca en la librería | 0 |
| `generate_image {prompt, aspectRatio, count, references[≤4]}` | Encola la generación | por imagen |
| `generate_carousel {caption, aspectRatio 1:1/4:5, slides 2–10 de {assetId} o {prompt}}` | Implementado: reusar imágenes de la librería no cuesta; las slides nuevas se generan ocultas de la Library y el worker cierra el carrusel con la última | por slide nueva |
| `generate_video {prompt, aspectRatio 1:1/9:16/16:9, durationSeconds 5\|10, imageAssetId?, lastImageAssetId?}` | Encola en `generate.video` (implementado). Con `lastImageAssetId` (exige `imageAssetId`) hace una transición del primer al último frame con `VIDEO_FRAMES_MODEL` (`generation_method = first_last_frame`) | por segundo (texto) o fijo (imagen) |
| `add_captions {assetId, language}` | Implementado: subtítulos automáticos sobre un video listo de la marca con `VIDEO_CAPTIONS_MODEL`; crea un video nuevo (`generation_method = captions`) y conserva el original. Solo videos | `video_add_subtitles` (1) |
| `generate_ugc_video {actorId, script ≤300, aspectRatio 9:16/16:9, durationSeconds 4\|6\|8, productAssetId?}` | Implementado: actor del catálogo (`@chizpa/shared/ugc`) hablando a cámara con audio; con producto, lo sostiene | `video_speaking_ai_ugc` o `…_holding_product`, 1,5 por segundo |
| `translate_asset {assetId, language es/en/pt/fr/de/it/ja/ko}` | Implementado: crea un asset nuevo (`generation_method = translate`). Imagen: se regenera con la original como referencia y el texto traducido; email y blog: traducción con el modelo de texto; video: doblaje en fal. Los carruseles no se traducen todavía | `asset_translation` (1) o `video_translate` por segundo del original |
| `revise_email {assetId, instructions ≤4000}` | Implementado: crea un email nuevo a partir de uno listo de la marca siguiendo las instrucciones (`generation_method = revision`); conserva el original. Solo emails | `email_concept` |
| `read_url {url}` | Implementado: lee una página pública con el fetcher seguro y devuelve título, texto, hasta 6 imágenes y 5 productos | 0 |
| `save_image_from_url {imageUrl, title?}` | Implementado: descarga PNG, JPEG o WebP (≤10 MB) y crea un asset listo (`generation_method = url`) para usarlo como referencia | 0 |
| `edit_video` · `add_video_captions` | Encola | por segundo |
| `generate_email {request, html?}` · `generate_blog` | Genera y guarda el asset | 1 |
| `connect_account {platform}` | Emite el widget `connect` | 0 |
| `save_brand_memory {memory ≤1000, scope}` · `search_brand_memories {query?, scope?, limit}` · `list_brand_memories` · `update_brand_memory` · `delete_brand_memory` | Implementado: memoria de marca por ámbito (general, image, video, email, newsletter, social, ads, seo), máximo 200 por marca. La búsqueda acepta palabras y alternativas con `OR`. Las 20 más recientes van al prompt como datos de referencia; el usuario las edita en Brand DNA → Memoria | 0 |
| `search_documentation {query, limit ≤10}` · `get_doc_page {slug}` | Implementado: busca y lee los artículos del centro de ayuda (`@chizpa/shared/help`, público en `/ayuda`). Búsqueda por términos sin acentos ni palabras vacías, ponderando título, resumen y cuerpo; devuelve fragmento y enlace `/ayuda/<slug>` | 0 |
| `search_tools` · `call_tool` | Descubrimiento perezoso del resto | — |

Por descubrimiento (para no inflar el contexto): cuentas y analytics sociales,
crear y editar posts, Meta Ads (`list_ad_campaigns`, `get_ads_stats`,
`update_ad_campaign_status` y `create_ad_draft`, que deja un borrador para
revisar en el wizard y nunca lanza), SEO
(`generate/get/schedule/cancel_seo_article`, `get_seo_context`), tareas
(`create/update/list_scheduled_tasks`, `list_scheduled_task_executions`),
`get_integrations`, `disconnect_account`,
competidores.

Integraciones y redes (implementadas, en `apps/agent/src/agent/integration-tools.ts`):

| Tool | Efecto |
|---|---|
| `get_integrations {}` | Zona horaria, redes conectadas con su estado, Meta Ads con la cuenta publicitaria y el blog (proveedor y si publica solo) |
| `update_social_post {postId, caption?, scheduledAt?}` | Edita un post que sigue en revisión; los aprobados o publicados devuelven `not_editable` |
| `get_social_analytics {platform?, fromDate?, toDate?, limit ≤40}` | Métricas por post desde Zernio (`GET /v1/analytics` del perfil de la marca) |
| `disconnect_account {platform, approvalId?}` | Siempre pide aprobación; al aprobar desconecta en el proveedor y borra la conexión (redes, Meta Ads o blog) |

### Puerta de aprobación

`apps/agent/src/agent/approvals.ts`. Las tools de generación cotizan su gasto
(`quote` del ledger) antes de reservar. Si el gasto acumulado del turno supera
`AGENT_SPEND_APPROVAL_CREDITS` (por defecto 10), o si la tool es
`disconnect_account`, se crea un `agent_action_requests` pendiente y el widget
`approval`, y el turno termina en `awaiting_input`. La tool devuelve
`needs_approval` con el `requestId`.

El usuario decide con la acción de servidor `chizpa.approval.decide`
(`POST /v1/threads/{id}/actions`, `payload.decision` = `approved` o
`rejected`). Esto marca el pedido y abre un turno con «Apruebo (approvalId X)»
o «No apruebo». El historial del modelo incluye la nota
`[Aprobación X …. Llamada: tool {args}]`, así que el modelo repite la misma
llamada con `approvalId`. La aprobación es de un solo uso (`executed`), queda
limitada al hilo y al tipo de acción, y exige parámetros idénticos (JSON con
claves ordenadas). Las tareas programadas pasan por la misma puerta.

**Mejora sobre Holo**: Holo no tiene tools de creación de posts aunque su prompt
las menciona [holo §14]. Chizpa sí implementa `create_social_post` y
`update_social_post`, que dejan el post en `needs_review`.

## Reglas del agente (prompt del sistema)

1. **Aprobación explícita** antes de publicar, programar, lanzar o modificar ads, gastar créditos por encima del umbral del turno (configurable, por defecto 10) o crear tareas recurrentes. Se implementa con `agent_action_requests`: la tool queda pendiente hasta que el usuario aprueba desde un widget.
2. Tareas recurrentes: como mínimo cada 1 h, 20 activas por marca, sin recordatorios únicos, y el prompt de la tarea tiene que ser autosuficiente.
3. Estilo: titulares de 8 palabras o menos, sin guiones largos en captions, idioma = `content_language` de la marca.
4. SEO: outline → aprobación → borrador con portada 16:9 → aprobación de artículo y hora → programación.
5. Nunca inventar métricas: las de Ads y social salen siempre de una tool.
6. Si faltan créditos: emitir el widget `topup` y no encolar.

Los permisos se validan en la tool, no en el prompt: el prompt solo orienta.

## Prompts de la UI

La UI arma prompts y abre o continúa un hilo [holo §13]. Ejemplos que hay que
replicar:

| Origen en la UI | Prompt |
|---|---|
| Create content → tool | `Create {n} {tipo} for {producto}` + parámetros del wizard como `inferenceOptions` |
| Calendario → Add post | `Schedule this image on {fecha}.` + adjunto |
| Asset → Publish | `Publish this.` + adjunto |
| Asset → Edit in chat | `Edit this {tipo}: ` + adjunto, con foco en el input |
| Post → Edit | `Help me update this post` + referencia al post |
| Tarea → Edit | `Edit scheduled task "{nombre}"` |
| Integración → Connect | `Connect my {plataforma} account` |
| Ads vacío | `Start with Meta ads` |

Los textos viven en `messages/*.json` con placeholders ICU; el prompt se envía
en el idioma de la marca.

## Evaluación

- Suite de evals en `apps/agent/evals/` con casos de la spec: cada prompt de la tabla anterior tiene que terminar en la tool correcta, con los parámetros esperados y sin acciones sin aprobación.
- Se corre en CI con el proveedor real en un presupuesto fijo, y con el proveedor `fake` en cada PR.
