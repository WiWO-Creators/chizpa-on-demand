---
title: Evaluación de WhatsApp y proveedores de email marketing
fecha: 2026-11-19
---

# 14. Evaluación: WhatsApp y proveedores de email marketing

Holo tiene ambas piezas en el código pero ocultas en la UI pública. Este
documento resume lo observado, cómo encajarían en Chizpa y la recomendación.
Ninguna de las dos forma parte de la paridad: el clon cubre lo que un usuario
de Holo puede usar hoy.

## Lo que ya cubre la paridad de email

Holo crea y edita emails, pero no los envía [holo] ("Holo does not connect to
external email delivery platforms"). En Chizpa ya está:

- Generación desde el chat y desde Create content, con asset `email`
  (`subject`, `preheader`, `html`). Los métodos guiados de Holo (swipe,
  variaciones, clon, URL y traducción) se cubren con el catálogo completo de
  Create content.
- Visor en la Library con el HTML aislado (iframe sin scripts), edición por
  chat ("Editar con el chat") y descarga del `.html` (`GET /api/assets/{id}/download`).
- Enlace público de solo lectura (`/share/[token]`).

El endpoint de revisiones de email de Holo (`/v2/creative-assets/email-revisions`)
responde 404 en producción [holo]; en Chizpa la revisión es un turno del agente
que crea un asset nuevo, así que no hace falta.

## WhatsApp: chatear con el agente

### Observado [holo]

- Ruta `/v2/brands/{id}/messaging/whatsapp` y textos "Connect WhatsApp",
  "Chat with Holo on WhatsApp" y "Scan the QR code or open WhatsApp and send
  the prefilled message to connect".
- Flujo: la marca muestra un QR (o un enlace `wa.me`) con un mensaje
  precargado que incluye un código; al enviarlo, el número queda ligado a la
  marca y el usuario conversa con el agente desde WhatsApp.

### Diseño propuesto [chizpa]

- **Proveedor**: WhatsApp Business Platform (Cloud API de Meta) con un número
  propio de Chizpa. Evitar BSPs intermedios salvo que Meta rechace la
  verificación del negocio.
- **Vinculación**: `POST /api/brands/{id}/messaging/whatsapp` crea un código de
  un solo uso (10 min) y devuelve `wa.me/<número>?text=Conectar%20<código>`;
  el QR se dibuja en el cliente. El webhook valida el código y guarda el
  número (E.164) en una tabla `messaging_channels` (`brand_id`, `user_id`,
  `provider`, `address`, `verified_at`, `revoked_at`).
- **Dónde corre**: el webhook vive en el VPS junto al agente (`apps/agent`),
  porque cada mensaje dispara un turno largo. Verifica la firma
  `X-Hub-Signature-256` y responde 200 antes de procesar (cola `messaging`).
- **Conversación**: un hilo por canal y marca; el agente usa las mismas tools,
  pero los widgets se degradan a texto con enlaces a la app (WhatsApp no
  renderiza la UI). Los assets se envían como media por URL firmada.
- **Créditos**: igual que en la app (reserva y captura por operación).
- **Límites de Meta**: fuera de la ventana de 24 h solo se puede escribir con
  plantillas aprobadas; los avisos (publicación lista, tarea programada)
  necesitan plantillas y tienen costo por mensaje según país. Hay que
  confirmar la tarifa vigente de Meta antes de habilitarlos.

### Costos y riesgos

- Verificación de negocio en Meta y un número dedicado (semanas de trámite).
- Costo variable por plantilla; las respuestas dentro de la ventana de 24 h no
  tienen costo de Meta, pero sí de modelo.
- Superficie nueva de abuso: limitar mensajes por número y por marca, y
  cortar si el equipo se queda sin créditos.

## Proveedores de email marketing

### Observado [holo]

- Rutas `/v2/email-provider-accounts` (lista, alta, baja),
  `/callback` y `/callback/launch` (OAuth), `/v2/{emailId}/export` y
  `/v2/{emailId}/import`, más textos de desconexión ("Email provider
  disconnected").
- El único proveedor con texto es **Mailchimp** ("Run email campaigns and
  manage your subscribers").

### Diseño propuesto [chizpa]

- **Alcance**: exportar, no enviar. "Enviar a Mailchimp" crea una plantilla
  (o una campaña en borrador) con el HTML del asset; el envío lo decide el
  usuario en su plataforma. Mantiene la regla de Holo y evita que Chizpa
  dispare correos masivos.
- **Proveedores**: Mailchimp primero (OAuth 2, Marketing API: `templates` y
  `campaigns` con `content.html`); Klaviyo después (OAuth, Templates API).
  Ambos detrás de una interfaz `EmailProvider` en `packages/integrations`,
  con proveedor `fake` por defecto, igual que social y ads.
- **Datos**: reutilizar `integration_accounts` con `provider = mailchimp |
  klaviyo` y tokens cifrados (AES-256-GCM, ver doc 11). Un registro
  `email_exports` (`asset_id`, `account_id`, `remote_id`, `remote_url`,
  `created_at`) para mostrar "Abrir en Mailchimp".
- **UI**: en el visor del email, junto a "Descargar", un botón "Exportar a…"
  con las cuentas conectadas; la conexión vive en Integraciones.
- **Costo**: sin costo de proveedor para Chizpa (usa la cuenta del cliente) y
  sin créditos (no hay IA).

## Recomendación

1. **Email marketing (Mailchimp, luego Klaviyo)**: hacerlo primero después
   del lanzamiento. Es acotado (unos días por proveedor), no tiene costo
   variable y responde a la pregunta más común tras crear un email: "¿cómo lo
   paso a mi herramienta?".
2. **WhatsApp**: dejarlo para después de medir uso real del chat. Exige
   trámite con Meta, plantillas y una capa de degradación de widgets; conviene
   validarlo primero con un piloto de pocas marcas.
3. Ninguno bloquea la salida: no forman parte de lo que Holo expone hoy.
