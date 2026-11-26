---
title: Plataforma Chizpa — documentación técnica
estado: borrador aprobado para iniciar construcción
fecha: 2026-11-18
---

# Plataforma Chizpa

Plataforma de marketing con IA para marcas: un agente conversacional que crea
imágenes, videos, emails y artículos, los guarda en una librería, los programa en
redes sociales, gestiona campañas de Meta Ads y publica en WordPress o Shopify.
Se cobra con suscripción y créditos sobre Stripe.

Funcionalmente replica **Holo** (tryholo.ai). La especificación de referencia es
el análisis REA del producto original, en `../tryholo-re/` (fuera de este repo):
`README.md` (spec narrativa), `spec/` (contratos observados) y `shots/`
(capturas). En estos documentos, **[holo]** marca un comportamiento observado en
el original y **[chizpa]** una decisión propia.

## Documentos

| # | Documento | Contenido |
|---|---|---|
| 01 | [Visión y alcance](01-vision-alcance.md) | Producto, usuarios, módulos, qué no se replica |
| 02 | [Arquitectura](02-arquitectura.md) | Reparto Vercel/VPS, flujos, comunicación entre piezas |
| 03 | [Stack y monorepo](03-stack-monorepo.md) | Librerías, versiones, estructura de carpetas, convenciones |
| 04 | [Modelo de datos](04-modelo-datos.md) | Tablas, relaciones, índices, invariantes |
| 05 | [API](05-api.md) | Rutas HTTP, contratos, errores, paginación |
| 06 | [Agente](06-agente.md) | Runtime, protocolo de streaming, tools, widgets, reglas |
| 07 | [Generación y colas](07-generacion-colas.md) | Jobs, proveedores de IA, media, scheduler |
| 08 | [Créditos, planes y billing](08-creditos-billing.md) | Ledger, reservas, Stripe, cuotas |
| 09 | [Integraciones](09-integraciones.md) | Social (Zernio), Meta Ads, WordPress, Shopify, SEO |
| 10 | [UI y rutas](10-ui-rutas.md) | Pantallas, layout, estados, i18n, diseño |
| 11 | [Seguridad](11-seguridad.md) | Auth, autorización, secretos, webhooks, abuso |
| 12 | [Operación y deploy](12-operacion-deploy.md) | Entornos, VPS, Vercel, observabilidad, backups |
| 13 | [Roadmap](13-roadmap.md) | Fases de construcción y criterios de salida |
| 14 | [Evaluación WhatsApp y email](14-evaluacion-whatsapp-email.md) | Integraciones ocultas en Holo: diseño, costos y recomendación |
| 17 | [Observabilidad](17-observabilidad.md) | Errores, eventos de producto y feature flags propios sobre Postgres |
| 18 | [QA previo al lanzamiento](18-qa-prelanzamiento.md) | Lista de pruebas manuales y automáticas antes de subir a producción |

## Glosario

- **Equipo (team / organization)**: unidad de facturación. Tiene miembros, plan y créditos.
- **Marca (brand)**: espacio de trabajo dentro de un equipo, con su Brand DNA, librería, calendario e integraciones.
- **Brand DNA**: perfil de marca (identidad, voz, audiencia, productos) que alimenta al agente.
- **Asset / creativo**: resultado generado (imagen, carrusel, video, email, blog).
- **Hilo (thread)**: conversación con el agente, ligada a una marca.
- **Widget**: bloque de UI estructurado que el agente emite dentro de un hilo.
- **Crédito**: unidad de consumo. Se reserva al iniciar un trabajo y se descuenta al terminar.
- **Pilar**: área de marketing elegida en el onboarding (Ads, Socials, Emails, SEO).
