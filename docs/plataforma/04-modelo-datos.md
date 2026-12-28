---
title: Modelo de datos
fecha: 2026-11-18
---

# 04. Modelo de datos

PostgreSQL con Drizzle. Toda tabla de negocio lleva `id uuid` (v7),
`created_at` y `updated_at` (`timestamptz`). Las tablas que pertenecen a una
marca llevan `team_id` y `brand_id`, para que cada consulta filtre por equipo
sin joins. Origen: [holo] `spec/supabase-observed.json` y §8 de la spec,
normalizado [chizpa].

## Identidad y equipos

Tablas de Better Auth (`user`, `session`, `account`, `verification`,
`organization`, `member`, `invitation`), más extensiones propias:

| Tabla | Columnas clave | Notas |
|---|---|---|
| `user` | `email`, `name`, `image`, `locale`, `timezone`, `role` (`user`, `admin`), `banned`, `ban_reason`, `ban_expires` | `timezone` personal, distinta de la de la marca [holo]. `role = admin` es staff (plugin admin de Better Auth); se asigna solo en la base. |
| `organization` (equipo) | `name`, `slug`, `billing_currency`, `stripe_customer_id`, `referral_code`, `max_brands_override`, `max_members_override` | Los overrides los fija el staff: `null` usa el plan, `-1` es ilimitado. |
| `member` | `organization_id`, `user_id`, `role` (`owner`, `admin`, `member`) | |
| `invitation` | `email`, `role`, `status` (`pending`, `accepted`, `canceled`, `expired`), `expires_at` | Revocar = `canceled` [holo]. |
| `user_ui_state` | `user_id`, `state jsonb` | Modales vistos, último brand, paneles colapsados [holo]. |
| `impersonation_log` | `staff_user_id`, `target_user_id`, `started_at`, `ended_at`, `reason`, `session_id` | Auditoría obligatoria: el registro se crea antes de la sesión y el hook de sesión rechaza impersonaciones sin registro pendiente. Los ajustes de cuotas quedan en `activity_logs` (`staff.quotas_updated`, antes/después y motivo); los de créditos, en el ledger con `[staff] motivo`. |

## Marca

| Tabla | Columnas clave |
|---|---|
| `brands` | `team_id`, `created_by`, `name`, `description`, `website_url`, `content_language`, `timezone`, `logo_url`, `icon_color`, `status` (`active`, `archived`), `onboarding_step`, `research_status` (`idle`, `running`, `done`, `failed`), `research_completed_at`, `dna_score`, `zernio_profile_id`, `deleted_at` |
| `brand_dna` | `brand_id` (1:1), voz: `tone_of_voice`, `slogan`, `mission`, `values[]`, `use_emojis`, `copy_examples_good[]`, `copy_examples_bad[]`, `extra_guidelines`; negocio: `what_you_sell`, `features[]`, `pricing_model`, `subindustry`, `niches[]`, `keywords[]`, `keywords_to_avoid[]`; audiencia: `ideal_customer`, `target_audience`, `pain_points[]`, `motivators[]`; posicionamiento: `unique_selling_points[]`, `value_propositions[]`, `differentiator`, `competitive_positioning`, `competitive_insights`, `emerging_trends[]` |
| `brand_colors` | `brand_id`, `hex`, `usage`, `position` |
| `brand_fonts` | `brand_id`, `role` (`heading`, `body`), `google_font_name` o `custom_font_id` |
| `custom_fonts` | `team_id`, `name`, `file_key` |
| `brand_pillars` | `brand_id`, `pillar` (`ads`, `socials`, `emails`, `seo`) |
| `brand_products` | `brand_id`, `title`, `description`, `price`, `currency`, `url`, `images jsonb` (al menos 1, obligatorio [holo]) |
| `brand_memories` | `brand_id`, `scope` (`images`, `video`, `email`, `newsletter`, `social`, `ads`, `seo`, `general`), `content` [holo, tools de memoria] |
| `brand_competitors` | `brand_id`, `name`, `domain`, `description`, `is_user_added`, `facebook_page_id`, `facebook_page_url`, `instagram_username`, followers, `ads_scrape_status`, `ads_scrape_error`, `ads_scraped_at` |
| `competitor_ads` | `competitor_id`, `page_name`, `body`, `link_title`, `cta_text`, `image_urls[]`, `video_url`, `preview_image_url`, `preview_key` (copia en el bucket), `snapshot_url`, `started_at`, `duration_days`; único por `(competitor_id, external_id)` |
| `brand_audiences` | `brand_id`, `name`, `definition jsonb` |

**Brand DNA Score**: se calcula en `packages/shared` (peso por campo completo) y
se guarda en `brands.dna_score` al escribir. Nunca se calcula en la UI por su
cuenta. Una de sus señales es tener un producto de calidad perfecta
(`productQuality`: sin nombre o imagen es mala, con 1–4 imágenes buena y con 5
o más perfecta; máximo 20 imágenes por producto).

