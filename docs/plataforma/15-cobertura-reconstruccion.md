---
title: Cobertura de reconstrucción frente a Holo
fecha: 2026-11-23
---

# 15. Cobertura de reconstrucción frente a Holo

Medición de la Fase 8 del [roadmap](13-roadmap.md): cuánto de lo que la spec de
Holo (`../tryholo-re/README.md`, §5–§14) obliga a reconstruir existe ya en el
clon. Es una medición estática del código del clon; no se ejecutó la app ni se
tocó `tryholo.ai`, y no se publicó nada en las cuentas prestadas de Instagram y
Meta Ads.

## Método

**Intento con REA.** `build_reconstruction_obligation_ledger` y
`evaluate_reconstruction_coverage` se probaron por CLI (Node 24, desde `/tmp`).
Ambos exigen tres entradas que aquí no existen en el formato requerido:
`evidence_bundle` (bundle exportado de REA), `reviewed_obligations` y un
`manifest` de reconstrucción (salida guardada en
`/tmp/chizpa-rea/ledger-empty-input.txt`). Armarlas implicaba reexportar la
Evidence del frontend de Holo, cuya proyección ya supera el presupuesto fijo de
96 MB de REA (`resource_constraint`, ver spec §14), así que no se forzó.

**Ledger equivalente (fallback acordado).** Se construyó a mano:

1. Obligaciones sacadas de la spec: rutas y vistas (§5, §14), capacidades de API
   (§9, §10, `spec/api-observed.json`, `spec/openapi-client.json`), tools del
   agente (§14, `spec/agent-tools-*.txt`), protocolo del chat (§7), catálogo de
   Create content (§6, §13), modelo de datos (§8), créditos y billing (§10),
   integraciones (§5) y flujos observados (§13–§14).
2. Cada obligación se mapea **por capacidad**, no por ruta literal: Holo usa
   Supabase y Fly, el clon su propia API (`apps/app/src/app/api`, `apps/agent`,
   `apps/worker`, `packages/*`).
3. Estado: **cubierta** (1 punto; existe y hace lo mismo), **parcial** (0,5;
   existe una variante o falta una parte) o **faltante** (0). Evidencia: ruta
   del clon (y línea cuando la comprobación fue puntual).
4. Las excepciones deliberadas (sección final) se excluyen del denominador.

Los archivos de trabajo (sondeos, esquemas de REA, salida cruda) están fuera del
repo, en `/tmp/chizpa-rea/`.

**Límites de la medición.** Es estática: una obligación "cubierta" significa que
el código existe y está cableado, no que se haya probado contra Holo. Hay e2e de
Playwright para la mayoría de las áreas (`apps/app/e2e/*.spec.ts`). Las
comprobaciones por patrón (`rg`) confirman presencia, no corrección.

## Cobertura por área

| Área | Obligaciones | Cubiertas | Parciales | Faltantes | Cobertura |
|---|---:|---:|---:|---:|---:|
| A. Rutas y vistas | 36 | 28 | 3 | 5 | 82 % |
| B. Capacidades de API | 75 | 57 | 7 | 11 | 81 % |
| C. Tools del agente | 29 | 18 | 4 | 7 | 69 % |
| D. Protocolo del chat y reglas | 21 | 18 | 3 | 0 | 93 % |
| E. Create content (catálogo y wizard) | 37 | 35 | 0 | 2 | 95 % |
| F. Modelo de datos (36 tablas citadas) | 36 | 26 | 4 | 6 | 78 % |
| G. Créditos, planes y billing | 14 | 11 | 3 | 0 | 89 % |
| H. Integraciones (11 redes y proveedores + Webhook y Custom) | 13 | 13 | 0 | 0 | 100 % |
| I. Flujos observados (§13–§14) | 42 | 39 | 2 | 1 | 95 % |
| **Global** | **303** | **245** | **26** | **32** | **85 %** (81 % contando solo cubiertas) |

Cobertura = (cubiertas + 0,5 × parciales) / obligaciones.

### Evidencia de lo cubierto (resumen)

