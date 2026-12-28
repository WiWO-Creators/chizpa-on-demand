---
title: UI y rutas
fecha: 2026-11-18
---

# 10. UI y rutas

Referencia visual: `../tryholo-re/shots/` (vistas `ws-*`, settings, menú de
creación, estados vacíos `o-empty-*`, móvil `m-*`, herramientas `tools/`).
Tokens del original en `spec/css-vars.json`; strings en `spec/i18n-en.json`.

## Layout

- **Dos columnas** [holo]: chat del agente a la izquierda (≈520 px, colapsable, input "Escríbele a Chizpita…") y workspace a la derecha, que se puede ocultar (⇥).
- **Barra del workspace**: pills Socials · Ads · SEO · Library · Más ▾ (Brand DNA, Competidores, Integraciones, Productos y servicios, Tareas programadas), selector de marca y CTA "Crear contenido" con el gradiente de marca.
- **Menú de cuenta**: Comprar créditos, Settings, Ganar créditos gratis, Centro de ayuda, Contactar soporte, Cerrar sesión.
- **Campana de notificaciones** [chizpa] junto al menú de chats: post, artículo o campaña publicados o fallidos e integraciones vencidas, de todas las marcas del equipo. Contador de no leídas (polling cada 60 s); abrirla marca todo como visto y cada aviso lleva a la vista de su marca.
- **Indicador de créditos** siempre visible; se actualiza por SSE (`credits.updated`) y por polling cada 60 s.

## Rutas (`apps/app`)

| Ruta | Pantalla |
|---|---|
| `/login`, `/signup`, `/auth/callback` | Autenticación |
| `/brands` | Selector de marcas + "Nueva marca" |
| `/onboarding/[brandId]/website-url` | URL o "No tengo web" → "Analizar" |
| `/onboarding/[brandId]/analyzing` | Progreso del research |
| `/onboarding/[brandId]/select-pillars` | Ads, Socials, Emails, SEO, "Aún no sé" |
| `/onboarding/[brandId]/brand-dna-review` | Revisión con el Brand DNA Score en vivo |
| `/onboarding/[brandId]/manual-brand-profile` | Alta manual sin web |
| `/onboarding/[brandId]/invite-team` | Invitar miembros |
| `/workspace/[brandId]/[view]?chat=thr_…` | App principal; `view` ∈ socials, ads, seo, library, scheduled-tasks, competitors, integrations, products-and-services, brand-dna |
| `/workspace/[brandId]/library/[assetId]` | Visor de asset |
| `/integrations/[provider]/success`, `/error` | Retorno de OAuth |
| `/billing/upgrade`, `/no-subscription`, `/account-error` | Billing y errores de cuenta |
| `/staff` | Panel interno (solo staff; para el resto, 404): buscar equipos, ajustar créditos y límites con motivo, "Entrar como" un miembro. Enlace en el menú de cuenta. Durante la impersonación, un aviso fijo con "Salir" se ve en toda la app. |
| `/share/[token]` | Vista pública de solo lectura de un asset compartido desde el visor de la Library ("Compartir enlace"). Muestra marca, título, contenido y descarga, sin prompt; `noindex`. Token revocado, asset en la papelera o sin terminar → 404 con CTA de registro. |
| `/ayuda` · `/ayuda/[slug]` | Centro de ayuda público (sin sesión): buscador por `?q=`, artículos por sección y artículo en Markdown. Los artículos viven en `@chizpa/shared/help` (en español) y son los mismos que consulta el agente con `search_documentation`. «Centro de ayuda» del menú de cuenta apunta aquí salvo `NEXT_PUBLIC_HELP_URL`. |

El hilo abierto va en la query `chat` [holo] para que la URL sea compartible y
el botón Atrás funcione.

**Settings** es un modal con secciones (Workspace, Marcas, Equipo, Créditos,
Referidos, Cuenta). Se abre con `?settings=team` para poder enlazarlo [chizpa;
en Holo `/settings/*` da 404].

## Pantallas por módulo

