---
title: Créditos, planes y billing
fecha: 2026-11-18
---

# 08. Créditos, planes y billing

## Modelo

Cada equipo tiene un plan (suscripción en Stripe) y un saldo de créditos. Toda
operación de IA consume créditos según `credit_costs`. Los créditos llegan como
**grants** con vencimiento; el consumo se registra en un **ledger** inmutable.

## Planes (referencia [holo §10], precios configurables)

| Plan | Mensual | Créditos/mes | Bonus diario | Marcas | Miembros | Paralelo |
|---|---|---|---|---|---|---|
| Starter | $39 | 100 | 3–5 | 3 | 3 | 2 |
| Scale | $99 | 500 | 5 | 5 | 5 | 6 |
| Agency | $499 | 2.600 | 5 | ∞ | ∞ | 10 |

- Cadencias: mensual, trimestral, semestral y anual, cada una con su `stripe_price_id`.
- Precios, créditos y límites viven en `plans` y `plan_prices`. **El texto del plan y la cuota de la API leen la misma fila** (Holo muestra 3 marcas y permite 5).
- Top-ups [holo]: 110 créditos por $25, 240 por $49 y 540 por $99; monto custom entre $10 y $100 en pasos de $5, a 4 créditos por dólar. Vencen al año.
- Créditos recurrentes extra: un slider que suma créditos mensuales y aumenta el precio de renovación (Stripe: segundo ítem de la suscripción con `quantity`). No disponible en Starter.
- Referidos: `APP_URL/signup?ref=CODE` (código de 8 caracteres sin 0/O/1/I por equipo). Cualquier ruta con `?ref=` deja una cookie `chizpa_ref` de 30 días; al crear el equipo personal del usuario nuevo se registra en `referrals` como `pending`. Un código desconocido se ignora y el registro nunca falla por él. 75 créditos para cada lado cuando el referido paga su primera factura; Ajustes → Referidos muestra el enlace, atajos para compartir y los invitados pendientes y premiados.
- Trial [holo: "Your first day is on us"]: 24 h de uso con un tope configurable (no "ilimitado" real) mediante un grant `trial`.

## Costos por operación

Tabla `credit_costs` sembrada desde `../tryholo-re/spec/credit-costs.json`
(30 operaciones). Resumen:

- Imagen, email, blog y chat: 1 por operación. Edición de texto sobre imagen: 0.
- Video por segundo: clone y UGC 1,5/s; b-roll 1/s; video con guion 2,75/s; lipsync 0,41/s; traducción 1,67/s. Imagen a video: 1.
- Multiplicador por experimento aplicado al calcular la reserva [holo: duplicaba, con el flag `generation_credits_multiplier` de PostHog]. El cálculo ya lo acepta (`operationCost(..., multiplier = 1)` en `packages/credits/src/amounts.ts`), pero no hay fuente de experimento: la observabilidad propia (doc 17) no incluye experimentos A/B, así que el multiplicador vale siempre 1.

Los montos son `numeric(10,2)` y el ledger guarda centésimas de crédito como
enteros (`amount_hundredths`) para no arrastrar errores de punto flotante.

## Ledger (`packages/credits`)

Operaciones, cada una en **una transacción** con `SELECT … FOR UPDATE` sobre
`credit_balances` del equipo:

| Operación | Efecto |
|---|---|
| `grant(teamId, source, amount, expiresAt)` | Crea el grant, `available += amount`, transacción `grant` |
| `reserve(teamId, operation, units, ref)` | Verifica `available >= costo`, crea la reserva `held`, `available -= costo`, `reserved += costo` |
| `capture(reservationId, actualUnits?)` | Consume de los grants (primero los que vencen antes, FIFO por `expires_at`), `reserved -= costo`; si el costo real es menor, devuelve la diferencia |
| `release(reservationId)` | `reserved -= costo`, `available += costo` |
| `expire()` | Grants vencidos con saldo: `available -= remaining`, transacción `expire` |
| `adjust(teamId, amount, reason, staffId)` | Ajuste manual auditado |

Reglas:
- Idempotencia por `ref` único (`asset:{id}`, `stripe:{invoiceId}`): llamar dos veces no duplica.
- `balance_after` nunca negativo; hay un `CHECK` en `credit_balances`.
- La reconciliación diaria compara la proyección con la suma del ledger y alerta si no cuadra.