- **Rutas (A).** Auth: `apps/app/src/app/(auth)/{login,signup}/page.tsx`; Google y magic link en `apps/app/src/lib/auth.ts:6,46`. Selector de marcas: `app/brands/page.tsx:16`. Onboarding `website-url`, `analyzing`, `select-pillars`, `brand-dna-review`, `manual-brand-profile`, `invite-team`: `app/onboarding/[brandId]/[step]/page.tsx:23,109-117`. Las 9 vistas del workspace: `app/workspace/[brandId]/[view]/page.tsx:5-13`. Visor de asset: `components/workspace/library/asset-viewer.tsx`. Settings con 6 secciones: `components/workspace/settings/settings-dialog.tsx:26`. Menús de cuenta, marca y "Más": `components/workspace/{account-menu,brand-switcher,workspace-nav}.tsx`. Impersonación y encuesta: `components/impersonation-banner.tsx:14`, `chat/getting-started-survey.tsx:12`. Aviso móvil: `workspace/shell.tsx:153`. Billing: `app/billing/{upgrade,credits,success}`.
- **API (B).** Marcas, DNA, pilares, colores, fuentes, logo, productos, competidores y memorias bajo `apps/app/src/app/api/brands/[brandId]/`. Assets (detalle, restaurar, compartir, descarga, bulk, vaciar papelera, subidas): `api/assets/[assetId]/*`, `api/brands/[brandId]/{assets,trash/empty,uploads}`. Social: `social/posts/[postId]/actions/route.ts` (aprobar, reprogramar, cancelar) y segundo paso de destino en `integrations/[accountId]/destination/route.ts`. SEO, Ads, tareas programadas e integraciones: carpetas homónimas bajo la misma ruta. Equipos y cuotas: `api/teams/[teamId]/{credits,quotas,referral,stats,subscription}`. Webhooks: `api/webhooks/stripe/route.ts:21` y `webhooks/zernio/route.ts:1`. Staff: `api/staff/**`. API del agente: `apps/agent/src/routes.ts:183-319` (hilos, mensajes, structured-input, actions, resume, stop, exports) y `ads-routes.ts:32`, `brand-routes.ts:56,77`, `competitor-routes.ts:42-59`, `seo-routes.ts:97,109`.
- **Tools (C).** `apps/agent/src/agent/tools.ts` (`generate_image:522`, `generate_carousel:539`, `generate_video:553`, `generate_ugc_video:577`, `generate_email:598`, `generate_blog:604`, `revise_email:610`, `add_captions:616`, `translate_asset:622`, `create_social_post:628`, tareas `425-449`, `ask_user:469`, `ask_user_for_assets:483`, `get/save_brand_dna:497-502`, `search_assets:511`, `connect_account:695`), `memory-tools.ts:19-40`, `help-tools.ts:12,24`, `integration-tools.ts:105-150`, `ads-tools.ts:69-124`, `url-tools.ts:99,105`.
- **Chat (D).** Compuerta de aprobación antes de gastar créditos: `agent/approvals.ts` y `packages/shared/src/agent.ts:151`. Adjuntos y texto citado: `shared/src/agent.ts:9,21`. Ítem `task`: `shared/src/agent.ts:176,195`. Resume, stop y bloqueo por hilo: `routes.ts:312,319`, `lock.ts`. Widgets `asset.preview`, `topup`, `connect`, `assets.request`, `approval`: `components/workspace/chat/widgets.tsx:331-339`.
- **Create content (E).** 36 métodos con pasos declarativos en `apps/app/src/lib/create-content.ts`; pasos en `components/workspace/create-content/*`. Cubre las 22 herramientas capturadas en `shots/tools/` y las 7 que Holo solo declara en el bundle.
- **Datos (F).** `packages/db/src/schema/*` (60 tablas); ledger con reserva y captura en `packages/credits/src/ledger.ts:268`; 30 operaciones de costo sembradas en `packages/db/src/seed-data.ts:112`.
- **Créditos y billing (G).** Planes, cadencias y top-ups sembrados: `packages/db/src/seed-data.ts:50,129`. Checkout, top-up y Customer Portal: `api/teams/[teamId]/billing/[action]/route.ts:23-31`. Expiración de grants: `packages/credits/src/ledger.ts:351` (`expire`, tarea `expire-grants` del worker). Bonus diario: tarea `daily-bonus` del worker (`packages/credits/src/daily-bonus.ts`). Multiplicador por experimento: `packages/credits/src/amounts.ts:29`.
- **Integraciones (H).** `SOCIAL_PLATFORMS` incluye instagram, facebook, tiktok, linkedin, x, youtube, threads y pinterest (`packages/shared/src/social.ts:4`); WordPress (OAuth y self-hosted), Shopify, Webhook y Custom en `packages/integrations/src/{blog,site-oauth}.ts`; Meta Ads en `packages/integrations/src/ads.ts`.
- **Flujos (I).** Cada flujo de §13–§14 tiene componente y, en su mayoría, e2e: calendario y revisión de post (`socials/`, `e2e/socials.spec.ts`), wizard de Ads de 5 pasos con descarte y aviso EU/EEA (`ads/campaign-wizard.tsx:35`, `ads/wizard-steps.tsx:372`, `packages/shared/src/ads.ts:25,46`), tareas y plantillas (`packages/shared/src/scheduled-tasks.ts:4,6,39`), Library con papelera, bulk y descargas (`e2e/library*.spec.ts`), onboarding y score (`lib/onboarding.ts`, `packages/shared/src/brand-dna.ts`).

