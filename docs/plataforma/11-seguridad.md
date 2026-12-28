---
title: Seguridad
fecha: 2026-11-18
---

# 11. Seguridad

## Autenticación

- Better Auth con sesiones en base de datos y cookie `httpOnly`, `Secure`, `SameSite=Lax`.
- Métodos: Google OAuth, magic link y email + contraseña (argon2id). 2FA TOTP opcional para owners.
- Email + contraseña exige email verificado (`REQUIRE_EMAIL_VERIFICATION`, activo por defecto; solo las pruebas e2e lo apagan): el registro envía un enlace de confirmación y no abre sesión hasta usarlo.
- **Token del agente**: JWT HS256 de 5 min con `sub`, `teamId`, `brandId`, `aud = chizpa-agent` y `imp` cuando la sesión es una impersonación (el agente rechaza con 403 las acciones destructivas, de aprobación y de lanzamiento de Ads). Se renueva antes de vencer. `apps/agent` además verifica en la base que la membresía siga vigente al iniciar cada turno.
- **Impersonación** de staff: sesión nueva de 30 min marcada `impersonatedBy`, aviso permanente en la UI [holo] y registro en `impersonation_log` con motivo obligatorio, creado antes de la sesión (el hook de sesión rechaza cualquier impersonación sin registro, incluso por la API de Better Auth). No se puede impersonar a otro staff. Durante la impersonación quedan bloqueados (403) los cobros, todo `DELETE` y los cambios de cuenta de Better Auth (borrar usuario, contraseña, email, equipo o miembros); la política vive en `lib/impersonation-policy.ts`.

## Autorización

- **Alcance por equipo** en un solo lugar: `requireBrandAccess(userId, brandId, permiso)` y `requireTeamRole(userId, teamId, rol)` en `packages/shared/auth`. Todo route handler y toda tool del agente pasan por ahí. Ninguna consulta de marca se arma sin `team_id`.
- Holo depende de RLS de Supabase. Aquí la base no se expone al cliente, así que la autorización vive en el servidor, con tests de acceso cruzado entre equipos para cada recurso.
- **Enlaces públicos** (`/share/{token}`): la única lectura sin sesión de contenido de marca. Token aleatorio de 144 bits (no derivable del id), revocable, y la vista expone solo marca, título, contenido y URL firmada, sin prompt ni ids internos. No se muestra si el asset está en la papelera o la marca fue borrada.
- **Permisos por rol**: billing y borrado de equipo, solo `owner`; miembros e invitaciones, `owner` y `admin`; contenido, todos.
- **Tools del agente**: además del rol, las acciones irreversibles (publicar, lanzar ads, gastar sobre el umbral) requieren `agent_action_requests` aprobado por un humano. El prompt orienta; la tool hace cumplir.

## Entradas

- Toda entrada pasa por zod en el borde (route handler, endpoint del agente, payload de job).
- **URLs de usuario** (research, import de producto, proxy de imágenes, webhook SEO, WordPress self-hosted): validación contra SSRF. Solo `https`, resolución DNS previa con bloqueo de rangos privados, link-local y metadata (`169.254.169.254`), sin seguir redirects a IPs privadas, y timeout y tamaño máximo.
- **Uploads**: tipo verificado por magic bytes en el worker, tamaño máximo por tipo (logo 5 MB [holo], imagen 20 MB, video 500 MB) y claves de R2 generadas por el servidor, nunca por el cliente.
- **HTML de emails y blogs**: sanitizado (DOMPurify en servidor) antes de guardar y de previsualizar. La vista previa va en un iframe con `sandbox`.
- **Prompt injection**: el contenido scrapeado (webs, anuncios de competidores) entra al modelo marcado como datos no confiables, y las tools con efectos externos nunca se ejecutan sin aprobación.

## Secretos

