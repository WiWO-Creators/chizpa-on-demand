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

### Costo de proveedor y ledger de Lab

`provider_costs` guarda el costo del proveedor por job junto a los créditos cobrados. Con `provider='lab'` (migración 0021) añade `external_job_id` (job de Lab) y `external_cost_milli` (`chargedMilli`, milésimas de crédito de Lab) con un índice parcial sobre `external_job_id`; son nulas para cualquier otro proveedor. Con ellas la tarea `lab-reconcile` (diaria, 04:15 UTC) compara el ledger de Lab (`GET /usage`) con esta tabla, sin tocar créditos: avisa a observabilidad de fugas (Lab cobró y Chizpa no tiene fila), huérfanos (fila sin cobro en Lab) y diferencias de monto. Detalle y variables en `20-api-lab-para-chizpa.md` §7.6. Es independiente de `reconcile()` de `packages/credits`, que solo cubre la consistencia interna del ledger de Chizpa.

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
| `customer.subscription.created/updated/deleted/paused/resumed` | Sincronizar `subscriptions` (plan, estado, periodo, cancelación, pausa) con la suscripción **vigente** releída de Stripe (no con el objeto del evento, que puede ser viejo si el evento llega desordenado o en un reintento tardío); limpia el cambio agendado cuando ya se aplicó |
| `subscription_schedule.released/canceled/completed` | Limpiar el cambio de plan agendado solo si el `schedule.id` coincide con `subscriptions.pending_schedule_id` (el aviso tardío de un schedule viejo no borra el downgrade nuevo) |
| `invoice.paid` | Si es renovación o alta: marca `subscriptions.paid_period_start` y `grant(plan, monthly_credits + extra)` con vencimiento al fin del periodo (+ rollover en Scale [holo]); premiar referido si es la primera factura |
| `invoice.payment_failed` | Marcar `past_due`, registrar la factura abierta, notificar y bloquear nuevas generaciones tras el periodo de gracia |
| `invoice.finalized/voided/marked_uncollectible` | Actualizar la factura guardada; el estado nunca retrocede aunque los eventos lleguen desordenados |
| `charge.refunded` | Revertir los créditos del cobro, top-up o factura de suscripción (alta/renovación; el cobro se liga a su factura por `invoicePayments`), en proporción a `amount_refunded` acumulado; idempotente (ajuste `refund:<pi>`), con tope en lo otorgado y en el saldo disponible (nunca negativo) |
| `charge.dispute.created/updated/closed/funds_withdrawn/funds_reinstated` | Todos convergen en una rutina que relee la disputa de Stripe y actúa según su estado vigente: abierta o perdida revierte los créditos del cobro (proporcional al monto disputado, ajuste `dispute:<pi>:<id>`); `won`/`warning_closed` restituye lo realmente revertido (grant `dispute-won:<pi>:<id>`). Idempotente y a prueba de orden; reembolsos y disputas del mismo cobro comparten tope (nunca se revierte más de lo otorgado) |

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
envía solo `cancel_at_period_end=false` (o solo `cancel_at=""` si la cancelación tiene
fecha fija: Stripe rechaza ambos juntos) y falla si Stripe sigue cancelando.
Reembolsos (top-ups y suscripciones) y disputas revierten créditos (ver la tabla de eventos). Si
los créditos ya se gastaron, se revierte solo el saldo disponible (no queda negativo) y lo
no recuperado no se cobra después; al ganar una disputa se restituye solo lo revertido.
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

## Prueba contra la sandbox de Stripe

Receta verificada el 2026-12-28 contra una cuenta sandbox (solo claves `sk_test_`,
nunca live). El Stripe CLI no hace falta: los eventos reales se leen de la API y se
reenvían firmados al webhook local.

1. **Entorno.** `STRIPE_SECRET_KEY=sk_test_…` en `apps/app/.env.local` y
   `npm run stripe:sync -w @chizpa/app` (crea productos y precios en la sandbox y
   rellena `plan_prices` / `topup_products`). Arranca `next dev` con un `whsec_…`
   inventado solo en el entorno del proceso (`STRIPE_WEBHOOK_SECRET`),
   `REQUIRE_EMAIL_VERIFICATION=false` y `SOCIAL_PROVIDER`, `ADS_PROVIDER`,
   `SITE_OAUTH_PROVIDER` en `fake`.
2. **Stripe Tax.** El checkout usa `automatic_tax`: la cuenta necesita dirección de la
   sede, `defaults.tax_behavior = exclusive` y un `defaults.tax_code` (p. ej.
   `txcd_10103000`, SaaS uso empresarial). Se puede fijar con
   `stripe.tax.settings.update(...)` o en Dashboard → Settings → Tax; sin esto el
   checkout responde 500 («head office address» / «tax code»).
3. **Usuario y equipo.** `POST /api/auth/sign-up/email` y `POST /api/brands` (crea el
   equipo con 25 créditos de prueba); el `teamId` sale de `member.organization_id`.
4. **Pagos.** Las acciones `checkout` y `topup` (`POST /api/teams/:id/billing/...`)
   devuelven la URL de Checkout. En la página hospedada: tarjeta `4242 4242 4242 4242`
   (ok), `4000 0000 0000 9995` (fondos insuficientes, queda en la página sin cobro) y
   `4000 0000 0000 0341` (se adjunta y falla al cobrar). El formulario vive en iframes
   (`elements-inner-habanero`); con IP chilena Checkout ofrece CLP (precios adaptables):
   elegir USD para que el cobro coincida con el catálogo. Una dirección de EE. UU.
   (calle, ciudad, estado, ZIP) evita errores de impuestos.
