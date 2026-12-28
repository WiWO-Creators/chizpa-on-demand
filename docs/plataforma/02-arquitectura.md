---
title: Arquitectura
fecha: 2026-11-18
---

# 02. Arquitectura

## Principio de reparto

Vercel corre lo liviano y por request. El VPS corre todo lo que cumpla al menos
una de estas condiciones, porque en Vercel se factura por duración o por
transferencia:

1. Dura más de ~10 s.
2. Procesa bytes (video, imágenes grandes, ZIP).
3. Mantiene streaming por más de unos segundos (el agente).
4. Corre de forma programada o recurrente.

## Diagrama

```
                        ┌────────────────────────── VERCEL ──────────────────────────┐
 navegador ──────────▶  │ apps/site   chizpa.com (catálogo on-demand actual)          │
     │                  │ apps/app    app.chizpa.com: UI + route handlers /api/*       │
     │                  │             CRUD corto, auth, checkout, webhook Stripe       │
     │                  └──────┬───────────────────────────────┬─────────────────────┘
     │                         │ SQL (pooler)                   │ encola (HTTP firmado)
     │                         ▼                                ▼
     │                  ┌─────────────┐              ┌──────────────────── VPS ────────────────────┐
     │                  │ Neon        │◀── SQL ──────│ apps/agent   agent.chizpa.com (SSE)          │
     │                  │ PostgreSQL  │              │ apps/worker  BullMQ: generación, scheduler,  │
     │                  └─────────────┘              │              publicación, sync, créditos     │
     │                                               │ Redis        colas + pub/sub de progreso     │
     │   SSE directo (token corto)                   │ ffmpeg       video, thumbnails, ZIP          │
     └──────────────────────────────────────────────▶│ Nginx + Certbot, PM2                         │
     │                                               └───────┬──────────────────────────────────────┘
     │   subida/descarga directa (URL firmada)               │
     └──────────────────────────────▶ Cloudflare R2 ◀────────┘
                                                             │
                     proveedores: xAI, OpenAI, Gemini, fal ◀─┤
                     Zernio (social + ads), Meta Graph, WP, Shopify ◀─┘
                     Stripe ◀── Vercel (checkout, portal, webhook)
```

## Piezas

| Pieza | Dónde | Responsabilidad |
|---|---|---|
| `apps/site` | Vercel | El sitio actual de Chizpa.com. No se toca funcionalmente en este proyecto. |
| `apps/app` | Vercel | UI del producto (Next.js App Router) y API corta: marcas, assets, calendarios, equipos, cuotas, billing. |
| `apps/agent` | VPS | Servidor del agente: recibe mensajes, corre el loop LLM + tools, emite eventos SSE, persiste ítems. |
| `apps/worker` | VPS | Procesos BullMQ: generación de media, research, publicación programada, tareas recurrentes, sync de Ads, vencimientos. |
| PostgreSQL (Neon) | Gestionado | Fuente de verdad. Misma región que las funciones de Vercel. |
| Redis | VPS | Colas, locks distribuidos, rate limits, pub/sub de progreso. No es fuente de verdad. |
| R2 | Cloudflare | Archivos: uploads, assets generados, exports. Sin egress cobrado. |

## Flujos principales

### Mensaje al agente

1. La UI pide a `apps/app` un **token de agente** (`POST /api/agent/token`): JWT de 5 min firmado con `AGENT_JWT_SECRET`, con `userId`, `teamId`, `brandId`.
2. La UI abre `POST https://agent.chizpa.com/v1/brands/{brandId}/threads/{threadId}/messages` con el token; la respuesta es `text/event-stream`.
3. `apps/agent` valida token y membresía, carga el hilo y el Brand DNA, y corre el loop del modelo.
4. Las tools rápidas (leer Brand DNA, buscar assets) corren en línea. Las pesadas (generar video) **reservan créditos**, encolan un job y emiten un ítem `task` con estado `loading`.
5. El worker procesa el job, sube el resultado a R2, crea el asset, convierte la reserva en descuento y publica el progreso en Redis (`progress:{threadId}`).
6. `apps/agent` reenvía el progreso por el SSE abierto. Si el cliente se desconectó, al volver llama a `resume` y recibe los ítems persistidos.

### Acción en la UI que no pasa por el agente

Favoritos, borrar o restaurar, renombrar, reprogramar un post o cambiar el idioma
son route handlers en `apps/app` que escriben directo en Postgres (< 300 ms).

### Publicación programada

1. Aprobar un post lo deja en `scheduled` y crea un job BullMQ *delayed* con `jobId = post:{id}`, idempotente.
2. A la hora, el worker publica vía Zernio, guarda el ID externo y marca `published` o `failed`.
3. Reprogramar mueve el job; cancelar lo borra y devuelve el post a `needs_review`.
4. Un barrido cada 5 min reconcilia los posts `scheduled` vencidos sin job (por si Redis perdió datos).

### Pagos

Checkout y Portal de Stripe se crean en `apps/app`. El webhook
(`/api/webhooks/stripe`) es idempotente (tabla `stripe_events`) y solo escribe
estado: suscripción, grants de créditos, facturas. Los efectos lentos (emails,
recálculos) se encolan.

## Comunicación entre Vercel y VPS

- **Vercel → VPS**: HTTP a `https://worker.chizpa.com/internal/*` con firma HMAC (`INTERNAL_HMAC_SECRET`, cabecera `x-chizpa-signature` + timestamp, ventana de 5 min). Solo para encolar o pedir algo puntual.
- **Navegador → VPS**: solo `agent.chizpa.com`, con el token corto. CORS restringido a `app.chizpa.com`.
- **VPS → base**: conexión directa por el pooler de Neon (`DATABASE_URL_POOLED`) y directa (`DATABASE_URL`) para migraciones.
- No hay llamadas VPS → Vercel salvo revalidar caché (`/api/internal/revalidate`, también firmado).

## Decisiones y alternativas descartadas

| Decisión | Alternativa | Por qué |
|---|---|---|
| Agente en el VPS con SSE propio | Servidor ChatKit de OpenAI | El SDK servidor de ChatKit es Python; queremos un solo lenguaje y varios proveedores. |
| Neon gestionado | Postgres en el VPS | Vercel y VPS lo comparten; Neon da backups, branching por PR y baja latencia desde Vercel. Si el costo lo exige, se migra al VPS sin tocar código. |
| BullMQ + Redis en VPS | Inngest, QStash, Vercel Cron | Jobs largos, control de concurrencia por equipo, sin costo por evento. |
| R2 | S3, Vercel Blob | Sin costo de egress para videos. |
| Sin Supabase | Supabase como en Holo | El self-hosted exige contenedores; Better Auth + Drizzle cubren auth y datos. |
