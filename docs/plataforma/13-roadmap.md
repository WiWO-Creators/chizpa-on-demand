---
title: Roadmap
fecha: 2026-11-18
---

# 13. Roadmap

Cada fase termina con `npm run check` en verde, tests e2e del camino tocado y
demo funcional. Las fases 2 a 6 se pueden solapar una vez cerrada la 1.

## Fase 0. Base del monorepo

- Mover el sitio actual a `apps/site` sin cambios funcionales (verificar que el build y el checkout sigan iguales).
- Retirar el andamiaje sin uso de vinext y Cloudflare (`vite.config.ts`, `worker/`, `.openai/`, `build/`, `examples/`, scripts de Sites).
- Turborepo, `packages/{db,shared,ui}`, TypeScript estricto compartido, ESLint, Prettier, Vitest y `npm run check`.
- `apps/app` vacío con layout, tokens y fuentes de Chizpa.
- Drizzle con Postgres; las tablas actuales del sitio (`orders`, `order_events`, `stripe_events`, `outbox_events`, `order_files`) se portan al dialecto Postgres.

**Salida**: `npm run check` verde; el sitio en Vercel se ve y cobra igual que antes.

## Fase 1. Cuenta, equipos y marcas

Better Auth (Google, magic link, email), organizaciones, roles e invitaciones;
`/brands`; CRUD de marcas con cuotas; Settings (Workspace, Marcas, Equipo,
Cuenta sin billing); i18n es/en/pt-BR; layout de dos columnas con el chat vacío.

**Salida**: e2e de signup → crear equipo → crear marca → invitar → aceptar → cambiar rol; tests de acceso cruzado entre equipos.

## Fase 2. Créditos y billing

`packages/credits` (ledger completo con tests de concurrencia), planes y precios
sembrados, checkout de suscripción, webhooks, top-ups, Customer Portal, facturas,
cuotas, bonus diario, vencimientos, créditos extra y referidos.

**Salida**: con Stripe en modo test, alta → grant del plan → reserva y captura simuladas → top-up → cancelación; la reconciliación cuadra.

## Fase 3. Agente y Create content

`apps/agent` con SSE, persistencia de ítems, resume y stop; widgets y acciones;
tools base (ask_user, Brand DNA, búsqueda, memoria); `apps/worker` con la cola
`generate.*` y el proveedor `fake`; generación real de imagen, texto (email,
blog) y video; Create content con las ~30 herramientas y su wizard; token del
agente; evals.

**Salida**: un prompt "Create 1 image for X" deja un asset en la librería, descuenta créditos y se ve en el hilo; el corte de red y `resume` no pierden ítems.

## Fase 4. Onboarding, Brand DNA y Library

Research de marca (crawl + extracción), onboarding completo con el score,
productos (manual e import por URL), competidores; Library (filtros, favoritos,
masivo, papelera, visor, descargas, ZIP, subidas); purga de papelera.

**Salida**: onboarding de una web real llena el Brand DNA con score > 50 %; e2e de Library completo.

## Fase 5. Socials, SEO y tareas programadas

Zernio (conectar, publicar, webhooks), calendario social, revisión, aprobación,
reprogramación y cancelación; SEO (plan, calendario, artículos, publicación a
WordPress, Shopify, webhook y custom); tareas programadas con plantillas y
scheduler; reconciliación de jobs.

**Salida**: un post aprobado se publica a la hora indicada en una cuenta de prueba **propia** (nunca en cuentas prestadas); un artículo se publica en un WordPress de prueba.

## Fase 6. Meta Ads

Conexión, estado, ads manager con insights, wizard de 5 pasos, lanzamiento
transaccional (creado en pausa → verificado → activado), cambio de estado,
tools del agente para Ads.

**Salida**: campaña lanzada y pausada en una cuenta publicitaria de prueba **propia**, con presupuesto mínimo.

## Fase 7. Extras

Panel de staff (créditos, cuotas, impersonación auditada), referidos completos,
encuestas, notificaciones, compartir assets (`/share`), y la evaluación de
WhatsApp y de proveedores de email marketing.

## Fase 7b. Brechas de paridad (auditoría del 2026-11-19)

Auditoría funcional del clon contra la spec de Holo. Orden de trabajo:

1. ~~**Create content completo**~~ (hecho): video, carrusel, `read_url`,
   traducción, AI UGC y el catálogo completo de 36 métodos con pasos guiados
   (ver [10](10-ui-rutas.md)). Los 13 que estaban como «Pronto» ya funcionan:
   siguen el flujo que Holo les asigna (estudio de video como imagen a video;
   personajes que hablan, animar actor y crear personaje como AI UGC) o usan
   tools nuevas: `generate_video` con frame final y `add_captions`.
2. ~~**Adjuntos en el chat** y `ask_user_for_assets`~~ (hecho): clip del
   composer con subida o selección de la Library, validación por marca en el
   agente y widget `assets.request` (ver [06](06-agente.md)).