5. **Webhooks.** `stripe.events.list({ created: { gte } })` devuelve los eventos reales
   en orden inverso; reenviarlos a `POST /api/webhooks/stripe` con la cabecera de
   `stripe.webhooks.generateTestHeaderString({ payload, secret })`. Comprobar en la base
   `subscriptions`, `credit_grants`, `credit_transactions`, `invoices` y `stripe_events`.
6. **Renovaciones y fallos.** Un cliente con **test clock** y la tarjeta de prueba
   `pm_card_chargeCustomerFail` (equivale a `…0341`) permite avanzar el reloj
   (`testHelpers.testClocks.advance`), ver `invoice.payment_failed` → `past_due` sin
   créditos nuevos, y recuperar con otra tarjeta y la acción `retry-payment`
   (recibe el `id` interno de `invoices`, no el `in_…`). Para ligar el cliente al equipo:
   `organization.stripe_customer_id` y `metadata.teamId` + `metadata.app = platform`
   en la suscripción.
7. **Reembolsos.** `stripe.refunds.create({ charge, amount })` y reenviar
   `charge.refunded`.

Resultado de la corrida (suscripción Starter mensual, top-up de 110 créditos, upgrade
a Scale y Agency, downgrade agendado y aplicado en la renovación, cancelar/reactivar,
pausar/reanudar, portal, pago fallido y recuperado, reembolso parcial y total):
créditos otorgados una sola vez en todos los casos; reenviar el mismo evento responde
`{ duplicate: true }`; reenviar `invoice.paid` con otro id de evento no duplica el
`grant` (el `ref` del grant es idempotente); firma inválida, ausente o con marca de
tiempo vieja responden 400; un fallo al procesar responde 500 y libera el evento.
Bugs encontrados y corregidos: `reactivate` enviaba `cancel_at_period_end` y
`cancel_at` juntos (Stripe responde error y la acción daba 502), y un
`customer.subscription.updated` reintentado tarde podía devolver una suscripción
recuperada a `past_due`.

## Cuenta Stripe y runbook de producción

Desde 2026-12-28 el entorno de desarrollo usa la **sandbox de la cuenta Meetwiwo**
(`acct_1OXUWHCi0FoT8PQv`, modo test). La cuenta live es la misma: pasar a producción
no exige otra verificación, solo claves, catálogo y webhook live. La sandbox anterior
(`acct_1UrasPHhzrm2nq4p`) quedó sin uso; las filas locales con `stripe_customer_id` de
esa cuenta no existen en la nueva y hay que recrearlas.

Estado de la sandbox Meetwiwo: catálogo creado con `stripe:sync --apply`; Stripe Tax con
`tax_behavior = exclusive` y `tax_code = txcd_10103000` (la sede ya estaba definida);
configuración por defecto del Customer Portal (historial de facturas, método de pago,
datos del cliente y cancelación al fin del periodo).

Runbook al activar live (solo el dueño ejecuta los pasos que usan claves live):

1. Dashboard live de Meetwiwo: resolver la tarea «información adicional» pendiente.
2. `sk_live_…` solo en los secrets del entorno de producción, nunca en archivos del repo.
3. `stripe:sync --apply --live` con esa clave y la `DATABASE_URL` de producción.
4. Stripe Tax en live: sede (US), `tax_behavior = exclusive`, `tax_code = txcd_10103000`.
5. Customer Portal live: repetir la configuración de la sandbox.
6. Webhook live: Dashboard → Developers → Webhooks → `https://<dominio>/api/webhooks/stripe`
   con los eventos listados arriba; su `whsec_…` va a `STRIPE_WEBHOOK_SECRET`.
7. Decidir `adaptive_pricing` (precios locales en el checkout) antes de abrir ventas.
8. Cobro real pequeño con una tarjeta propia y reembolso total; comprobar créditos
   otorgados y revertidos y la factura.

## Pendiente para producción

- Crear el endpoint de webhook en Dashboard → Developers → Webhooks con la URL pública
  `https://<dominio>/api/webhooks/stripe` y los eventos de la tabla de arriba (más
  `checkout.session.async_payment_succeeded` y `customer.subscription.*`); copiar su
  `whsec_…` real a `STRIPE_WEBHOOK_SECRET` (el de la sandbox no sirve). Si el
  catálogo del sitio comparte cuenta, el endpoint recibe también sus eventos
  (se ignoran por `metadata.app`).
- Sincronizar el catálogo con la clave live (`stripe:sync`) y configurar Stripe Tax
  (sede, comportamiento y código por defecto) y el Customer Portal en modo live.
- Activar el cupón de retención en el flujo de cancelación (hoy no implementado).
- Añadir `charge.refunded` y los `charge.dispute.*` a los eventos del endpoint live.
- Un reembolso total de una suscripción no la cancela ni frena los tramos mensuales
  futuros de un plan trimestral/anual: cancelar la suscripción en Stripe.
- Verificar el comportamiento con tarjetas 3DS (`4000 0025 0000 3155`), que no se
  probó en la sandbox.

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