## Agente

| Tabla | Columnas clave |
|---|---|
| `threads` | `brand_id`, `team_id`, `created_by`, `title`, `status` (`idle`, `running`, `awaiting_input`, `stopped`, `error`), `origin` (`chat`, `onboarding:<pilar>`, `tool:<id>`, `scheduled_task`, `integration`), `last_item_at` |
| `thread_items` | `thread_id`, `seq` (orden monotónico), `type` (`user_message`, `assistant_message`, `task`, `widget`, `structured_input`, `tool_call`, `tool_result`), `payload jsonb`, `status` |
| `thread_attachments` | `thread_id`, `item_id`, `asset_id` o `upload_key`, `mime` |
| `agent_action_requests` | `thread_id`, `kind` (`publish`, `schedule`, `launch_ad`, `spend_credits`, `create_task`, `disconnect`), `payload` (`tool`, `args` canónicos, `summary`, `itemId`), `status` (`pending`, `approved`, `rejected`, `expired`, `executed`: la tool ya usó la aprobación) |

`thread_items` es append-only, salvo `status` y `payload` en ítems `task` y
`widget` (reemplazos [holo]: `thread.item.replaced`).

## Creativos y librería

| Tabla | Columnas clave |
|---|---|
| `creative_assets` | `brand_id`, `team_id`, `asset_type` (`image`, `carousel`, `video`, `email`, `blog`), `status` (`pending`, `processing`, `ready`, `failed`), `file_key`, `thumb_key`, `width`, `height`, `aspect_ratio`, `duration_ms`, `prompt`, `generation_method`, `generation_params jsonb`, `source_thread_id`, `job_id`, `is_favourite`, `is_library_visible`, `viewed_at`, `share_token` (único si no es null; enlace `/share/{token}`), `deleted_at` |
| `carousel_slides` | `asset_id`, `position`, `image_asset_id` |
| `email_assets` | `asset_id` (1:1), `subject`, `preheader`, `html_key`, `doc jsonb` (Tiptap) |
| `blog_assets` | `asset_id` (1:1), `title`, `meta_title`, `meta_description`, `slug`, `body_md`, `cover_asset_id`, `live_url` |
| `asset_variations` | `base_asset_id`, `variant_asset_id` |
| `uploads` | `team_id`, `brand_id`, `file_key`, `mime`, `size`, `status` (`pending`, `ready`, `rejected`) |

**Papelera**: borrar = `deleted_at = now()`. Un job diario purga los assets con
más de 30 días (borra objetos de R2 y filas). "Empty Trash" purga ya [holo].

## Social, SEO y tareas

| Tabla | Columnas clave |
|---|---|
| `integration_accounts` | `brand_id`, `provider` (`instagram`, `facebook`, `tiktok`, `linkedin`, `x`, `youtube`, `threads`, `pinterest`, `meta_ads`, `wordpress`, `shopify`, `webhook`, `custom`), `external_account_id`, `display_name`, `avatar_url`, `status` (`connected`, `expired`, `error`, `disconnected`), `settings jsonb`, `credentials_ref`, `token_expires_at` |
| `social_posts` | `brand_id`, `account_id`, `platform`, `post_type` (`feed`, `reel`, `story`, `carousel`), `caption`, `status` (`draft`, `needs_review`, `scheduled`, `publishing`, `published`, `failed`, `partial`), `scheduled_at`, `published_at`, `external_post_id`, `error` |
| `social_post_assets` | `post_id`, `asset_id`, `position` |
| `seo_articles` | `brand_id`, `blog_asset_id`, `topic`, `keyword`, `format` (`listicle`, `how_to`, `comparison`, `best_of`, `case_study`, `beginner`, `faq`, `alternatives`), `status` (`idea`, `writing`, `outline`, `draft`, `approved`, `scheduled`, `publishing`, `published`, `failed`), `scheduled_at`, `live_url`, `error` |
| `seo_plans` | `brand_id` (PK), `posts_per_week` (1–7), `playbook`, `topics` (temas ya propuestos, para no repetir), `auto_ideas`, `auto_write`, `auto_approve` (automatizaciones), `automations_by` (a su nombre se reservan los créditos de la redacción automática), `ideas_run_at` (última pasada semanal de ideas) |
| `seo_connections` | `brand_id`, `provider` (`wordpress`, `shopify`, `webhook`, `custom`), `config jsonb`, `secret_ref`, `can_auto_publish` |
| `scheduled_tasks` | `brand_id`, `created_by`, `name`, `prompt`, `cron_expression` (5 campos), `timezone`, `status` (`active`, `paused`), `revision`, `next_run_at`, `last_run_at`, `template_id` |
| `scheduled_task_runs` | `task_id`, `thread_id`, `status`, `started_at`, `finished_at`, `error` |

Límites [holo]: como máximo 20 tareas activas por marca, con frecuencia mínima de 1 hora.

