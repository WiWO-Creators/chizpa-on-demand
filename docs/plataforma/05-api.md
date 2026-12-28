---
title: API
fecha: 2026-11-18
---

# 05. API

API REST en `apps/app` (`/api/*`, Vercel) y API de streaming en `apps/agent`
(`agent.chizpa.com`, VPS). Los contratos son esquemas zod en
`packages/shared/contracts`. La referencia del original son 132 endpoints
observados (`../tryholo-re/spec/api-observed.json`) y 135 operaciones del
cliente OpenAPI (`spec/openapi-client.json`). No replicamos las rutas de Holo
1:1: las agrupamos por recurso.

## Convenciones

- JSON en `camelCase`. Fechas en ISO 8601 UTC.
- **Auth**: cookie de sesión de Better Auth. El agente usa `Authorization: Bearer <token corto>`.
- **Alcance**: las rutas de marca son `/api/brands/{brandId}/…`. El handler resuelve la marca y verifica que el usuario sea miembro de su equipo antes de cualquier consulta.
- **Paginación**: por cursor, `?cursor=&limit=` (máx. 100) → `{ items, nextCursor }`.
- **Errores**: `{ error: { code, message, details? } }` con status HTTP coherente (400, 401, 402 si faltan créditos, 403, 404, 409, 422, 429, 500).
- **Idempotencia**: las escrituras que gastan créditos o tocan proveedores aceptan `Idempotency-Key`.
- **Rate limit**: en Vercel, reglas de Vercel Firewall para rutas públicas (signup, magic link, webhooks); en el VPS (agente y encolado), contadores por usuario y equipo en Redis.

## Recursos (`apps/app`)

### Cuenta, equipos y cuotas
| Método y ruta | Uso |
|---|---|
| `GET /api/me` | Usuario, equipos, último brand, `uiState` |
| `PATCH /api/me` | Nombre, idioma, timezone |
| `PATCH /api/me/ui-state` | Estado de UI (modales vistos, paneles) |
| `GET/PATCH /api/me/notifications` | Últimas 30 notificaciones y `unread` / marca como vistas las `ids` indicadas (o todas si se omiten). Solo toca filas del usuario. |
| `GET/PUT /api/me/surveys/{survey}` | Encuesta in-app (`getting-started`): `{ pending }` / guarda `score` 1–5, `comment` o `dismissed`. Pendiente si el usuario ya conversó con el agente y no respondió. |
| `GET /api/teams/{teamId}/members` · `PATCH …/members/{id}` · `DELETE …/members/{id}` | Miembros y roles |
| `POST /api/teams/{teamId}/invitations` · `GET` · `DELETE …/{id}` | Invitaciones |
| `POST /api/invitations/accept-all` | Aceptar invitaciones pendientes al entrar [holo] |
| `GET /api/teams/{teamId}/quotas` | `{ brands: {used, limit}, members: {used, limit}, parallelJobs }` |
| `GET /api/teams/{teamId}/stats` | Racha, assets creados, tiempo y dinero ahorrados |

### Marcas y Brand DNA
| Método y ruta | Uso |
|---|---|
| `GET/POST /api/brands` · `GET/PATCH/DELETE /api/brands/{id}` | CRUD; `POST` valida la cuota |
| `POST /api/brands/{id}/research` | Encola el research (crawl + análisis), 202 |
| `GET/PUT /api/brands/{id}/dna` | Brand DNA completo; devuelve `dnaScore` |
| `PUT /api/brands/{id}/pillars` | Pilares |
| `…/colors`, `…/fonts`, `…/logo` | Identidad visual (el logo se sube con URL firmada) |
| `GET/POST /api/brands/{id}/products` · `PATCH/DELETE …/{pid}` | Productos |
| `POST /api/brands/{id}/products/import` | Import desde URL, encolado [holo: `product-quick-import`] |
| `GET /api/brands/{id}/competitors` · `DELETE …/{cid}` | Competidores con su estado de lectura; borrar quita también sus anuncios y vistas previas. El alta va por el agente |
| `GET /api/brands/{id}/competitor-ads?competitorId=` | Galería: vista previa firmada y días activo (máx. 120) |
| `POST /api/brands/{id}/competitor-ads/{adId}/clone` | Copia la vista previa a la Library (`generation_method = competitor_ad`) para adjuntarla al chat; 201 |
| `GET/POST/PATCH/DELETE /api/brands/{id}/memories` | Memoria de marca |

### Assets y librería
| Método y ruta | Uso |
|---|---|
| `GET /api/brands/{id}/assets?type=&favourite=&trash=&cursor=` | Listado |
| `GET/PATCH/DELETE /api/assets/{assetId}` | Detalle, favorito, borrar (soft) |
| `POST /api/assets/{assetId}/restore` | Restaurar de la papelera |
| `POST/DELETE /api/assets/{assetId}/share` | Activa (o reutiliza) el enlace público `{ url }` / lo revoca. Solo assets `ready` fuera de la papelera. El detalle del asset trae `shareUrl`. |
| `POST /api/assets/bulk` | `{ ids[], action: delete|restore|favourite|unfavourite }` |
| `POST /api/brands/{id}/trash/empty` | Vaciar papelera |
| `GET /api/assets/{assetId}/download` | Redirige a la URL firmada; emails en HTML; blogs con `?format=md|html|docx` (Markdown, documento HTML completo o Word) |
| `POST /api/assets/download-zip` | Encola un ZIP en el VPS; responde con `jobId` |
| `POST /api/uploads` · `POST /api/uploads/{id}/complete` | URL firmada de subida a R2 y confirmación |
| `GET /api/brands/{id}/asset-counts` | Conteos por tipo [holo: RPC `get_team_asset_counts`] |