## Faltantes y parciales

Prioridad: **P1** bloquea paridad de usuario o la salida a producción; **P2**
funcionalidad visible de Holo con alternativa razonable; **P3** menor o
dependiente de un flag que Holo mantiene oculto.

| # | Obligación (spec) | Estado | Prioridad | Evidencia en el clon |
|---|---|---|---|---|
| 1 | Telemetría y errores: Sentry, PostHog, flags y experimentos (`/v2/experiments/*`, §2) | Parcial | P2 | Se reemplazó por `@chizpa/observability` (errores, eventos de producto y `feature_flags` propios, doc 17); sin Sentry ni PostHog. Quedan sin hacer los experimentos A/B: el multiplicador de costos (`packages/credits/src/amounts.ts:29`) no tiene fuente de experimento |
| 2 | Páginas de error y 404 globales; `/account-error` (§5) | Cubierta | P1 | `app/not-found.tsx`, `app/error.tsx` (reporta a observabilidad), `app/global-error.tsx` y `app/account-error/page.tsx` (verificado 2026-12-14) |
| 3 | `/no-subscription` y `/billing/check-subscription` (§5, §10) | Cubierta | P1 | `app/no-subscription/page.tsx` (estados cancelado, pausa, vencido y sin plan; el workspace redirige ahí en `workspace/[brandId]/layout.tsx:33`) y `app/billing/check-subscription/page.tsx`, que decide entre `/` y `/no-subscription` según el acceso del equipo |
| 4 | Tools de Ads del agente: ad sets y ads, DSA, `tracking_tags_*`, `conversions_*`, `create_standalone_ad` (§14) | Faltante | P2 | Solo `list_ad_campaigns`, `get_ads_stats`, `update_ad_campaign_status`, `create_ad_draft` (`agent/ads-tools.ts:69-124`) |
| 5 | Billing dentro de la app: pausar, restaurar, descuento, cambio de plan y cancelación, reintento de pago, monto custom de top-up (§10) | Parcial | P2 | Cubierto: cambio de plan (upgrade con prorrateo y downgrade agendado), cancelar/reactivar, pausar/reanudar, reintento de pago, listado paginado de facturas y monto custom de top-up con límites por env (`api/teams/[teamId]/billing/[action]/route.ts`, `lib/billing/subscription-actions.ts`, UI en `settings/plan-card.tsx` e `invoice-list.tsx`; detalle en doc 08). Falta el descuento de retención (cupón en el flujo de cancelación) y la verificación contra Stripe real: solo hay pruebas con Stripe simulado |
| 6 | `edit_video` (recorte y edición por chat) (§14) | Parcial | P2 | `edit_video` recorta un video listo entre dos segundos (`agent/tools.ts`, job `trim` en `worker/processors/video.ts`, ffmpeg local en `processors/video-edit.ts`, cobra `chat_edit`); crea un video nuevo y conserva el original. Faltan unir clips, velocidad y efectos (Holo solo declara la tool; su alcance real no es observable) |
| 7 | SEO del agente: `get_seo_context`, programar y cancelar artículo como tools; `calendar-plan` y `playbook` (§5, §14) | Parcial | P2 | `get_seo_context`, `schedule_seo_article` y `cancel_seo_article` en `agent/seo-tools.ts`, junto a `create_seo_article` y `list_seo_articles`. Sin `playbook` propio (existe la columna `seo_plans.playbook`, sin tool ni UI) |
| 8 | Pasos de onboarding `business-type`, `image-preferences`, `video-preferences` (§5, solo [est]) | Faltante | P3 | No están en `app/onboarding/[brandId]/[step]/page.tsx:23`; Holo tampoco los mostró al owner (§14) |
| 9 | Modal "Holo now works in chat" tras el onboarding y acciones `*.oauth.pending` del chat (§7, §14) | Faltante / parcial | P3 | Sin texto en `messages/es.json`; el OAuth vuelve por redirección (`api/integrations/social/callback/route.ts:32`) en vez de reanudar el hilo |
| 10 | Panel admin: reembolsos, pausa, cambio de producto, alta y cambio de email de usuarios (`/api/admin/*`) | Parcial | P3 | Staff cubre créditos, cuotas e impersonación (`api/staff/**`); el resto no existe |
| 11 | Tablas `goals`, `reports`, `creative_test_variations`, `product_groups`, `integration_sync_runs`, `actions` y UI de `brand_audiences` (§8, §9) | Faltante / parcial | P3 | `brand_audiences` existe en el esquema (`schema/brands.ts:205`) sin rutas ni UI; las otras no existen. Los reportes viven como tarea programada `weekly-report` |
| 12 | `browserless_agent` y `browserless_skill` (navegador en la nube con traspaso humano) (§14) | Faltante | P3 | Ninguna referencia en `apps/agent/src/agent/` |
| 13 | Ads: `ad-sets/{id}/status`, `generate-ad-angle` y `/ads/onboarding/*` (este último no se dispara en la UI de Holo) | Faltante | P3 | Solo estado por campaña (`api/.../ads/campaigns/[campaignId]/route.ts`) |
| 14 | Email: importar y exportar HTML, `update-email-html` (§6) | Faltante | P3 | El visor solo muestra y descarga el HTML (`library/asset-viewer.tsx:50-54`); la revisión por prompt sí existe (`revise_email`) |
| 15 | Boards (`/v2/boards*`), channel plans sociales y product-feedback | Faltante | P3 | Sin rutas ni tablas equivalentes |
| 16 | Idiomas de la UI: Holo ofrece 7, el clon 3 (§13) | Parcial | P3 | `apps/app/src/i18n/config.ts:1` (`es`, `en`, `pt-BR`); faltan `de`, `fr`, `it` y `pt-PT` |
| 17 | Bloqueo móvil por flag `mobile_gate` (doc 10) | Parcial | P3 | Aviso no bloqueante (`workspace/shell.tsx:153`); el flag no se implementó |
| 18 | Límites del agente: imagen hasta 4 referencias, video 3–10 s con 6 imágenes y 3 clips, carrusel 2–10 | Parcial | P3 | Validaciones por herramienta en `agent/tools.ts` sin verificación línea a línea en esta pasada |
| 19 | Bonus diario de créditos (§10) | Cubierta | P3 | Tarea `daily-bonus` del worker (00:05 UTC, `processors/maintenance.ts`) que llama a `grantDailyBonuses` (`packages/credits/src/daily-bonus.ts`): grant `daily_bonus` con ref `daily:AAAA-MM-DD`, vence a las 24 h y se otorga una vez por equipo y día. El monto sale de `plans.daily_bonus_credits` (configurable en la base, sembrado en `seed-data.ts`). Diferencia con la spec: el día es UTC, no la zona del equipo |

