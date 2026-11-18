# Chizpa

Monorepo de Chizpa: el sitio Chizpa.com (catálogo on-demand con SMARTactics y
pago por Stripe) y la plataforma de marketing con IA. La documentación técnica
de la plataforma está en [`docs/plataforma/`](docs/plataforma/README.md).

| Ruta | Qué es | Deploy |
|---|---|---|
| `apps/site` | Chizpa.com | Vercel |
| `apps/app` | Plataforma (app.chizpa.com) | Vercel |
| `packages/db` | Esquema Drizzle (Postgres) y cliente | — |
| `packages/shared` | Errores, contratos y constantes compartidas | — |
| `packages/ui` | Tokens de diseño | — |

## Desarrollo

Requiere Node 24.

```bash
npm install
npm run dev      # todas las apps (app en :3000, site en :3001)
npm run check    # typecheck + lint + tests + build; obligatorio antes de entregar
```

## Vercel

Cada app es un proyecto de Vercel sobre este mismo repo:

| Proyecto | Root Directory | Preset |
|---|---|---|
| Chizpa.com | `apps/site` | Next.js |
| Plataforma | `apps/app` | Next.js |

**Importante:** el proyecto actual de Chizpa.com tiene que cambiar su Root
Directory a `apps/site` antes de desplegar esta versión del repo.

### Variables de `apps/site`

| Key | Value |
|---|---|
| `STRIPE_SECRET_KEY` | `rk_test_…` o `sk_test_…` (live: `sk_live_…`) |
| `XAI_API_KEY` | clave de xAI para SMARTactics |
| `APP_BASE_URL` | URL pública, ej. `https://chizpa.vercel.app` |

Opcional: `STRIPE_WEBHOOK_SECRET` cuando conectes el webhook a `/api/webhooks/stripe`.

Tarjeta de prueba: `ACCT-000015`, fecha futura, cualquier CVC.