### Social
| Método y ruta | Uso |
|---|---|
| `GET /api/brands/{id}/social/posts?from=&to=` | `{ brandTimeZone, posts[] }` [holo] |
| `POST /api/brands/{id}/social/posts` | Publicar desde la Library: `{platforms[], postType, assetIds[], caption?}` crea un post `needs_review` por red con fecha propuesta (primera hora en punto con 1 h de margen); valida formato por red y media → `201 { postIds }` |
| `PATCH /api/social/posts/{postId}` | Caption, fecha |
| `POST /api/social/posts/{postId}/approve` | `needs_review` → `scheduled` + job |
| `POST /api/social/posts/{postId}/reschedule` · `…/cancel` | Mover o cancelar el job |
| `GET /api/brands/{id}/social/accounts` | Cuentas conectadas |

### SEO
| Método y ruta | Uso |
|---|---|
| `GET /api/brands/{id}/seo/articles?from=&to=` | Artículos por fecha (con `topic`, `format` y el blog si existe) |
| `GET /api/brands/{id}/seo/plan` | Ritmo semanal del plan, o `null` si falta configurarlo |
| `GET/PATCH/DELETE /api/brands/{id}/seo/articles/{articleId}` | Detalle; editar fecha, idea (`topic`, `keyword`, `format`, solo en `idea`) o borrador (`title`, `metaTitle`, `metaDescription`, `slug`, `bodyMd`); quitar del calendario |
| `POST /api/brands/{id}/seo/articles/{articleId}/actions` | `approve`, `cancel`, `publish_now` o `mark_published` (con `liveUrl` opcional) |
| `GET/PUT/DELETE /api/brands/{id}/integrations/seo` | Conexión de publicación (WordPress, Shopify, webhook, custom) |
| `POST /api/brands/{id}/integrations/seo/oauth` | Inicia el OAuth del blog (`{platform: "wordpress"}` o `{platform: "shopify", shopDomain}`) y devuelve `{url}` |
| `GET /api/integrations/site/callback` | Callback de WordPress.com y Shopify: valida el `state` firmado, el HMAC de Shopify y la tienda; guarda el token cifrado y vuelve con `?connected=wordpress|shopify` (más `selectBlog=1` si falta el blog) |
| `GET/PUT /api/brands/{id}/integrations/seo/blogs` | Blogs de la tienda Shopify conectada (`{blogs, selectedId}`) y elección (`{blogId}`, debe ser de la tienda) |

El plan con IA y la escritura viven en el agente porque reservan créditos y
encolan trabajos (ver la API del agente).

### Ads
| Método y ruta | Uso |
|---|---|
| `GET /api/brands/{id}/ads/status` | Conexión, cuenta, página, pixel, facturación verificada |
| `GET /api/brands/{id}/ads/campaigns` · `…/insights?from=&to=` | Lectura (cacheada desde el worker) |
| `GET/PUT /api/brands/{id}/ads/drafts/{draftId}` | Estado del wizard |
| `POST /api/brands/{id}/ads/drafts/{draftId}/launch` | Encola el lanzamiento; requiere aprobación explícita |
| `PATCH /api/ads/campaigns/{id}/status` | Pausar o activar |

### Tareas programadas
| Método y ruta | Uso |
|---|---|
| `GET/POST /api/brands/{id}/scheduled-tasks` · `PATCH/DELETE …/{tid}` | CRUD; valida el límite de 20 y la frecuencia ≥ 1 h |
| `GET /api/brands/{id}/scheduled-tasks/calendar-automation?pillar=social\|seo` | `{firstScheduledAt, latestScheduledAt, hasScheduledPost, hasContentTask}` para el aviso de automatizar el calendario |
| `POST …/{tid}/run` · `…/pause` · `…/resume` | |
| `GET …/{tid}/runs` | Historial |

### Integraciones
| Método y ruta | Uso |
|---|---|
| `GET /api/brands/{id}/integrations` | Estado por proveedor |
| `POST /api/brands/{id}/integrations/{provider}/connect` | Devuelve la URL de OAuth (Zernio, Meta, WordPress.com, Shopify) |
| `GET /api/integrations/{provider}/callback` | Callback de OAuth; redirige a `/integrations/{provider}/success|error` |
| `POST /api/brands/{id}/integrations/wordpress/self-hosted` | URL, usuario, application password (se valida contra la REST API) |
| `DELETE /api/integrations/{accountId}` | Desconectar |
| `GET/PUT /api/brands/{id}/integrations/{accountId}/destination` | Segundo paso de Facebook, LinkedIn y Pinterest: lista páginas, organizaciones o tableros (`{kind, options, selectedId}`) y elige uno (`{destinationId}`; `null` = perfil personal de LinkedIn). El callback social vuelve con `?select={accountId}` si falta elegir |