Actualización 2026-12-14: las filas 2, 3 y 19 pasaron a cubiertas y las filas 6 y
7 avanzaron; la tabla de cobertura por área (arriba) conserva los conteos de la
medición original y no se recalculó.

## Excepciones deliberadas

Estas obligaciones **no cuentan** en el denominador ni se consideran faltantes:

- **Publicación real y lanzamiento de ads.** Holo nunca se observó publicando
  en Instagram (Zernio) ni lanzando una campaña: las cuentas son prestadas, se
  canceló el único post aprobado y "Launch test" no se pulsó (spec §12). Hay
  código del clon para ambos caminos (`apps/worker/src/processors/publishing.ts:67`,
  `processors/ads.ts`), pero solo se valida con cuentas propias de prueba y el
  proveedor `fake`. El estado `published` y el cobro real de Ads quedan sin
  contrastar con Holo.
- **Pagos.** Compra, cambio, cancelación y reintento de plan se bloquearon a
  propósito (spec §12). El clon usa Stripe en lugar de Solidgate y Mercado Pago:
  se mapea la capacidad, no la pasarela. IVA y moneda dependen de la
  configuración de Stripe y no se midieron.
- **Código muerto de Holo.** Editor Konva y video-editor v1 (`/brand/*`
  redirige a `/workspace`, §14), rutas `/social/accounts`, `/social/posts` y
  `/ads/meta/connection` (404 observados) y `/ads/onboarding/*` sin disparo en la UI.
- **Lógica no observable de servidor.** Prompts, modelos, pipeline de research,
  generación y scheduler no se ven desde el cliente (spec §12); el clon los
  reimplementó con criterio propio y su fidelidad no es medible aquí.
- **Funciones ocultas de Holo.** WhatsApp y proveedores de email marketing
  existen en su código pero no en su pantalla de integraciones; el clon solo los
  evalúa ([14](14-evaluacion-whatsapp-email.md)).
- **Panel interno `/api/admin/*` y migraciones.** No se probó en Holo (36
  rutas sin observar); el clon cubre el subconjunto operativo en `/staff`.
- **Mejoras del clon sobre Holo** que no cuentan como obligación: zonas
  horarias IANA completas, email revisado sin el 404 de Holo, idea de blog que
  sí se envía, `/share/[token]`, notificaciones y centro de ayuda público.

## Siguiente paso

Cerrar los P1 (telemetría, páginas de error y estados sin suscripción) antes de
la migración a producción; los P2 caben en una iteración de la Fase 8; los P3
se revisan solo si el uso real los pide. Si se quiere un ledger firmado por REA,
hace falta exportar un `manifest` de reconstrucción y usar la Evidence de
`evidence/js-core.json` troceada por debajo de 96 MB.