## Cuotas

`GET /api/teams/{id}/quotas` [holo]: marcas, miembros y trabajos en paralelo
usados frente al límite. Se validan en el servidor al crear una marca, invitar
o encolar. Al superar el límite se devuelve `QUOTA_EXCEEDED` y la UI muestra el
CTA de upgrade.

## Stripe

**Objetos**: un `Customer` por equipo; `Product` + `Price` por plan y cadencia;
`Product` + `Price` por top-up; un precio por unidad para créditos extra; un
`Coupon` o `Promotion Code` para promociones (por ejemplo Black Friday) y
retención.

**Flujos**:

| Flujo | Implementación |
|---|---|
| Suscribirse | Checkout Session `mode=subscription`, `client_reference_id = teamId` |
| Upgrade (inmediato) | `subscriptions.update` con `proration_behavior=always_invoice` y `payment_behavior=error_if_incomplete` (si el banco rechaza, no cambia nada) |
| Cambio de cadencia o downgrade (al renovar) | Subscription Schedule con fase vigente + fase nueva y `end_behavior=release` [holo: `effective: next_billing`]; el plan agendado queda en `subscriptions.pending_plan_id/pending_cadence` |
| Cancelar | `cancel_at_period_end = true`; se puede retomar antes del fin |
| Pausar | `pause_collection = { behavior: "void", resumes_at }`, con tope de días configurable. Pausada no recibe créditos del plan ni bonus diario; el periodo que venza durante la pausa se cobra al reanudar |
| Reanudar | Si el periodo en curso ya estaba pagado: solo quita la pausa. Si venció uno durante la pausa (su factura se anuló): `billing_cycle_anchor = { type: "now" }` + `proration_behavior=none` + `payment_behavior=error_if_incomplete` cobra el periodo nuevo y recién entonces se otorgan sus créditos; si el banco rechaza, la pausa sigue |
| Reintentar pago | `invoices.pay` sobre una factura abierta del equipo (o Customer Portal) |
| Descuento de retención | Coupon aplicado desde el flujo de cancelación |
| Top-up | Checkout Session `mode=payment` con `metadata.kind = topup` |
| Métodos de pago, datos de facturación, facturas | Customer Portal + `invoices.list` |
| Impuestos | Stripe Tax (precios sin IVA, el IVA se suma en el checkout [holo]) |

**Webhooks** (`/api/webhooks/stripe`, Vercel). Se verifica la firma y se registra
en `stripe_events` antes de procesar; si el evento ya existe se responde 200 sin
hacer nada.

| Evento | Acción |
|---|---|
| `checkout.session.completed` | Topup → `grant(topup)`. Suscripción → vincular `stripe_subscription_id` |
| `customer.subscription.created/updated/deleted/paused/resumed` | Sincronizar `subscriptions` (plan, estado, periodo, cancelación, pausa); limpia el cambio agendado cuando ya se aplicó |
| `subscription_schedule.released/canceled/completed` | Limpiar el cambio de plan agendado solo si el `schedule.id` coincide con `subscriptions.pending_schedule_id` (el aviso tardío de un schedule viejo no borra el downgrade nuevo) |
| `invoice.paid` | Si es renovación o alta: marca `subscriptions.paid_period_start` y `grant(plan, monthly_credits + extra)` con vencimiento al fin del periodo (+ rollover en Scale [holo]); premiar referido si es la primera factura |
| `invoice.payment_failed` | Marcar `past_due`, registrar la factura abierta, notificar y bloquear nuevas generaciones tras el periodo de gracia |
| `invoice.finalized/voided/marked_uncollectible` | Actualizar la factura guardada; el estado nunca retrocede aunque los eventos lleguen desordenados |
| `charge.refunded` | Revertir grants de top-up proporcionales (`adjust`) |

Los créditos de un upgrade (diferencia entre planes, o el tramo completo si cambia
la cadencia y el periodo se reinicia) se otorgan en la propia acción, con un `ref`
idempotente por suscripción, precio y periodo; el webhook de `invoice.paid` no los
duplica. `change-plan` y `resume` corren bajo un advisory lock de Postgres por equipo
(`pg_advisory_xact_lock`, en un pool de conexiones aparte), así que dos cambios
simultáneos se ejecutan en serie y el segundo ve el plan ya cambiado.

