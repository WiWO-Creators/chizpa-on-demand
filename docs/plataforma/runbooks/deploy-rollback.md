---
title: Runbook - Deploy y rollback
fecha: 2026-11-23
---

# Deploy y rollback

Base: `docs/plataforma/12-operacion-deploy.md`. Lo que sigue distingue lo que el repo ya implementa de lo que solo está planeado.

## Qué hay de verdad en el repo

- Tres procesos Node con entrada `src/main.ts`: `apps/agent` (Fastify, puerto `PORT`), `apps/worker` (BullMQ; solo sirve `GET /healthz` en `WORKER_HEALTH_PORT`) y `apps/app` (Next.js en Vercel). `npm start` en agent y worker ejecuta `tsx src/main.ts`.
- Agent y worker se apagan ordenadamente con `SIGTERM`/`SIGINT`: el agente detiene los turnos en curso y el worker espera a los jobs activos.
- Health checks: `GET /healthz` en agente (`:4100`) y worker (`:4200`) comprueban base, Redis y ffmpeg (200 o 503, sin detalles de error); `GET /health` del agente se conserva (`{ ok, streams, runs }`). No hay Bull Board ni `worker-api` (el doc 12 los describe como objetivo).
- El VPS corre bajo PM2 con `ecosystem.config.cjs` y Nginx de `deploy/` (pasos en `deploy/README.md`). CI (`.github/workflows/ci.yml`) ejecuta `npm run check` en PR y en push a `develop` y `main`; el deploy del VPS sigue siendo manual (no hay workflow de deploy).
- Las migraciones están en `packages/db/migrations` (Drizzle). Se aplican con `npm run db:migrate`.

## Antes de desplegar

1. `npm run check` en verde (typecheck, lint, test, build).
2. Si hay migración nueva: debe ser compatible hacia atrás (expand, luego migrate, luego contract en deploys separados), porque Vercel y el VPS conviven con versiones distintas unos minutos.
3. Backup fresco si la migración toca datos: ver `restaurar-backup.md` (`scripts/backup/backup.ts`).
4. Anota el SHA actual de producción (`git rev-parse HEAD` en el VPS): es el destino del rollback.

## Orden de deploy

1. **Migración** contra la base de producción (`DATABASE_URL` directa, no la pooled): `npm run db:migrate`.
2. **Worker**: `git pull`, `npm ci`, reiniciar el proceso (SIGTERM, espera a los jobs activos, arranca el nuevo). Los jobs encolados no se pierden: viven en Redis.
3. **Agente**: igual. Con dos instancias, reiniciar de a una; los turnos de la instancia que cae terminan con `SIGTERM` (se detienen) y el cliente puede reconectar con `/resume`.
4. **App** (Vercel): promote del deployment.

El orden worker, agente, app evita que la app envíe jobs o llamadas que el servicio nuevo aún no entiende.

## Verificación posterior (5 minutos)

- `curl -fsS https://agent.chizpa.com/healthz` devuelve 200 con `status: ok`; en el VPS, `curl -fsS http://127.0.0.1:4200/healthz` para el worker.
- El worker arrancó: en sus logs (pino JSON) aparece `worker listo` con `ai: "real"` (si dice `fake` en producción, falta `AI_PROVIDER` o está mal puesto: corregir antes de seguir). A los 5 minutos aparece `mantenimiento` con la tarea `release-stale`.
- Un turno de chat de prueba responde y un `generate.image` termina en `ready`.
- Sin aumento de `failed` en las colas (ver `colas-atascadas-redis-lleno.md`).

## Rollback

1. **Código del VPS**: `git checkout <SHA anterior>`, `npm ci`, reiniciar worker y agente. Los jobs en cola se procesan con el código viejo; si el formato del job cambió, vacía o corrige esos jobs antes.
2. **Vercel**: promover el deployment anterior (rollback instantáneo del dashboard).
3. **Migración**: no hay `down`. Una migración expand es inocua con el código viejo, así que no se revierte. Si dañó datos, restaurar con PITR de Neon o con el dump (`restaurar-backup.md`).
4. Si el fallo fue de configuración, restaurar la variable de entorno anterior y reiniciar; no hace falta tocar el código.

## Qué no tocar durante un rollback

- No purgar Redis: contiene colas con trabajo pagado (créditos reservados). Si se pierde, las reservas se liberan solas por el job `release-stale` (TTL de 30 minutos) y el usuario recupera sus créditos, pero pierde la generación.