### Créditos y billing
| Método y ruta | Uso |
|---|---|
| `GET /api/teams/{teamId}/credits` | Balance, grants, últimas transacciones |
| `GET /api/credit-costs` | Tabla pública de costos |
| `GET /api/teams/{teamId}/subscription` | Plan actual y opciones (`changeType`, `effective`) [holo] |
| `POST /api/teams/{teamId}/subscription/checkout` | Stripe Checkout de suscripción |
| `POST /api/teams/{teamId}/subscription/change` | Upgrade inmediato o cambio de cadencia al renovar |
| `POST …/subscription/cancel` · `…/resume` · `…/pause` | |
| `PUT /api/teams/{teamId}/subscription/extra-credits` | Créditos recurrentes extra (no disponible en Starter) |
| `GET /api/topup-products` · `POST /api/teams/{teamId}/topups/checkout` | Top-ups |
| `POST /api/teams/{teamId}/billing/portal` | Stripe Customer Portal (métodos de pago, datos de facturación) |
| `GET /api/teams/{teamId}/invoices` | Facturas con link al PDF de Stripe |
| `GET /api/teams/{teamId}/referral` | `{ code, url, rewardCredits, pending, rewarded }` |
| `POST /api/webhooks/stripe` | Webhook (firma verificada, idempotente) |

### Agente (lado Vercel)
| Método y ruta | Uso |
|---|---|
| `POST /api/agent/token` | Token corto para hablar con `agent.chizpa.com` |
| `GET /api/brands/{id}/threads?cursor=` | Lista de hilos (lectura directa de la base) |

### Interno y staff
| Método y ruta | Uso |
|---|---|
| `GET /api/staff/teams?q=` | Busca equipos por nombre, slug o email de miembro (máx. 20) |
| `GET /api/staff/teams/{id}` | Ficha: plan, saldo, cuotas, overrides, miembros y últimos ajustes |
| `POST /api/staff/teams/{id}/credits` | `{credits, reason}`; positivo suma (grant `admin`), negativo descuenta |
| `PATCH /api/staff/teams/{id}/quotas` | `{maxBrands, maxMembers, reason}`; `null` = plan, `-1` = ilimitado |
| `POST /api/staff/impersonate` | `{userId, reason}`; registra el motivo y abre sesión de 30 min como el usuario (no a otro staff) |
| `DELETE /api/staff/impersonate` | Termina la impersonación y vuelve a la sesión del staff |

`/api/staff/*` exige `user.role = admin` sin impersonar; para el resto responde 404. Llamar directo a `/api/auth/admin/impersonate-user` falla sin registro previo.
| `/api/internal/revalidate` | Solo con firma HMAC desde el VPS. |

## API del agente (`apps/agent`)

| Método y ruta | Uso |
|---|---|
| `POST /v1/brands/{brandId}/threads` | Crea un hilo con el primer mensaje; responde con SSE |
| `POST /v1/threads/{threadId}/messages` | Mensaje del usuario (texto, adjuntos, texto citado); SSE |
| `POST /v1/threads/{threadId}/structured-input` | Respuesta a `ask_user`; SSE |
| `POST /v1/threads/{threadId}/actions` | Acción de widget (`chizpa.*`); SSE |
| `POST /v1/threads/{threadId}/resume` | Reenvía los ítems desde `afterSeq` y retoma el stream si sigue corriendo |
| `POST /v1/threads/{threadId}/stop` | Detiene la respuesta en curso |
| `GET /v1/threads/{threadId}/items?afterSeq=` | Ítems persistidos |
| `POST /v1/brands/{brandId}/seo/plan` | `{postsPerWeek}` (1–7): crea con IA `postsPerWeek × 2` ideas (tema, keyword, enfoque) a las 10:00 locales de las próximas dos semanas, sin repetir temas del plan |
| `POST /v1/brands/{brandId}/seo/articles/{articleId}/write` | Pasa la idea a `writing`, reserva `blog_article` y encola el blog; 409 si ya se escribe, 402 sin créditos (la idea vuelve a `idea`) |
| `GET /v1/brands/{brandId}/competitors/search?q=` | Busca anunciantes en la Ad Library (máx. 8, 20/min por usuario) |
| `POST /v1/brands/{brandId}/competitors/advertisers` | `{advertisers}`: guarda (upsert por página de FB, tope `MAX_COMPETITORS`) y encola la lectura de anuncios; 202 |
| `POST /v1/brands/{brandId}/competitors/{competitorId}/refresh` | Vuelve a leer sus anuncios; 202, 422 si no tiene página |

Eventos SSE en [06](06-agente.md#protocolo-de-streaming).

## API interna del worker

`POST https://worker.chizpa.com/internal/jobs/{queue}`, firmado con HMAC, para
que Vercel encole sin conectarse a Redis. `GET /internal/jobs/{id}` devuelve el
estado. `GET /healthz` es público y sin datos.