**Créditos solo de periodos pagados.** `subscriptions.paid_period_start` guarda el
inicio del último periodo cuyo cobro se confirmó (`invoice.paid` de alta o renovación,
o el cobro de un upgrade con reinicio de ciclo o de una reanudación). El cron del plan
(`grantPlanAllotment`) y el del bonus diario solo otorgan si la suscripción no está
pausada y `paid_period_start = current_period_start` (las pruebas `trialing` no exigen
pago). Así una pausa, que anula la factura de renovación, no regala créditos de un
periodo sin pagar al reanudar. La migración `0015` rellena `paid_period_start` de las
suscripciones activas o en mora no pausadas.

## Acciones de billing en la app

`POST /api/teams/:teamId/billing/:action` (validación zod, errores `AppError`):

| Acción | Roles | Efecto |
|---|---|---|
| `checkout`, `topup`, `portal` | dueño | Devuelven `{ url }` de Stripe |
| `preview-plan-change` | dueño | Estimación del cobro (prorrateo; sin impuestos) |
| `change-plan` | dueño | Upgrade inmediato o downgrade al fin del periodo |
| `cancel-pending-change` | dueño | Descarta el downgrade agendado |
| `cancel` / `reactivate` | dueño | Cancelar al fin del periodo y deshacerlo |
| `pause` / `resume` | dueño | Pausar el cobro (con fecha de reanudación) y reanudar |
| `retry-payment` | dueño y administradores | `invoices.pay` de una factura abierta propia |

`GET /api/teams/:teamId/billing/invoices?before=&limit=` pagina las facturas
(dueño y administradores); `GET .../subscription` omite las facturas a los demás
roles. Un banco que rechaza responde `CONFLICT` con `details.declineCode`; sin
`STRIPE_SECRET_KEY` las acciones responden `PROVIDER_FAILED` y la UI muestra un
aviso y deshabilita los botones. La lógica vive en `lib/billing/subscription-actions.ts`
(Stripe y base inyectados, probada sin red) y los permisos en `lib/billing/permissions.ts`.

**Configuración** (env, opcional): `BILLING_TOPUP_MIN_USD`, `BILLING_TOPUP_MAX_USD`,
`BILLING_TOPUP_STEP_USD`, `BILLING_TOPUP_CREDITS_PER_USD` (monto libre de recarga)
y `BILLING_MAX_PAUSE_DAYS` (por defecto 90). Valores inválidos (no enteros, mínimo
mayor que el máximo, máximo no múltiplo del paso) lanzan un error al leer la configuración de billing.

**Límites conocidos**: la vista previa es una estimación y no incluye impuestos; la
fecha de reanudación de la pausa vive en Stripe (la base guarda solo `paused_at`);
el descuento de retención en la cancelación no está implementado; `reactivate`
envía `cancel_at_period_end=false` y `cancel_at=""` y falla si Stripe sigue cancelando.
La reanudación automática por `resumes_at` ocurre en Stripe sin pasar por la app: no
cobra el periodo vencido durante la pausa (la suscripción queda con periodo sin pagar,
sin créditos, hasta que el equipo pague o reanude desde la app); las suscripciones que
ya estaban pausadas al aplicar la migración `0015` quedan con `paid_period_start` nulo
y se cobran al reanudar.

**Pendientes de la revisión independiente del billing** (no abordados en esta ronda):
hallazgos 2, 5, 7, 8 y 9 de esa revisión. Siguen abiertos y sin descripción en este
documento; consultar el informe de la revisión antes de cerrarlos.

El checkout actual de Chizpa.com (servicios on-demand) sigue funcionando: sus
eventos se distinguen por `metadata.app = "site"` y no tocan créditos.

## Estados de la suscripción y acceso

| Estado | Acceso |
|---|---|
| `active`, `trialing` | Completo |
| `past_due` | Completo durante 3 días; luego solo lectura |
| `paused` | Solo lectura; los créditos existentes no vencen mientras está pausada y no se otorgan nuevos (plan ni bonus) |
| `canceled` (fin de periodo) | Solo lectura; pantalla `/no-subscription` con reactivar |

## Pantallas

Modal "Get credits" (top-ups y custom), Settings → Credits (saldo, grants con
vencimiento, historial), Settings → Account (plan, renovación, descuento,
método de pago, facturas, Manage), `/pricing` con comparador de cadencias y
`/billing/upgrade` (link firmado por email).
