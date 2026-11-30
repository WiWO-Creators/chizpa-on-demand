---
title: Runbook - Stripe con webhooks atrasados
fecha: 2026-11-30
---

# Stripe con webhooks atrasados

Stripe avisa de pagos y suscripciones a `POST /api/webhooks/stripe` (app, en Vercel). El handler (`apps/app/src/app/api/webhooks/stripe/route.ts`) verifica la firma, reclama el evento en `stripe_events` (idempotencia por ID) y lo procesa. Si el procesamiento falla libera el evento y responde 500 para que Stripe reintente.

Eventos que cambian estado: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created|updated|deleted|paused|resumed`, `invoice.paid`, `invoice.payment_failed` y `charge.refunded`. El resto se ignora.

## Síntomas

- Un cliente pagó y su plan o sus créditos no cambiaron.
- Una suscripción cancelada o impagada sigue activa en la app.
- En el Dashboard de Stripe (Developers → Webhooks → el endpoint) aparecen entregas en rojo o reintentos pendientes.
- `/staff → Errores` o los logs de Vercel muestran `Fallo procesando <tipo> <id>`.

## Causas habituales

| Causa | Cómo se ve | Arreglo |
|---|---|---|
| `STRIPE_WEBHOOK_SECRET` o `STRIPE_SECRET_KEY` ausentes o rotados | Respuestas 503 ("Webhook no configurado") o 400 ("Firma inválida") en todas las entregas | Corregir la variable en Vercel y redeploy; el secreto es el del endpoint, no la clave API |
| Endpoint caído o despliegue roto | Entregas con timeout o 5xx; coincide con un deploy | `deploy-rollback.md`; verificar que la ruta responde |
| Error al procesar un evento concreto | Solo ese evento falla (500); los demás pasan | Leer el error en logs, corregir y reenviar el evento |
| Base de datos (Neon) caída | 500 en todos los eventos | Estado de Neon; al volver, Stripe reintenta |
| Modo equivocado (test vs live) | 400 por firma inválida | Comprobar que el secreto corresponde al modo del endpoint |

## Qué hace Stripe solo

Reintenta con espaciamiento creciente durante unos 3 días en modo live. Como el handler libera el evento al fallar y deduplica al tener éxito, los reintentos y reenvíos son seguros: un evento ya procesado responde `duplicate: true` y no hace nada. Cuidado con el orden: `syncSubscription` escribe lo que trae el payload del evento (última escritura gana). Si reenvías eventos viejos de una suscripción, termina reenviando el más reciente al final para que su estado quede como el definitivo. Los top-ups son idempotentes además por su `ref` (`stripe:topup:<payment_intent>`).

## Recuperar eventos perdidos

1. Corregir la causa primero. Reenviar con el endpoint roto solo genera más fallos.
2. En el Dashboard: Developers → Webhooks → endpoint → entregas fallidas → **Resend**. Para muchos eventos, filtrar por estado "Failed" y reenviar uno por uno.
3. Si pasaron más de 3 días y Stripe ya no reintenta: Developers → Events, filtrar por tipo y fecha, y reenviar desde el detalle del evento (o con Stripe CLI `stripe events resend <evt_...> --webhook-endpoint=<we_...>`). Los eventos se conservan 30 días; más viejos no se pueden reenviar.
4. Pasados los 30 días no hay reenvío: reconciliar a mano (siguiente sección).

## Reconciliar a mano

Solo si el evento ya no se puede reenviar.

1. Buscar en Stripe la suscripción o el pago afectado y anotar `customer`, `subscription` y el estado.
2. Comparar con la base: la fila del equipo en `subscriptions` (plan, `status`, periodo) y `stripe_events` (para confirmar si el evento se registró). Un evento ausente de `stripe_events` nunca se procesó con éxito.
3. Reenviar el evento más reciente de esa suscripción (`customer.subscription.updated` lleva el estado completo) en vez de editar filas a mano: pasa por el mismo código. Si el evento ya no existe, `checkout.session.completed` de una suscripción vuelve a leer la suscripción desde Stripe (`subscriptions.retrieve`) y la sincroniza.
4. El worker corre cada hora la tarea `plan-credits` (minuto 7, `grantDuePlanCredits`) sobre las suscripciones ya sincronizadas; con la suscripción corregida, no insertes movimientos a mano antes de ver si esa tarea los entrega. Para top-ups o reembolsos que no se aplicaron, reenviar `checkout.session.completed` o `charge.refunded` del evento original.
5. Si hay que ajustar un saldo de forma excepcional, hacerlo como movimiento del libro de créditos (nunca editando el saldo) y dejarlo anotado.

## Verificar

1. El evento reenviado figura como entregado (200) en el Dashboard.
2. El equipo muestra el plan o los créditos correctos; `reconcile` de `@chizpa/credits` sin diferencias (`ledgerSum` igual al saldo disponible).
3. `stripe_events` contiene el ID del evento.
4. Revisar que no queden entregas fallidas pendientes del mismo periodo.

## Prevención

- Alerta sobre el volumen de 4xx/5xx del endpoint en el Dashboard de Stripe (Developers → Webhooks → Alerts).
- Tras rotar claves de Stripe, enviar un evento de prueba desde el Dashboard antes de cerrar la rotación (ver `rotacion-de-secretos.md`).
- No cambiar la ruta del endpoint sin actualizar el webhook en Stripe.
