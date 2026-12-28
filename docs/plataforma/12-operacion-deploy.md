---
title: Operación y deploy
fecha: 2026-11-18
---

# 12. Operación y deploy

## Entornos

| Entorno | Rama | Vercel | VPS | Base |
|---|---|---|---|---|
| Local | cualquiera | `next dev` | procesos locales | Postgres local o rama de Neon |
| Preview | PR / `develop` | Preview deployments | worker de staging compartido | rama de Neon por PR |
| Producción | `main` | Production | VPS de producción | Neon `main` |

## Dominios

| Dominio | Destino |
|---|---|
| `chizpa.com` | Vercel, `apps/site` |
| `app.chizpa.com` | Vercel, `apps/app` |
| `agent.chizpa.com` | VPS, `apps/agent` (Nginx → :4100) |
| `worker.chizpa.com` | VPS, hoy solo `GET /healthz` del worker (Nginx → :4200); la API interna y Bull Board son objetivo pendiente |
| `media.chizpa.com` | VPS, proxy de imágenes (Nginx → :4300) o dominio público de R2 |

## Vercel

- Dos proyectos del mismo repo: `chizpa-site` (root `apps/site`) y `chizpa-app` (root `apps/app`). Turborepo con *remote cache* y "Ignored Build Step" según los paquetes afectados.
- Fluid compute activado; `maxDuration` bajo (15 s) en route handlers para detectar a tiempo lo que debería ir al VPS.
- Región de funciones = región de Neon.
- Variables por entorno en el dashboard.

## VPS

- **Sistema**: Ubuntu LTS con un usuario de servicio `chizpa` sin shell de login.
- **Software nativo**: Node 24 (fnm o NodeSource), Redis 7 (`appendonly yes`, `maxmemory-policy noeviction`, requerido por BullMQ), ffmpeg, Chromium para Playwright, Nginx y Certbot. ffmpeg debe traer `libx264` (el worker genera y analiza video); `FFMPEG_PATH` y `FFPROBE_PATH` permiten rutas no estándar.
- **Procesos** con PM2 (`ecosystem.config.cjs`, pasos en `deploy/README.md`). Topología objetivo:
  - `agent`: modo cluster, 2 instancias.
  - `worker-gen`: colas de generación.
  - `worker-io`: publish, ads, scrape y research.
  - `worker-sys`: scheduler, maintenance y media.
  - `worker-api`: API interna y Bull Board.

  **Implementado hoy**: dos procesos, `agent` (una instancia en fork; el cluster no está verificado porque el estado de turnos y el scheduler son por proceso) y `worker` (un proceso con todas las colas y solo `GET /healthz` en `WORKER_HEALTH_PORT`). La separación en `worker-gen/io/sys` y `worker-api` con Bull Board está pendiente.
- **Nginx** (`deploy/nginx/`): TLS con Certbot (webroot) y `proxy_buffering off` + `proxy_read_timeout 600s` en `agent.chizpa.com`; límite de body por ruta (1 MB en el agente, 64 KB en el worker). `media.chizpa.com` no está implementado: los assets salen de R2.
- **Firewall**: ufw con 22 (solo llave), 80 y 443. Redis solo en `127.0.0.1`.
- **Contenedores**: no se usan por ahora (decisión del equipo). Los procesos no guardan estado y toman toda la configuración de variables de entorno, así que se pueden empaquetar más adelante sin cambiar el código.

## CI/CD (GitHub Actions)

Implementado hoy: `.github/workflows/ci.yml` corre `npm ci` y `npm run check` en cada PR y en push a `develop` y `main`, sin secretos. Lo demás (e2e contra preview, migraciones por rama de Neon y deploys por SSH) es el objetivo y está pendiente.

1. **PR**: `npm ci`, `npm run check` (typecheck, lint, unit, build), e2e de Playwright contra el preview de Vercel con el proveedor de IA `fake`, y migraciones contra la rama de Neon del PR.
2. **Merge a `develop`**: deploy del VPS de staging por SSH (`git pull`, `npm ci`, `turbo build --filter=agent --filter=worker`, `pm2 reload`).
3. **Merge a `main`**: migraciones en Neon (`drizzle-kit migrate`, solo cambios compatibles hacia atrás), luego deploy del VPS de producción y por último el promote de Vercel.

**Migraciones**: siempre *expand → migrate → contract* en deploys separados, para que Vercel y el VPS puedan correr versiones distintas durante unos minutos.

## Observabilidad

- **Observabilidad propia** (sin Sentry ni PostHog, sin servicios de terceros): errores agrupados por huella en `error_events`, eventos de producto en `product_events` y feature flags en `feature_flags`, todo en el mismo Postgres. Cada error lleva `release` = SHA del commit. Se consulta desde `/staff` (pestañas Errores y Producto) y avisa por un webhook opcional. Detalle, variables y retención en [17-observabilidad.md](17-observabilidad.md).
- **Logs**: pino en JSON, rotados con `pm2-logrotate`. En Vercel, sus logs nativos.
- **Health**: `/healthz` en agent y worker (Redis, base, ffmpeg) con un monitor externo cada minuto.
- **Alertas**: tasa de fallo de colas, espera p95 de `generate.*`, cola de `publish` atrasada más de 5 min, reconciliación de créditos descuadrada y webhooks de Stripe con error.

## Backups y recuperación

- **Neon**: PITR de 7 días (plan pago) y un dump diario a R2 (bucket separado, 30 días).
- **Redis**: AOF + snapshot diario. No es fuente de verdad: si se pierde, el job de reconciliación vuelve a encolar posts y artículos programados.
- **R2**: versionado activado en el bucket de assets.
- **Runbook** en `docs/plataforma/runbooks/` (fase 8): caída del VPS, proveedor de IA caído, Stripe con webhooks atrasados, restaurar la base.

## Costos a vigilar

| Ítem | Control |
|---|---|
| Invocaciones y duración en Vercel | `maxDuration` bajo; streaming y procesos largos en el VPS |
| Egress | Media siempre desde R2, sin pasar por Vercel |
| Proveedores de IA | Costos por operación en `credit_costs` alineados con el costo real; tablero de margen por operación |
| Neon | Autosuspend en ramas de preview |
