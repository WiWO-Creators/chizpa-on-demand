---
title: Visión y alcance
fecha: 2026-11-18
---

# 01. Visión y alcance

## Producto

Una pyme o agencia conecta su marca y conversa con un agente que hace el trabajo
de marketing: entiende la marca leyendo su web, propone ideas, genera piezas,
las programa y mide resultados. La UI es una consola de dos columnas: el chat
a la izquierda y el workspace a la derecha (calendarios, librería, ads, SEO).

**Principio central [holo]**: la UI delega en el agente. Casi todos los botones
de creación o edición abren o continúan un hilo con un prompt armado por el
cliente ("Create 1 image for X", "Publish this.", "Edit scheduled task Y"). Las
pantallas sirven para ver y revisar; el agente ejecuta. Esto reduce la
superficie de API de escritura y concentra la lógica en las tools del agente.

## Usuarios y roles

| Rol | Puede |
|---|---|
| Owner | Todo: billing, plan, miembros, borrar marcas |
| Admin [chizpa] | Igual que Owner salvo billing y borrar el equipo |
| Member | Usar marcas del equipo, crear contenido, gastar créditos |
| Staff interno [chizpa] | Panel de soporte: ver equipos, ajustar créditos, impersonar (auditado) |

[holo] solo distingue Owner/Member; agregamos Admin porque Better Auth lo trae y
las agencias lo necesitan.

## Módulos (paridad completa)

1. **Cuenta y equipos**: registro, login (Google + email), equipos, invitaciones, roles, selector de marca.
2. **Onboarding de marca**: URL → research automático → pilares → revisión de Brand DNA con score → productos → invitar equipo.
3. **Brand DNA**: identidad, identidad visual (colores, logo, fuentes), voz, audiencia, competencia, productos y memoria de marca.
4. **Agente**: hilos, streaming, preguntas estructuradas, widgets, adjuntos, reanudar, detener.
5. **Create content**: catálogo de ~30 herramientas (imagen, video, email, blog) con wizard de 3 pasos que termina en un prompt al agente.
6. **Library**: assets por tipo, favoritos, selección masiva, papelera de 30 días, visor, descargas (blog en MD/HTML/DOCX).
7. **Socials**: calendario mensual de posts, revisión, aprobar y programar, reprogramar, cancelar, publicación vía Zernio.
8. **Ads (Meta)**: conexión, ads manager (campañas, analytics), wizard de campaña hasta lanzar.
9. **SEO**: plan y calendario de artículos, publicación a WordPress, Shopify, webhook o custom.
10. **Tareas programadas**: tareas recurrentes del agente con plantillas, pausar, ejecutar ya.
11. **Competidores**: competidores de la marca y sus anuncios (Meta Ad Library).
12. **Integraciones**: redes sociales, Meta Ads, WordPress, Shopify, webhook.
13. **Créditos y billing**: planes, top-ups, créditos recurrentes extra, referidos, facturas, métodos de pago.
14. **Settings**: workspace, marcas, equipo, créditos, referidos, cuenta, idioma, zona horaria.
15. **Panel interno**: soporte, ajustes de créditos y cuotas, impersonación.

## Qué no se replica

- **Editor manual de imagen (Konva) y video-editor**: en Holo son rutas v1 muertas que redirigen. La edición va por chat.
- **Solidgate y Mercado Pago**: los reemplaza Stripe.
- **WhatsApp y proveedores de email (Klaviyo, etc.)**: existen ocultos en Holo; quedan fuera de la paridad inicial (evaluación en el doc 14).
- **Bloqueo móvil [holo]**: Holo tapa la app bajo 1024 px. Chizpa lo replica como aviso, pero deja usable la revisión de posts y la librería en móvil (decisión de producto pendiente de confirmar).
- **Bugs observados en Holo**: el endpoint de revisión de email que responde 404 y la idea de blog que no se envía. Se implementan correctamente.

## Diferencias deliberadas con Holo

- Idioma principal **español**, con inglés y portugués como secundarios.
- Marca visual de Chizpa (morado `#4f00be`, naranja `#ff8400`, Fredoka y Plus Jakarta Sans) sobre la estructura de layout de Holo.
- Lista de zonas horarias completa (IANA), no las 24 fijas de Holo.
- Cuotas coherentes: el texto del plan y el límite de la API salen de la misma fuente (Holo muestra "3 marcas" pero permite 5).

## Métricas de éxito del clon

- Cada flujo observado en la spec (`../tryholo-re/README.md` §5, §7, §13, §14) tiene un equivalente funcional y un test e2e.
- Generar una imagen de punta a punta (prompt → asset en librería → créditos descontados) en menos de 30 s p95, sin contar el tiempo del proveedor.
- Cero pérdida de créditos: toda reserva termina en descuento o liberación.
- La primera respuesta del agente llega por streaming en menos de 1,5 s p95.