3. ~~**Memoria de marca**~~ (hecho): tools CRUD por ámbito, memorias en el
   prompt como datos de referencia y sección Memoria en Brand DNA con API
   `/api/brands/{id}/memories` (ver [06](06-agente.md)).
4. **Library**: ~~Publicar individual y masivo~~ (hecho: modal redes o ads;
   redes crea un post en revisión por red con formato válido para la media y
   ads abre un borrador del asistente con una variante por pieza), ~~editar en
   chat en lote, blog en DOCX y HTML real~~ (hecho: la selección viaja al chat
   con sus imágenes y videos como adjuntos; el visor de blogs descarga
   Markdown, HTML completo o Word).
5. ~~**Tools faltantes**: `update_social_post`, `get_integrations`,
   `disconnect_account`, analytics de redes, puerta de aprobación
   (`agent_action_requests`) antes de gastar créditos~~ (hecho: widget
   `approval` en el chat; ver 06-agente). ~~`search_documentation`~~ (hecho:
   centro de ayuda público en `/ayuda` con buscador, y tools
   `search_documentation` y `get_doc_page` sobre los mismos artículos).
6. ~~**SEO**: ideas y plan con IA, estados Needs approval → Writing → Needs
   review, edición del artículo, marcar como publicado~~ (hecho: asistente
   «Configura tu calendario de blog», propuesta de idea → «Crear artículo» →
   borrador editable, marcar como publicado con URL). ~~Automatizaciones (ideas
   cada lunes, escritura y aprobación automáticas)~~ (hecho: diálogo «Gestionar
   automatizaciones»; una pasada del agente cada 5 minutos propone el lunes local
   las ideas de la semana siguiente sin duplicar fechas cubiertas y escribe las
   ideas de los próximos siete días a nombre de quien activó la automatización;
   con aprobación automática y blog conectado, lo escrito queda programado).
7. ~~**Competidores**: galería de ads activos (Ad Library) y Clone al chat~~
   (hecho: búsqueda de anunciantes, lectura en el worker con vistas previas en
   el bucket, filtro por competidor y «Clonar visual» que adjunta el anuncio al
   chat).
8. ~~**Conexiones con segundo paso** (página de FB, organización de LinkedIn,
   tablero de Pinterest) y OAuth de WordPress.com y Shopify~~ (hecho: selector
   de destino tras el OAuth social, OAuth de WordPress.com con token por sitio y
   app de Shopify con verificación HMAC y selector de blog; el formulario manual
   sigue como alternativa).
9. **Menores**: ~~límites por plataforma en Socials~~ (hecho: caption y piezas por
   red en `SOCIAL_PLATFORM_LIMITS`, validados en esquemas, edición y diálogo de
   publicar), ~~estadísticas de Workspace (nivel, racha, ahorro)~~ (hecho:
   `GET /api/teams/:id/stats` con racha y heatmap en la zona del usuario, niveles
   y tarifas de agencia en `@chizpa/shared`), ~~primer hilo guiado por pilar~~
   (hecho: al terminar el onboarding se abre la vista del primer pilar elegido y
   arranca un hilo con `origin = onboarding:<pilar>`, cuyo brief se suma al
   prompt de sistema en todos sus turnos), ~~puntaje de calidad por producto~~
   (hecho: mala, buena o perfecta según nombre e imágenes, con aviso en el
   editor, píldora en catálogo y onboarding, y la señal `perfectProduct` en el
   Brand DNA Score), ~~revisión de email por prompt~~ (hecho: panel «Crear
   email revisado» en el visor, hasta 4000 caracteres, y la tool `revise_email`
   que crea un email nuevo con `generation_method = revision`), ~~aviso de
   automatizar el calendario~~ (hecho: «Chizpita llena tu calendario» en Socials
   y SEO propone la tarea semanal de su plantilla y se puede descartar).

## Fase 8. Endurecimiento y salida

Pruebas de carga del agente y de las colas, runbooks, backups probados con una
restauración real, revisión de seguridad completa, ledger y cobertura de
reconstrucción de REA contra la spec de Holo
(`build_reconstruction_obligation_ledger` + `evaluate_reconstruction_coverage`),
y migración del sitio y la app a producción.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Calidad del agente inferior a Holo | Evals desde la fase 3; prompts y tools versionados |
| Costos de proveedores de video | Costos por segundo en `credit_costs` alineados con el costo real; tablero de margen |
| Cobertura de la API de Zernio para Ads | Fase 6 implementada sobre Zernio; validar con una cuenta publicitaria propia antes de producción |
| Revisión de la app de Meta y Shopify | Iniciar el trámite de revisión en la fase 4 |
| Cuentas prestadas en pruebas | Prohibido publicar o lanzar en ellas; solo cuentas propias de prueba |
