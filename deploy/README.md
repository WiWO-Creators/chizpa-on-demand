# Deploy del VPS

Procesos nativos (sin contenedores) bajo PM2 y Nginx con TLS de Certbot. Solo
`apps/agent` y `apps/worker` corren aquí; `apps/app` y `apps/site` están en
Vercel. Contexto en `docs/plataforma/12-operacion-deploy.md`; despliegue y vuelta
atrás en `docs/plataforma/runbooks/deploy-rollback.md`.

| Archivo | Para qué |
|---|---|
| `../ecosystem.config.cjs` | PM2: `agent` (127.0.0.1:4100) y `worker` (health en 127.0.0.1:4200). |
| `nginx/00-common.conf` | `map` de upgrade y puerto 80 (Certbot + redirección a HTTPS). |
| `nginx/agent.chizpa.com.conf` | TLS, SSE sin buffer, `proxy_read_timeout 600s`, body de 1 MB. |
| `nginx/worker.chizpa.com.conf` | TLS y solo `GET /healthz` (no existe API interna ni Bull Board aún). |

## Primera instalación

1. Paquetes: Node 24, Redis 7, ffmpeg con `libx264`, Nginx, Certbot y `npm i -g pm2`. Redis con `appendonly yes`, `maxmemory-policy noeviction` y `bind 127.0.0.1`. Firewall `ufw`: 22 (solo llave), 80 y 443.
2. Usuario de servicio sin shell de login: `sudo useradd --system --create-home --shell /usr/sbin/nologin chizpa`; clona el repo en su home y ejecuta `npm ci` como ese usuario.
3. Entorno fuera del repo: `/etc/chizpa/agent.env` y `/etc/chizpa/worker.env` (modo 600, dueño `chizpa`), a partir de `apps/agent/.env.example` y `apps/worker/.env.example`. `AI_PROVIDER=fake` no debe estar en producción. Otra carpeta: `CHIZPA_ENV_DIR`.
4. Nginx (1.25.1 o superior, por `http2 on`): crea el webroot (`sudo mkdir -p /var/www/certbot`) y copia solo `00-common.conf` a `/etc/nginx/conf.d/`; no necesita certificados. `sudo nginx -t && sudo systemctl reload nginx`.
5. Certificados: `sudo certbot certonly --webroot -w /var/www/certbot -d agent.chizpa.com -d worker.chizpa.com --deploy-hook "systemctl reload nginx"`. Si prefieres un certificado por dominio, ajusta las rutas `ssl_certificate*` de cada conf.
6. Con los certificados listos, copia los otros dos `.conf`, `sudo nginx -t` y `sudo systemctl reload nginx`.
7. Procesos: `GIT_SHA=$(git rev-parse HEAD) pm2 startOrReload ecosystem.config.cjs --update-env`, `pm2 save` y `pm2 startup systemd -u chizpa --hp /home/chizpa`. Rotación de logs: `pm2 install pm2-logrotate`.

## Verificación

- `curl -fsS https://agent.chizpa.com/healthz` y `curl -fsS https://worker.chizpa.com/healthz` devuelven `{"status":"ok",...}`; con Redis o la base caídos responden 503.
- SSE sin buffer: un mensaje al agente debe mostrar los eventos de a uno, no al final del turno.

## Deploy rutinario

`git pull && npm ci`, migraciones si las hay (`npm run db:migrate`), y luego `GIT_SHA=$(git rev-parse HEAD) pm2 reload ecosystem.config.cjs --update-env`. Orden worker, agente, app en `runbooks/deploy-rollback.md`.
