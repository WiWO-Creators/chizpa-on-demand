---
title: Integraciones
fecha: 2026-11-18
---

# 09. Integraciones

Clientes en `packages/integrations`. Las credenciales nunca se guardan en claro:
`integration_accounts.credentials_ref` apunta a un registro cifrado con
AES-256-GCM (`INTEGRATIONS_ENC_KEY`), y solo el worker y los route handlers que
lo necesitan lo descifran.

**Patrón de conexión [holo]**: "Connect" en la UI abre un hilo del agente
("Connect my X account"), el agente revisa el estado (`task`: "Checked account")
y emite el widget `connect`. El widget abre el OAuth o el modal del proveedor.
Al volver, el callback marca la cuenta y la UI notifica al hilo con
`chizpa.*.oauth.pending` → `widget_result`.

## Redes sociales (Zernio)

Holo usa **Zernio** (antes Late, `late_profile_id`) como capa unificada de
publicación. Chizpa hace lo mismo.

- **Perfil**: un perfil de Zernio por marca (`brands.zernio_profile_id`), creado de forma perezosa al conectar la primera red.
- **Plataformas**: Instagram, Facebook, TikTok, LinkedIn (perfil y organizaciones), X, YouTube, Threads y Pinterest (tableros).
- **Conectar**: la API de Zernio devuelve la URL de OAuth; el callback llega a `/api/integrations/social/callback`. Algunas plataformas piden un segundo paso de selección (páginas de Facebook, organizaciones de LinkedIn, tableros de Pinterest, subreddits) [holo: `/social/accounts/{id}/facebook-pages`, etc.].
- **Publicar**: en el job `publish`: subir media desde R2 (URL firmada de lectura), crear el post en Zernio con `publishNow` y guardar `external_post_id`. Errores de token → la cuenta pasa a `expired` y se notifica.
- **Webhooks de Zernio** (`/api/webhooks/zernio`, firmados): estado final del post, token revocado.
- **Analytics**: `analytics_get_analytics` desde la tool del agente, cacheado 1 h.

## Meta Ads

Lectura y escritura sobre la Marketing API, con la conexión hecha vía Zernio [holo]
o directa con la app de Meta propia (decisión en la fase 5 según la cobertura
de la API de Zernio).

- **Estado** (`ads/status`): conectado, token y vencimiento, cuenta publicitaria, página de Facebook, pixel, facturación verificada y moneda.
- **Ads manager**: pestañas Campaigns y Analytics. Insights diarios (spend, link clicks, CPC, CPM) sincronizados por el worker cada 3 h en `ad_insights_daily`, y top ads.
- **Wizard de campaña** [holo §13], guardado en `ad_drafts`:
  1. Estructura: recomendada o existente.
  2. Creativos: hasta 5 imágenes o videos de la librería, o subidos.
  3. Anuncio: primary text (500 caracteres), headline (255, con "Regenerate" por IA), CTA (Learn more, Contact us, Get offer, Get quote, Shop now, Sign up, Subscribe, Watch more, Download, Book now) y URL. Previews de FB Post, IG Post y Story.
  4. Review & Launch: ubicaciones (con el aviso de EU/EEA), presupuesto diario sugerido y aviso de facturación sin verificar. "Launch" queda deshabilitado mientras la facturación no esté verificada.
  5. Ajustes: presupuesto diario (mínimo en moneda de la cuenta), optimización por conversión (requiere pixel: Lead, Purchase, Complete registration), países incluidos y excluidos.
- **Lanzar**: job `ads` sin reintentos automáticos. Crea campaña, ad set y anuncios en estado `PAUSED`, verifica y luego activa. Ante un fallo parcial borra lo creado. Siempre requiere `agent_action_requests` aprobado o un clic explícito en Launch.
- Salir del wizard pide confirmar ("Discard launch progress?").

## WordPress

Dos modos [holo]:
- **WordPress.com**: OAuth2 de WordPress.com, que da acceso a la REST API del sitio.
- **Self-hosted**: site URL, usuario y application password. Requisitos: WP 5.6+, HTTPS, REST API activa y rol Admin o Editor. Se valida con `GET /wp-json/wp/v2/users/me?context=edit`.
- **Publicar un artículo**: subir la portada a `/wp/v2/media` y crear el post con título, slug, contenido HTML (desde el Markdown) y meta (Yoast o RankMath si existen, si no `excerpt`). Se guarda `live_url`.

## Shopify

- **Conexión**: dominio `.myshopify.com` → OAuth de una app propia de Chizpa (Holo usa la de Zernio, "Social Connector") con scopes `read_content` y `write_content` (+ `read_products` para importar el catálogo).
- **Paso extra**: elegir el blog destino.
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
en Holo y quedan para la fase 7.
