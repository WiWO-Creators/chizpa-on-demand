---
title: Integraciones
fecha: 2026-11-18
---

# 09. Integraciones

Clientes en `packages/integrations`. Las credenciales nunca se guardan en claro:
`integration_accounts.credentials_ref` apunta a un registro cifrado con
AES-256-GCM (`CREDENTIALS_ENCRYPTION_KEY` y sus versiones
`CREDENTIALS_ENCRYPTION_KEY_V<n>` / `_CURRENT`, ver doc 11), y solo el worker y
los route handlers que lo necesitan lo descifran.

**Patrón de conexión [holo]**: "Connect" en la UI abre un hilo del agente
("Connect my X account"), el agente revisa el estado (`task`: "Checked account")
y emite el widget `connect`. El widget abre el OAuth o el modal del proveedor.
Al volver, el callback marca la cuenta y la UI notifica al hilo con
`chizpa.*.oauth.pending` → `widget_result`.

## Redes sociales (Zernio)

Holo usa **Zernio** (antes Late, `late_profile_id`) como capa unificada de
publicación. Chizpa hace lo mismo.

- **Perfil**: un perfil de Zernio por marca (`brands.zernio_profile_id`), creado de forma perezosa al conectar la primera red.
- **Plataformas**: Instagram, Facebook, TikTok, LinkedIn (perfil y organizaciones), X, YouTube, Threads, Pinterest (tableros), Bluesky y Google Business Profile.
- **Registro único de redes**: `SOCIAL_PLATFORM_REGISTRY` en `packages/shared/src/social.ts` (id propio, `providerId` de Zernio si difiere, nombre, límite de caption y cómo se cuenta, piezas por post y formatos por media). Para sumar una red basta una entrada nueva (límites en la doc de Zernio, `/platforms/<red>`) y, opcional, su ícono en `platform-icon.tsx`; no hay migración (`integration_accounts.provider` es texto). `SocialPlatform` es un `string` abierto: una red sin ficha conecta y publica con límites seguros por defecto (280 caracteres, 1 pieza, solo feed), nombre capitalizado e ícono genérico. Quedan fuera los ids de Ads (`*ads`) y los proveedores no sociales.
- **Ids de Zernio**: X es `twitter` en Zernio (`/v1/connect/x` responde 400); el proveedor traduce con `toProviderPlatform` / `fromProviderPlatform`. Bluesky conecta por la misma URL hospedada (`GET /v1/connect/bluesky` devuelve `authUrl` con el login de app password).
- **Sin soporte aún**: Telegram (conecta con código de acceso, no con `authUrl`), Discord y Slack (bot y canal), Reddit (pausado por Reddit) y Snapchat (beta cerrada).
- **Conectar**: la API de Zernio devuelve la URL de OAuth; el callback llega a `/api/integrations/social/callback`. Algunas plataformas piden un segundo paso de selección (páginas de Facebook, organizaciones de LinkedIn, tableros de Pinterest, subreddits) [holo: `/social/accounts/{id}/facebook-pages`, etc.].
- **Segundo paso (hecho)**: Facebook (página), LinkedIn (perfil personal u organización) y Pinterest (tablero) usan `GET/PUT /v1/accounts/{id}/facebook-page`, `linkedin-organizations` + `PUT linkedin-organization` y `pinterest-boards` de Zernio. Tras el OAuth se toma el destino que Zernio ya tenga elegido o, si hay uno solo, se elige; si no, la UI abre el selector. El destino se guarda en `integration_accounts.settings.destination` y sobrevive a la reconexión. El worker no publica en Facebook ni Pinterest sin destino (el post falla con un aviso). Reddit no está entre las redes soportadas.
- **Publicar**: en el job `publish`: subir media desde R2 (URL firmada de lectura), crear el post en Zernio con `publishNow` y guardar `external_post_id`. Errores de token → la cuenta pasa a `expired` y se notifica.
- **Webhooks de Zernio** (`/api/webhooks/zernio`, firmados): estado final del post, token revocado.
- **Analytics**: implementado con la tool `get_social_analytics`, que llama a `GET /v1/analytics` (`profileId`, `platform`, `fromDate`/`toDate`, `limit`, orden por fecha descendente). Solo se conservan las métricas numéricas por post (impresiones, alcance, likes, comentarios, compartidos, guardados, clics, vistas, engagement). Sin caché todavía.

## Meta Ads

Lectura y escritura sobre la Marketing API, con la conexión hecha vía Zernio [holo].
La fase 6 se implementó sobre la API de Ads de Zernio (conexión, cuentas,
lanzamiento, cambio de estado y métricas diarias); falta validarla contra una
cuenta publicitaria propia antes de descartar la app de Meta propia.