## Ads

| Tabla | Columnas clave |
|---|---|
| `ad_accounts` | `brand_id`, `integration_account_id`, `external_id`, `currency`, `timezone`, `billing_verified`, `facebook_page_id`, `pixel_id` |
| `ad_campaigns` | `ad_account_id`, `external_id`, `name`, `objective`, `status`, `daily_budget_minor`, `created_by_chizpa` |
| `ad_drafts` | `brand_id`, `step`, `state jsonb` | Estado del wizard antes de lanzar. |
| `ad_insights_daily` | `ad_account_id`, `date`, `campaign_external_id`, `spend_minor`, `link_clicks`, `impressions`, `cpc_minor`, `cpm_minor` |

## Créditos y billing

Detalle de reglas en [08](08-creditos-billing.md).

| Tabla | Columnas clave |
|---|---|
| `plans` | `code` (`starter`, `scale`, `agency`), `tier`, `name`, `monthly_credits`, `daily_bonus_credits`, `max_brands`, `max_members`, `max_parallel_jobs`, `features jsonb`, `is_active` |
| `plan_prices` | `plan_id`, `cadence` (`month`, `quarter`, `semester`, `year`), `stripe_price_id`, `amount_minor`, `currency` |
| `subscriptions` | `team_id`, `plan_id`, `stripe_subscription_id`, `status`, `cadence`, `current_period_start`, `current_period_end`, `cancel_at`, `paused_at`, `extra_recurring_credits` |
| `credit_costs` | `operation` (único), `unit` (`each`, `second`), `cost numeric(10,2)`, `is_active` [holo: 30 operaciones] |
| `credit_grants` | `team_id`, `source` (`plan`, `daily_bonus`, `topup`, `referral`, `admin`, `trial`), `credits_granted`, `credits_remaining`, `available_from`, `expires_at`, `stripe_ref` |
| `credit_reservations` | `team_id`, `operation`, `amount`, `status` (`held`, `captured`, `released`), `job_id`, `thread_id`, `expires_at` |
| `credit_transactions` | `team_id`, `type` (`grant`, `reserve`, `capture`, `release`, `expire`, `adjust`), `amount`, `balance_after`, `grant_id`, `reservation_id`, `user_id`, `activity_id` |
| `credit_balances` | `team_id` (PK), `available`, `reserved` | Proyección que se actualiza en la misma transacción que el ledger. |
| `topup_products` | `credits`, `amount_minor`, `stripe_price_id`, `expires_after_days` (365) |
| `stripe_events` | `id` (evento), `type`, `object_id`, `processed_at` | Ya existe en el repo. |
| `invoices` | `team_id`, `stripe_invoice_id`, `number`, `amount_minor`, `status`, `pdf_url`, `issued_at` |
| `referrals` | `referrer_team_id`, `referred_team_id`, `status`, `rewarded_at` |

## Actividad y experimentos

| Tabla | Uso |
|---|---|
| `activity_logs` | Qué hizo quién (y el agente) en cada marca. Alimenta las estadísticas de Settings → Workspace (racha, assets creados, tiempo ahorrado). |
| `notifications` | `user_id`, `team_id`, `kind`, `payload` (`brandId`, `entityId`, `label` ≤ 80, `provider`), `seen_at`. Una fila por miembro del equipo; las crea `notifyBrands` (`packages/publishing`) al cambiar de estado un post, artículo, lanzamiento de campaña o integración. Es de mejor esfuerzo: si falla no reintenta el job que publicó. Los webhooks y vencimientos repetidos no duplican avisos. |
| `survey_responses` | `user_id`, `survey`, `score` (1–5), `comment`, `dismissed`; única por `(user_id, survey)`. |
| `feature_flags` | `key`, `enabled`, `rollout_percent`, `teams_allowlist`. Tabla propia (migración `0014_observabilidad`), no PostHog; junto con `error_events` y `product_events` forma la observabilidad propia descrita en el doc 17. |

## Invariantes

1. `credit_balances.available = Σ credits_remaining de grants vigentes − Σ reservas held`. Lo verifica un job diario que alerta si no cuadra.
2. Ningún `credit_transactions.balance_after` es negativo.
3. Un `social_posts` en `scheduled` tiene `scheduled_at > now()` al aprobarse y un job con `jobId = post:{id}`.
4. Todo acceso a datos de marca filtra por `team_id` del usuario autenticado (ver [11](11-seguridad.md)).
5. Borrar una marca es soft delete con purga diferida de 30 días.

## Índices relevantes

- `creative_assets (brand_id, deleted_at, asset_type, created_at desc)`.
- `social_posts (brand_id, scheduled_at)`, y parcial `WHERE status = 'scheduled'`.
- `thread_items (thread_id, seq)` único.
- `credit_grants (team_id, expires_at) WHERE credits_remaining > 0`.
- `scheduled_tasks (next_run_at) WHERE status = 'active'`.
