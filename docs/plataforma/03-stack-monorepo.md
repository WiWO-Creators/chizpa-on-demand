---
title: Stack y monorepo
fecha: 2026-11-18
---

# 03. Stack y monorepo

## Stack

| Capa | Elección | Notas |
|---|---|---|
| Lenguaje | TypeScript estricto en todo | Regla WiWO. |
| Runtime | Node 24 LTS | Igual en Vercel y VPS. |
| Monorepo | npm workspaces + Turborepo | El repo ya usa npm (`package-lock.json`). |
| Front | Next.js 16.2, React 19.2 | Mismas versiones que el sitio actual. |
| Datos en cliente | TanStack Query | Polling de cuotas y créditos [holo]. |
| UI | Tailwind 4.2, Radix UI, componentes estilo shadcn, lucide-react, sonner | |
| Animación | Framer Motion | |
| Formularios | React Hook Form + zod 4 | |
| i18n | next-intl (es, en, pt-BR) | Cookie `NEXT_LOCALE` [holo]. |
| Editor rico | Tiptap | Emails y blogs. Reemplaza TinyMCE (licencia). |
| Video en cliente | hls.js | |
| Fechas | date-fns + date-fns-tz | Zonas IANA. |
| ORM | Drizzle (Postgres) | Ya está en el repo; se cambia el dialecto de SQLite a Postgres. |
| Base | PostgreSQL 17 (Neon) | |
| Auth | Better Auth + plugin `organization` | Google, magic link y email/contraseña. |
| Agente | Vercel AI SDK | Proveedores xAI, OpenAI, Google. |
| Colas | BullMQ + Redis 7 | |
| Servidor del agente y worker | Fastify | Liviano, con validación zod. |
| Storage | Cloudflare R2 (API S3) | `@aws-sdk/client-s3` + presigner. |
| Media | ffmpeg (binario del sistema), sharp | |
| Pagos | Stripe (SDK oficial) | |
| Email transaccional | Resend + React Email | |
| Observabilidad | `@chizpa/observability` (propia, sobre Postgres), pino | Sin Sentry ni PostHog; ver doc 17. |
| Tests | Vitest, Playwright, MSW | |
| Lint y formato | ESLint 9 (config de Next), Prettier + plugin de Tailwind | |

## Estructura

```
chizpa-on-demand/
├─ apps/
│  ├─ site/            sitio actual (se mueve tal cual desde la raíz)
│  ├─ app/             producto: Next.js
│  │  ├─ src/app/(auth)/        login, signup, callback
│  │  ├─ src/app/(app)/         workspace/[brandId]/[view], onboarding, brands
│  │  ├─ src/app/api/           route handlers
│  │  ├─ src/features/<módulo>/ componentes, hooks y queries por módulo
│  │  └─ messages/              es.json, en.json, pt-BR.json
│  ├─ agent/           servidor del agente (Fastify + AI SDK)
│  └─ worker/          procesadores BullMQ
├─ packages/
│  ├─ db/              schema Drizzle, migraciones, cliente, seeds
│  ├─ shared/          contratos zod, enums, constantes de negocio, errores
│  ├─ credits/         ledger: reservar, descontar, liberar, otorgar
│  ├─ ai/              adaptadores de proveedores de texto, imagen y video
│  ├─ integrations/    clientes de Zernio, Meta, WordPress, Shopify
│  ├─ storage/         R2: claves, URLs firmadas
│  ├─ queue/           definición de colas y payloads tipados
│  └─ ui/              componentes base y tokens
├─ docs/plataforma/
└─ turbo.json
```

**Regla de dependencias**: `apps/*` dependen de `packages/*`; los packages no
dependen de apps. `packages/db` no importa nada de dominio. La lógica de negocio
compartida entre Vercel y el VPS (créditos, permisos, contratos) vive en
packages, nunca duplicada.

## Convenciones

- **Rutas de módulos**: `features/<módulo>/{components,hooks,api,schemas}`.
- **Contratos**: cada endpoint tiene su esquema zod de entrada y salida en `packages/shared/contracts/<módulo>.ts`. El route handler y el cliente usan el mismo esquema.
- **Errores**: `AppError` con `code` estable (`CREDITS_INSUFFICIENT`, `QUOTA_EXCEEDED`, `NOT_FOUND`, `FORBIDDEN`, `VALIDATION`, `PROVIDER_FAILED`, `CONFLICT`). La API responde `{ error: { code, message, details? } }`.
- **Constantes de negocio** (costos de créditos, límites, cadencias) en base de datos o en `packages/shared/config`, nunca sueltas en componentes.
- **Copy**: todo texto de UI en `messages/*.json` (cumple la regla WiWO de copy centralizado).
- **IDs**: UUID v7 (`uuidv7()`), ordenables por tiempo.
- **Fechas**: `timestamptz` en UTC; la conversión a zona de la marca ocurre en el borde (UI y scheduler).
- **Commits**: Conventional Commits en español. Ramas `feat/*` → `develop` → `main`.

## Scripts raíz

| Script | Hace |
|---|---|
| `npm run dev` | turbo dev: app, agent y worker en paralelo |
| `npm run build` | turbo build |
| `npm run check` | typecheck + lint + test + build (obligatorio antes de entregar) |
| `npm run db:generate` / `db:migrate` | drizzle-kit |
| `npm run db:seed` | datos de desarrollo: equipo, marca, planes, costos |
| `npm run test:e2e` | Playwright contra `apps/app` local |

## Desarrollo local (nativo, sin contenedores)

- PostgreSQL 17 y Redis 7 instalados en la máquina, o una rama de Neon para Postgres.
- `.env.local` por app, documentado en `.env.example` con claves vacías.
- `stripe listen --forward-to localhost:3000/api/webhooks/stripe` para los webhooks.
- Proveedores de IA con un modo `fake` (`AI_PROVIDER_MODE=fake`) que devuelve media de prueba sin costo, para tests y desarrollo.