- **Estado** (`ads/status`): conectado, token y vencimiento, cuenta publicitaria, página de Facebook, pixel, facturación verificada y moneda.
- **Ads manager**: pestañas Campaigns y Analytics. Insights diarios (spend, link clicks, CPC, CPM) sincronizados por el worker cada 3 h en `ad_insights_daily`, y top ads.
- **Wizard de campaña** [holo §13], guardado en `ad_drafts`:
  1. Estructura: recomendada o existente.
  2. Creativos: hasta 5 imágenes o videos de la librería, o subidos.
  3. Anuncio: primary text (500 caracteres), headline (255, con "Regenerate" por IA), CTA (Learn more, Contact us, Get offer, Get quote, Shop now, Sign up, Subscribe, Watch more, Download, Book now) y URL. Previews de FB Post, IG Post y Story.
  4. Review & Launch: ubicaciones (con el aviso de EU/EEA), presupuesto diario sugerido y aviso de facturación sin verificar. "Launch" queda deshabilitado mientras la facturación no esté verificada.
  5. Ajustes: presupuesto diario (mínimo en moneda de la cuenta), optimización por conversión (requiere pixel: Lead, Purchase, Complete registration), países incluidos y excluidos.
- **Lanzar**: job `ads` (`kind: "launch"`) sin reintentos automáticos. Crea campaña, ad set y anuncios en estado `PAUSED` con una `Idempotency-Key` por versión del borrador y luego activa. Si la activación falla, la campaña queda pausada y registrada (no se pierde lo creado); un borrador atascado en `launching` pasa a fallido en el siguiente sync. Solo se lanza con un clic explícito en "Lanzar prueba".
- **Pausar/reanudar**: desde la tabla de campañas o por la tool del agente (solo a pedido explícito). Ambos encolan `ads` `kind: "status"`; el worker llama a Meta y actualiza el estado local. Un 401/403 marca la conexión como vencida.
- **Agente**: `list_ad_campaigns`, `get_ads_stats`, `update_ad_campaign_status` y `create_ad_draft`. El agente nunca lanza: deja un borrador y devuelve el enlace `/workspace/{brandId}/ads?draft={id}` para revisarlo en el wizard.
- **Proveedor**: `ADS_PROVIDER=fake` por defecto (local y E2E). La implementación real usa la API de Ads de Zernio; solo se prueba contra una cuenta publicitaria propia.
- Salir del wizard pide confirmar ("Discard launch progress?").

## WordPress

Dos modos [holo]:
- **WordPress.com** (hecho): OAuth2 sin scope global, así el usuario elige un sitio y el token sirve solo para ese sitio. El canje devuelve `blog_id` y `blog_url`; se publica en `https://public-api.wordpress.com/wp/v2/sites/{siteId}` con Bearer. La conexión se guarda como `wordpress` con `config.mode = "oauth"`.
- **Self-hosted**: site URL, usuario y application password. Requisitos: WP 5.6+, HTTPS, REST API activa y rol Admin o Editor. Se valida con `GET /wp-json/wp/v2/users/me?context=edit`.
- **Publicar un artículo**: subir la portada a `/wp/v2/media` y crear el post con título, slug, contenido HTML (desde el Markdown) y meta (Yoast o RankMath si existen, si no `excerpt`). Se guarda `live_url`.

## Shopify

- **Conexión**: dominio `.myshopify.com` → OAuth de una app propia de Chizpa (Holo usa la de Zernio, "Social Connector") con scopes `read_content` y `write_content` (+ `read_products` para importar el catálogo).
- **Implementado**: el callback (`/api/integrations/site/callback`) verifica el HMAC-SHA256 de la query con el client secret, que la tienda coincida con la del `state` y canjea el código en `/admin/oauth/access_token`. El formulario manual (dominio, blog y token de app personalizada) sigue como alternativa.
- **Paso extra**: elegir el blog destino. Si la tienda tiene un solo blog se elige solo; si no, la UI abre el selector y el worker no publica hasta elegirlo.
- **Proveedor**: `SITE_OAUTH_PROVIDER=fake` por defecto (vuelve al callback con una tienda y un sitio de demo). `real` usa `WPCOM_CLIENT_ID/SECRET` y `SHOPIFY_CLIENT_ID/SECRET` (+ `SHOPIFY_SCOPES`). La URL de callback a registrar en ambas apps es `{APP_URL}/api/integrations/site/callback`.
- **Publicar**: Admin GraphQL `articleCreate` con la imagen.
- **Productos**: `products.json` público o Admin API para importar a `brand_products`.

## SEO: webhook y custom

- **Webhook** [holo `spec/seo-connections.json`]: POST del artículo a la URL del cliente, firmado con HMAC-SHA256 (secreto por conexión) y cabeceras de timestamp. `canAutoPublish` indica si el cliente publica al recibir.
- **Custom**: `publishKey` + `blogPageUrl`, para una integración hecha a mano por el cliente.

## Competidores (Meta Ad Library)

- Búsqueda de páginas de Facebook por nombre y país [holo: `fb-discovery/facebook-pages/search`].
- Scraping de anuncios activos con la Ad Library API (o un scraper con navegador headless como fallback) en la cola `scrape`, con estado y error por competidor.
- Imágenes y videos de anuncios se sirven por el proxy de medios del VPS.

## Email transaccional (Resend)

Invitaciones, verificación, magic link, aviso de pago fallido, créditos bajos,
resumen semanal (si la tarea lo pide) y links firmados de upgrade. Plantillas
React Email en `packages/emails`.

## Fuera de la paridad inicial

WhatsApp y proveedores de email marketing (Klaviyo, Mailchimp): existen ocultos
en Holo. La evaluación y el diseño propuesto están en
[14-evaluacion-whatsapp-email.md](14-evaluacion-whatsapp-email.md).
