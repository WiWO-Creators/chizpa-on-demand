---
title: Runbook - Rotación de secretos
fecha: 2026-11-23
---

# Rotación de secretos

## Inventario (según los `.env.example`)

| Secreto | Quién lo usa | Efecto de rotarlo |
|---|---|---|
| `CREDENTIALS_ENCRYPTION_KEY` (v1) y `CREDENTIALS_ENCRYPTION_KEY_V<n>` | app y worker | Descifrar tokens de integraciones. **Rotación por versión** (ver abajo). |
| `AGENT_JWT_SECRET` | app (firma) y agente (verifica) | Los tokens vivos (30 min) dejan de valer; la app emite nuevos al siguiente uso. |
| `BETTER_AUTH_SECRET` | app | Invalida las sesiones. Todos deben iniciar sesión de nuevo. |
| `DATABASE_URL` | los tres | Rotar la contraseña del rol en Neon y actualizar a la vez. |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | app, agente, worker, scripts de backup | Crear llave nueva en R2, desplegar, revocar la vieja. |
| `XAI_API_KEY`, `OPENAI_API_KEY`, `FAL_KEY` | agente y worker | Crear en el proveedor, desplegar, revocar. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | app | Stripe permite rotar con ventana de convivencia (llave "roll"). |
| `ZERNIO_API_KEY`, `ZERNIO_WEBHOOK_SECRET` | agente, app | Rotar en Zernio y actualizar. |
| `RESEND_API_KEY`, `GOOGLE_CLIENT_SECRET`, `META_AD_LIBRARY_TOKEN`, `WPCOM/SHOPIFY_CLIENT_SECRET` | app, agente, worker | Rotar en el proveedor y actualizar. |

Nunca pegar secretos en tickets, commits o chat. Variables por entorno: Vercel (app) y el archivo de entorno del servicio en el VPS (agente y worker; reiniciar para que apliquen).

## Rotación genérica (sin ventana de convivencia)

1. Crear el secreto nuevo en el proveedor (sin revocar el viejo, si el proveedor lo permite).
2. Actualizar la variable en todos los servicios que la usan, en el mismo cambio.
3. Reiniciar los procesos del VPS y re-desplegar Vercel.
4. Verificar con una operación real (login, un turno de chat, una imagen, el webhook).
5. Revocar el secreto viejo.

`AGENT_JWT_SECRET` debe cambiar en app y agente en la misma ventana: entre medias, el agente responde 401 a los tokens firmados con el otro valor. Hacerlo en un horario de poco tráfico y recargar la página; el cliente pide un token nuevo.

## Clave de cifrado de integraciones (por versión)

El texto cifrado es `v<n>:iv:tag:datos` (AES-256-GCM). Está en `integration_accounts.credentials_enc` y `seo_connections.secret_enc`. Una variable `CREDENTIALS_ENCRYPTION_KEY` suelta es la v1; `CREDENTIALS_ENCRYPTION_KEY_V<n>` agrega versiones; se cifra con `CREDENTIALS_ENCRYPTION_KEY_CURRENT` o, si falta, con la versión más alta. Descifrar usa la versión del prefijo, así que las versiones viejas deben seguir configuradas mientras queden datos con su prefijo.

> El doc 12 menciona `INTEGRATIONS_ENC_KEY`: esa variable **no existe** en el código. Los nombres reales son los de arriba.

Procedimiento (orden obligatorio, porque app y worker deben poder descifrar lo que el otro escribe):

1. Generar la clave: `openssl rand -base64 32` (debe decodificar a 32 bytes; si no, el servicio lanza error).
2. En **worker y app**, agregar `CREDENTIALS_ENCRYPTION_KEY_V2=<nueva>` y **fijar** `CREDENTIALS_ENCRYPTION_KEY_CURRENT=1` (conserva v1 como clave de cifrado). Desplegar worker y luego app. A partir de aquí, todos pueden descifrar v1 y v2, y todo sigue cifrándose con v1.
3. Cambiar `CREDENTIALS_ENCRYPTION_KEY_CURRENT=2` (o quitar la variable). Desplegar worker y luego app. Los secretos nuevos y las reconexiones se cifran con v2.
4. Migrar lo existente con `scripts/rotate-credentials/reencrypt.ts` (usa `rotateSecret` de `packages/integrations/src/crypto.ts`). Con un backup reciente (`scripts/backup/backup.ts`) y las claves de **todas** las versiones presentes en el entorno:
   - Ensayo, sin escribir: `DATABASE_URL=<conexión directa> npx tsx scripts/rotate-credentials/reencrypt.ts`
   - Aplicar: el mismo comando con `--apply` (opcional `--batch 100`).
   - Es idempotente (omite lo que ya usa la versión actual) y cada `UPDATE` exige que el valor siga igual a lo leído, así que no pisa escrituras concurrentes. Nunca imprime secretos; las filas que no se pueden descifrar se listan por id y el script sale con código 1.
   - Pendiente: probarlo contra una base real antes de la primera rotación en producción (no se pudo en local por falta de Postgres nativo).
5. Verificar que no queda nada con el prefijo viejo:
   - `select count(*) from integration_accounts where credentials_enc like 'v1:%';`
   - `select count(*) from seo_connections where secret_enc like 'v1:%';`
6. Solo con ambos conteos en cero y tras guardar copia de la v1 en un gestor de secretos por unos días: quitar `CREDENTIALS_ENCRYPTION_KEY` de los servicios. Quitarla antes deja esas conexiones sin poder descifrar (el sistema lanza `Falta la clave de cifrado v1`).

Si se sospecha que la clave se filtró (no solo rotación de rutina): hacer los pasos 1 a 4 de inmediato y además pedir a los usuarios que reconecten las integraciones sensibles, o revocar los tokens en el proveedor (Zernio, Meta, WordPress), porque quien tenga la clave y un dump de la base puede descifrar lo que no se haya re-cifrado y revocado.

## Después de cualquier rotación

- Registrar fecha, secreto y quién (sin el valor).
- Revisar errores 401/403 en logs durante 30 minutos.