- **Socials**: calendario mensual con "+ Agregar" por día y "Crear posts". Panel de revisión con caption editable inline, plataforma, tipo, fecha, "Aprobar y programar" y Editar. Panel de post programado con Reprogramar (tira semanal, hora y minuto, zona de la marca, "Confirmar nueva hora") y Cancelar programación.
- **Aviso «Chizpita llena tu calendario»** (Socials y SEO): aparece si la marca tiene algo programado desde hace al menos un día y no tiene activa la tarea semanal de ese calendario (plantilla `weekly-social` o `weekly-blog`). «Configurar posts/artículos semanales» envía al chat el pedido de la plantilla. Descartarlo se guarda por usuario, marca y calendario; vuelve tras una semana solo si desde entonces se programó algo cuya fecha pasó hace entre uno y siete días. Estado en `GET /api/brands/{id}/scheduled-tasks/calendar-automation?pillar=social|seo`.
- **Ads**: estado vacío "Empezar con Meta Ads"; ads manager con Campaigns y Analytics, selector de fechas, KPIs, gráfico de gasto diario, banner del pixel y top ads; wizard de 5 pasos.
- **SEO**: calendario de artículos, plan y playbook, panel del artículo (destino, meta title, slug, Publicar ya, Reprogramar, Cancelar).
- **Library**: tabs All, Images, Videos, Emails, Blogs, Favoritos y Papelera; grilla con hover (seleccionar, más opciones: Publicar, Editar en chat, Descargar, Favorito, Borrar); barra masiva "N seleccionados" (Borrar con confirmación inline, Descargar, Editar, Favorito, Publicar); "Subir"; papelera con Restaurar y "Vaciar papelera" (confirmación inline).
- **Visor**: navegación ←/→ y panel con el prompt, el método de creación y las acciones. Email: "Crear versión revisada" y fuente visual. Blog: descarga en MD, HTML o DOCX.
- **Create content**: modal con tabs All, Image, Video, Email, Blog y tarjetas por método (los 36 de Holo, todos disponibles). Cada método declara sus pasos en `apps/app/src/lib/create-content.ts` (barra de progreso + «Paso n de N») y termina en un pedido ICU al chat ("Crear en el chat") que el agente resuelve con sus tools. Pasos:
  - **Referencias**: pestañas Productos y Library. Elegir una imagen de producto llama a `POST /api/brands/{id}/products/{productId}/reference`: si está en el bucket se copia a un asset propio (`generation_method = product`, reutilizado en elecciones siguientes, para que la papelera nunca borre el archivo del producto); si es una URL externa (research), viaja en el pedido y el agente la guarda con `save_image_from_url`.
  - **Contenido de origen** (traducir o variar): un asset listo de la Library del tipo del método.
  - **Enlace** (`read_url`), **Actor** (catálogo UGC), **Formato** (proporción + cantidad o slides), **Formato y duración** (video), **Idioma** (de destino, o el hablado en subtítulos) e **Idea** (ideas de IA o texto propio; guion de 300 caracteres en AI UGC; opcional donde el método no lo necesita).
  - Métodos: crear imagen, video, blog y email; AI UGC; imagen, video, email y blog desde URL; carrusel; variaciones de imagen, email y blog; vitrina de producto; ángulos; clonar, editar e imagen conceptual; imagen a video; traducir imagen, video, email y blog; versiones a medida; clonar y variar video (video de origen de la Library); primer y último frame (dos imágenes); estudio de video (flujo de imagen a video); video con guion y video conceptual; subtítulos (video de origen + idioma hablado); personajes que hablan, animar actor y crear personaje (flujo de AI UGC, como en Holo); clonar email (enlace al email de referencia) y blog desde un post (enlace al post).
- **Tareas programadas**: lista con estado y regla legible ("A las 09:00, solo los lunes (America/Santiago)"), menú Ejecutar ya, Pausar, Editar, Borrar y plantillas sugeridas.
- **Competidores**, **Integraciones**, **Productos y servicios**, **Brand DNA**: según la spec §5 y §14.

## Estados

Cada vista tiene estado de carga (skeleton), vacío (ilustración + CTA que abre
un hilo con el prompt adecuado), error (reintentar + código) y sin permisos.
Las capturas `o-empty-*` son la referencia de copy y CTA de los estados vacíos.

## Diseño

- **Marca Chizpa** sobre la estructura de Holo: morado `#4f00be`, morado profundo `#290063`, naranja `#ff8400`, crema `#fff7ed`, lavanda `#eee5ff`, tinta `#17111e`, verde acento `#c9ff58` (desde `apps/site/app/globals.css`).
- **Tipografía**: Fredoka para títulos y wordmark, Plus Jakarta Sans para texto (ya instaladas con `@fontsource`).
- **Superficies**: fondo claro, tarjetas blancas con radio grande, botones pill, modales centrados con el fondo desenfocado [holo]. La sombra "sólida" desplazada del sitio de Chizpa se usa solo en CTA principales.
- **Gradiente del CTA y upgrade**: versión Chizpa (naranja → magenta → morado), definida como token `--credits-gradient`.
- **Tokens** en `packages/ui/tokens.css` como variables de Tailwind 4 (`@theme`), con la nomenclatura shadcn (`--background`, `--foreground`, `--primary`, `--destructive`, `--ring`…).
- **Accesibilidad**: foco visible (verde acento, como el sitio), navegación por teclado en calendario y grilla, `aria-live` para el streaming del chat, contraste AA.

## Móvil

Holo bloquea por completo bajo 1024 px. Chizpa:
- muestra un aviso no bloqueante en el workspace bajo 1024 px;
- permite el chat a pantalla completa, revisar y aprobar posts, y ver la librería en móvil;
- deja los wizards de Ads y de Create content solo para escritorio, con un mensaje.

Decisión de producto pendiente de confirmar; la implementación inicial replica el
bloqueo de Holo detrás de un flag (`mobile_gate`).

## i18n

- next-intl con `es` (principal), `en` y `pt-BR`. El idioma se guarda en la cookie `NEXT_LOCALE` y en `user.locale`; se cambia sin recargar [holo].
- Los textos parten de `spec/i18n-en.json` (traducidos y adaptados a la voz de Chizpa), en `apps/app/messages/`.
- Fechas y números con `Intl`, en la zona de la marca para calendarios y en la del usuario para la actividad.
- Zonas horarias: lista IANA completa con búsqueda (Holo usa 24 fijas y le falta America/Santiago).
