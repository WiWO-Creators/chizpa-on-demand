---
title: Runbook - Restaurar la base con PITR de Neon
fecha: 2026-11-30
---

# Restaurar la base con PITR de Neon

Neon guarda el historial de cambios de cada rama durante la ventana de retención del plan (7 días según `restaurar-backup.md`). Permite volver a un instante sin pasar por un dump. Es la primera opción para deshacer un cambio reciente: una migración mala, un `DELETE` sin `WHERE`, un bug que corrompió filas. Para corrupción más vieja que la ventana, pérdida de la cuenta o cambio de proveedor, usa el dump (`restaurar-backup.md`).

PITR cubre solo Postgres. Los archivos viven en R2 y no se revierten con esto; Redis no es fuente de verdad.

## Antes de tocar nada

1. Detén la causa: pausa el worker si sigue escribiendo mal (`pm2 stop worker`) y revierte el deploy culpable (`deploy-rollback.md`).
2. Fija el instante objetivo en UTC: el último momento bueno conocido (hora del deploy, de la migración o del último dato sano en `/staff` o logs). Mejor un poco antes que después: lo escrito tras ese instante se pierde.
3. Anota qué se perderá: lo escrito entre ese instante y ahora (pagos, créditos, posts, mensajes). Los pagos se pueden recuperar reenviando eventos de Stripe (`stripe-webhooks-atrasados.md`).
4. Revisa que el historial de migraciones de drizzle en el instante elegido coincide con el código desplegado; si el código quedó más nuevo que el esquema restaurado, hay que revertir el deploy o volver a aplicar migraciones.

## Opción A (recomendada): rama nueva desde el pasado

No destruye nada y permite verificar antes de decidir.

1. En la consola de Neon: proyecto → Branches → **Create branch** → "Past data" → fecha y hora (UTC) → crear a partir de la rama de producción.
2. Copia la cadena de conexión de la rama nueva (directa para migraciones y backups; pooled para la app).
3. Verifica contra la rama nueva, solo lectura:
   - los datos dañados están sanos;
   - `reconcile` de `@chizpa/credits`: `ledgerSum` igual al saldo disponible por equipo;
   - conteos de las tablas clave frente al último `manifest.json` de backup.
4. Si la rama es correcta, cutover:
   - app en mantenimiento, agente y worker detenidos;
   - cambia `DATABASE_URL` en los tres servicios (Vercel para app y site si aplica; `/etc/chizpa/agent.env` y `/etc/chizpa/worker.env` en el VPS) a la rama nueva;
   - Redis: vacía las colas viejas (`generate.*`, `publishing.tick`, `ads`), porque sus `assetId` y `reservationId` pueden no existir en el estado restaurado; las reservas `held` se liberan solas;
   - arranca worker, luego agente, luego quita el mantenimiento: `GIT_SHA=$(git rev-parse HEAD) pm2 startOrReload ecosystem.config.cjs --update-env`.
5. Conserva la rama vieja (la dañada) hasta cerrar el incidente: sirve para extraer lo escrito después del instante restaurado.

## Opción B: restaurar la rama de producción en sitio

Más rápida (la cadena de conexión no cambia) pero reescribe la rama. Solo si A no es viable.

1. Neon → Branches → la rama de producción → **Restore** → "Restore from history" → instante en UTC.
2. Neon guarda el estado previo en una rama de respaldo (`<rama>_old_<fecha>`); no la borres hasta cerrar el incidente.
3. Las conexiones abiertas se cortan; reinicia agente y worker para que reconecten.
4. Verifica como en el punto 3 de la opción A y sigue con "Después".

## Recuperar lo escrito después del instante

La rama dañada (A) o la de respaldo (B) conserva los datos posteriores. Para rescatarlos, compara y extrae filas puntuales con `psql` entre ambas ramas, y reaplícalas con cuidado:

- Créditos: nunca copies saldos; reaplica movimientos del libro con su `ref` para conservar la idempotencia.
- Pagos: reenvía los eventos de Stripe del periodo perdido en vez de copiar filas.
- Posts y mensajes: copia solo lo que el usuario no pueda rehacer.

## Después

1. `GET /healthz` del agente y del worker en 200; un turno de chat y una publicación de prueba.
2. `reconcile` de `@chizpa/credits` sin diferencias.
3. Revisa publicaciones programadas: el worker retoma lo vencido; confirma que no se repiten posts ya publicados (el estado `published` pudo revertirse con la base).
4. Avisa a los equipos afectados de qué ventana de datos se perdió.
5. Anota causa, instante elegido, rama usada y qué se rescató. Si el origen fue una migración, súmale una prueba o una revisión previa (ver `deploy-rollback.md`).

## Límites

- Fuera de la ventana de retención de Neon no hay PITR: usa el dump.
- Cada restauración o rama nueva cambia el endpoint: actualiza `DATABASE_URL` y reinicia; no dejes procesos con la cadena vieja.
- Ensaya este procedimiento en preview al menos una vez antes del lanzamiento (`18-qa-prelanzamiento.md`).