- Variables de entorno en Vercel (por entorno) y en el VPS (`/etc/chizpa/*.env`, permisos 600, dueño el usuario de servicio). Nada en el repo; `.env.example` documenta las claves vacías.
- Tokens de integraciones cifrados con AES-256-GCM (`CREDENTIALS_ENCRYPTION_KEY` = versión 1) y rotables por versión de clave: cada secreto lleva el prefijo `v<n>:`, se cifra con la versión más alta (`CREDENTIALS_ENCRYPTION_KEY_V<n>`, o la de `CREDENTIALS_ENCRYPTION_KEY_CURRENT`) y las anteriores siguen descifrando. `reencryptSecret` migra un secreto a la versión actual.
- Claves de Stripe restringidas (`rk_`) con permisos mínimos donde se pueda (el repo ya lo contempla).

## Webhooks

- **Stripe**: firma verificada con `STRIPE_WEBHOOK_SECRET` sobre el body crudo; idempotencia en `stripe_events`.
- **Zernio**: firma HMAC (`X-Zernio-Signature`) sobre el body crudo; el `timestamp` del cuerpo debe caer dentro de `ZERNIO_WEBHOOK_TOLERANCE_SECONDS` (24 h por defecto, porque Zernio conserva el timestamp original en sus reintentos) y el `id` del evento se registra en `webhook_events`: un evento repetido se confirma sin repetir efectos.
- **Meta**: firma HMAC del proveedor; los eventos sin firma válida se descartan con 401.
- **Salientes (SEO webhook)**: firma HMAC-SHA256 por conexión con timestamp, y reintentos con backoff.
- **Vercel ↔ VPS**: HMAC con timestamp y ventana de 5 min; se rechazan los nonces repetidos (Redis).

## Cabeceras HTTP

`apps/app` y `apps/site` envían las mismas cabeceras de seguridad, construidas en `packages/shared/src/security-headers.ts` (con test) y aplicadas desde `next.config.ts` a todas las rutas:

- `Content-Security-Policy` en **modo compatible**: `default-src 'self'`; `script-src` y `style-src` con `'unsafe-inline'` porque Next inyecta scripts y estilos en línea y aún no hay nonces; `'unsafe-eval'` solo en desarrollo; `js.stripe.com` para Stripe; `img-src` y `media-src` con `https:` (y `data:`/`blob:` para imágenes); `connect-src` con Stripe y los orígenes del agente y del almacenamiento (`AGENT_URL`, `S3_ENDPOINT`, `S3_PUBLIC_URL`); `object-src 'none'`, `base-uri 'self'` y `upgrade-insecure-requests` en producción.
- `frame-ancestors`: `'none'` en la app y `'self'` en el sitio; se acompaña de `X-Frame-Options` (`DENY` y `SAMEORIGIN`). El sitio permite incrustar `youtube-nocookie.com`.
- `Strict-Transport-Security` de 2 años con `includeSubDomains`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` y `Permissions-Policy` con cámara, micrófono, geolocalización, pagos del navegador y USB desactivados.
- `CSP_REPORT_ONLY=true` envía la política como `Content-Security-Policy-Report-Only`: sirve para probar un endurecimiento en preview sin romper la página.

Pendiente: pasar a CSP con nonces (quitar `'unsafe-inline'` de `script-src`) cuando se revise la página de Stripe y los scripts en línea de Next; hoy el modo compatible evita romper el flujo de pagos.

## Abuso y costos

- Rate limits por usuario y por equipo en el agente (mensajes/min), en generación (vía cuota de paralelo) y en endpoints públicos (signup, magic link).
- Límite de gasto de créditos por turno del agente y por día para cuentas nuevas (anti-fraude de trial).
- Verificación de email antes de recibir el grant de trial; un trial por tarjeta o dominio sospechoso (Stripe Radar).

## Datos y privacidad

- Borrado de cuenta y equipo: soft delete inmediato y purga a los 30 días (base + R2), con export previo a pedido.
- Sin Sentry ni PostHog: la telemetría es propia (`@chizpa/observability`, doc 17), guardada en nuestro Postgres. Redacta secretos, tokens y cabeceras de autenticación antes de guardar y no graba sesiones ni inputs del navegador.
- Logs con pino sin PII: IDs, sí; emails y tokens, nunca.

## Revisiones

- `security-review` obligatorio al tocar auth, billing, integraciones o tools del agente con efectos externos.
- Tests de autorización cruzada en CI para cada recurso nuevo.
