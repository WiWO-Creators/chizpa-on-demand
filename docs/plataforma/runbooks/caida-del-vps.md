---
title: Runbook - Caída del VPS
fecha: 2026-11-30
---

# Caída del VPS

El VPS corre `agent`, `worker`, Redis, ffmpeg y Nginx (ver `deploy/README.md` y doc 12). La base (Neon), los archivos (R2), la app y el sitio (Vercel) siguen vivos aunque el VPS caiga.

## Qué deja de funcionar y qué no

| Funciona | No funciona |
|---|---|
| Login, marcas, biblioteca, calendario, ajustes, billing y webhook de Stripe (todo en Vercel y Neon) | Chat con el agente (`agent.chizpa.com`) |
| Descargas desde R2 | Generación de imagen, video y texto; exports ZIP; research |
| | Publicación programada y sincronización de Ads (corre el worker) |

Los posts programados no se pierden: viven en Postgres y `publishing` los retoma en cuanto el worker vuelve (barrido cada minuto). Los vencidos durante la caída salen al volver, con retraso.

## Detectar

- El monitor externo de `/healthz` (agente y worker) falla o responde 503; ver `agente-caido-lento.md` para distinguir un proceso caído de una dependencia caída.
- `curl -fsS https://agent.chizpa.com/healthz`: sin respuesta = VPS, Nginx o DNS; 503 con `checks` en `fail` = proceso vivo con una dependencia caída (`db`, `redis` o `ffmpeg`).
- Los usuarios ven el chat sin respuesta; los errores del navegador llegan a `/staff → Errores`.

## Diagnóstico (entra por SSH o la consola del proveedor)

1. ¿La máquina responde? Si no, reinicio desde el panel del proveedor.
2. `pm2 status`: ¿`agent` y `worker` en `online`? `pm2 logs --lines 100`.
3. `systemctl status nginx redis-server`: Nginx o Redis caídos explican un 502 o un 503.
4. Disco y memoria: `df -h`, `free -m`. Un disco lleno tumba Redis (AOF) y los logs; la memoria se agota con muchos streams abiertos (~5,5 MB por turno).
5. Certificado vencido: `sudo certbot certificates`; renovar con `sudo certbot renew` y `sudo systemctl reload nginx`.

## Acciones

- **Procesos caídos con la máquina sana**: `pm2 resurrect` o `GIT_SHA=$(git rev-parse HEAD) pm2 startOrReload ecosystem.config.cjs --update-env`. Si arranca en bucle, revisa `pm2 logs`: la causa habitual es una variable faltante en `/etc/chizpa/*.env` (el proceso valida el entorno al iniciar).
- **Máquina reiniciada y PM2 no levantó**: falta `pm2 startup` y `pm2 save`; ejecútalos tras recuperar.
- **Redis**: arranca con su AOF. Si el archivo está corrupto, `redis-check-aof --fix`; si se perdió, no es fuente de verdad (doc 02): las colas se vacían, las reservas de créditos `held` se liberan solas a los 30 minutos (`release-stale`) y los usuarios pueden regenerar. Revisar `colas-atascadas-redis-lleno.md`.
- **VPS perdido o irrecuperable**: levantar uno nuevo con `deploy/README.md` (paquetes, usuario `chizpa`, `npm ci`, `/etc/chizpa/*.env` desde el gestor de secretos, Nginx, Certbot y PM2), cambiar el registro DNS de `agent.chizpa.com` y `worker.chizpa.com` a la IP nueva y esperar el TTL. Redis arranca vacío: es lo esperado. Las claves `CREDENTIALS_ENCRYPTION_KEY*` deben ser las mismas que en la app o las integraciones guardadas no se descifran.
- **Mientras dure la caída**: avisa a los usuarios por el canal de soporte. No cambies planes ni cobres a mano: los créditos del plan y los top-ups los entrega el webhook de Stripe en Vercel, que sigue funcionando.

## Después

1. `GET /healthz` de agente y worker en 200 y un turno de chat de prueba que genere una imagen.
2. Que el worker publique lo vencido: `/staff` o la tabla de posts sin `scheduled` atrasados (más de 5 minutos).
3. Reconciliar créditos en los equipos con generaciones en curso durante la caída: `reconcile` de `@chizpa/credits` (`ledgerSum` igual al saldo disponible, sin reservas `held` vencidas).
4. Anota causa y tiempo de recuperación; si fue un fallo de capacidad, actualiza los topes de `max_memory_restart` del `ecosystem.config.cjs`.
