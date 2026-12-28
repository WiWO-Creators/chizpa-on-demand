---
title: Runbook - Restaurar un backup
fecha: 2026-11-23
---

# Restaurar un backup

Herramientas: `scripts/backup/backup.ts` y `scripts/backup/restore.ts` (se ejecutan con `npx tsx` desde la raíz del repo). Cifras y límites medidos: `docs/plataforma/16-carga-y-backups.md`.

## Qué respalda cada pieza

| Pieza | Mecanismo | Dónde |
|---|---|---|
| Postgres | `pg_dump --format=custom` con snapshot exportado (el dump y los conteos ven el mismo instante) | `<out>/<AAAAMMDDTHHMMSSZ>/db.dump` + `manifest.json` (filas por tabla, SHA-256 del dump) |
| Bucket S3/R2 | Espejo incremental (solo objetos nuevos o cambiados; no borra) | `<out>/bucket-mirror/` + `bucket-index.json` por backup |
| Redis | No se respalda: no es fuente de verdad (colas efímeras; lo programado vive en la base y `publishing.tick` lo retoma) | AOF local del VPS |

Neon además tiene PITR de 7 días: es la primera opción para "deshacer" un cambio reciente. El dump es la opción para corrupción más vieja, pérdida de la cuenta o migración a otro proveedor.

## Hacer un backup

```
DATABASE_URL=<directa, no pooled> S3_ENDPOINT=... S3_BUCKET=... S3_ACCESS_KEY_ID=... S3_SECRET_ACCESS_KEY=... \
  npx tsx scripts/backup/backup.ts --out /var/backups/chizpa --checksums
```

- `DATABASE_URL` debe ser la conexión directa: `--snapshot` y las transacciones largas no funcionan por un pooler.
- `pg_dump` del host debe ser de versión igual o mayor que el servidor. Si el cliente no está instalado, usar `--pg-container <nombre>` (corre las herramientas con `podman exec`; solo local).
- `--checksums` agrega un md5 por tabla al manifiesto: más lento, detecta alteraciones de contenido y no solo de conteo.
- `--keep-days` (por defecto 30) borra los backups de más edad; el espejo del bucket no se poda.
- Programar diario (cron o systemd timer) y copiar `<out>` a un destino externo al VPS. Las credenciales viajan por variables de entorno; el script nunca las pone en argumentos.

## Restaurar

**Regla: siempre a una base NUEVA.** El script se niega si la base destino existe o si es la de origen. No existe un modo "sobrescribir producción".

1. Elegir el backup (directorio con `manifest.json`) y comprobar su SHA: `sha256sum db.dump` debe coincidir con `manifest.json`.
2. Restaurar a una base y un bucket nuevos:

```
npx tsx scripts/backup/restore.ts --backup /var/backups/chizpa/<stamp> \
  --database chizpa_restore --bucket chizpa-restore
```

   - `pg_restore --single-transaction`: si algo falla, no queda una base a medias.
   - Compara cada tabla con el manifiesto (filas y, si hay, md5) y el bucket con el índice (clave, tamaño y ETag). Código de salida 2 si hay diferencias; 1 si se negó o falló.
   - Se niega si el bucket destino es el de origen (se valida antes de crear la base).
   - `RESTORE_S3_*` permite apuntar el bucket nuevo a otra cuenta o endpoint.
3. Probar la restauración: levantar una instancia del agente/worker contra `chizpa_restore` y `chizpa-restore` (solo lectura de verificación; con `AI_PROVIDER=fake` para no gastar) y revisar un hilo y un asset.
4. **Cutover** (solo si producción está perdida):
   - Detener agente y worker, poner la app en mantenimiento.
   - Apuntar `DATABASE_URL` y `S3_BUCKET` de los tres servicios a lo restaurado (o renombrar la base/bucket según el proveedor).
   - Redis: vaciar las colas viejas (`generate.*`, `publishing.tick`, `ads`) porque sus `assetId` y `reservationId` pueden no existir o estar en otro estado en el backup. Las reservas `held` se liberan solas a los 30 minutos (`release-stale`).
   - Arrancar worker, luego agente, luego quitar mantenimiento.
5. Verificar los invariantes de créditos tras restaurar (`reconcile` de `@chizpa/credits`): `ledgerSum` debe igualar el saldo disponible por equipo.

## Qué esperar

- La restauración local de 62 tablas y 12 mil filas tardó ~1 s. En producción el tiempo lo domina el volumen de bucket (ver doc 16).
- Lo escrito entre el backup y el incidente se pierde en el dump; con PITR de Neon se puede recuperar hasta el segundo.
- El dump contiene datos personales y secretos cifrados (`credentials_enc`, `secret_enc`) pero no las claves que los descifran: guarda las claves `CREDENTIALS_ENCRYPTION_KEY*` en otro lugar. Sin ellas, las integraciones restauradas quedan inservibles y hay que reconectarlas.
- Los backups no están cifrados por el script: almacenarlos en un bucket privado con cifrado del lado del proveedor.

## Ensayo trimestral

Restaurar el último backup a una base y bucket de prueba, confirmar "restauración verificada" y borrar `chizpa_restore`/`chizpa-restore`. Un backup nunca restaurado no cuenta como backup.
