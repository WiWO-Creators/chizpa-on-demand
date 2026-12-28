---
title: Runbook - Proveedor de IA caído
fecha: 2026-11-23
---

# Proveedor de IA caído

Qué hace el código cuando un proveedor falla (`apps/agent/src/agent/run-turn.ts`, `apps/worker/src/main.ts`, `packages/ai/src/config.ts`).

## Chat del agente

- Modelos en orden: `AGENT_MODELS` (lista separada por comas, si existe) o, si no, `AGENT_MODEL` (por defecto `xai:grok-4.7`) y `AGENT_FALLBACK_MODEL` (por defecto `openai:gpt-6.2-sol`, se omite si falta su clave). Formato `proveedor:modelo`, con proveedor `xai`, `openai`, `google`, `anthropic` u `openai-compatible`; cualquier otro valor, o la clave faltante del modelo primario, lanza error al arrancar.
- Si el primario falla **antes de emitir nada**, el turno se reintenta con el fallback. Si ya había emitido texto o una herramienta (`produced`), no se cambia de modelo para no duplicar salida: el turno falla.
- Si fallan todos, el usuario ve el evento `error` con código `PROVIDER_FAILED` (`retryable: true`) y los créditos reservados del turno se **liberan**: no se cobra un turno fallido.
- Un caído parcial (lento, no error) no activa el fallback: el turno tarda. Cambiar el modelo primario por configuración es la medida.

## Generación (worker)

- `generate.image` y `generate.text`: 2 intentos con backoff exponencial de 5 s. En el último intento fallido, `failGeneration` marca el asset `failed` (con el mensaje truncado) y **libera la reserva**; el usuario ve el asset como fallido y no pierde créditos.
- `generate.video`: 1 intento (sin reintento); mismo cierre y liberación.
- `brand.research`: 2 intentos; `ads`: 1, sin reintento automático.
- Los assets quedan idempotentes: reintentar un job de un asset ya `ready` solo captura la reserva una vez.

## Pasos

1. **Confirmar** que es el proveedor: logs del worker `falló la generación` con `lastAttempt` y el error; en el agente, errores del modelo. Revisar la página de estado del proveedor y la cuota/saldo de la cuenta (un 401/402/429 sostenido suele ser clave o cuota, no caída).
2. **Si es el modelo del chat**: poner en `AGENT_MODEL` el modelo alternativo (por ejemplo `openai:...`) o ajustar `AGENT_FALLBACK_MODEL`; reiniciar el agente. Hace falta la clave del otro proveedor cargada (`XAI_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `ANTHROPIC_API_KEY` u `OPENAI_COMPATIBLE_*`).
3. **Si es texto o imagen del worker**: cambiar `TEXT_MODEL` o `IMAGE_MODEL` (misma sintaxis) y reiniciar el worker. Para video el proveedor es fal: `FAL_KEY` y los `VIDEO_*_MODEL`; no hay alternativo configurado por defecto.
4. **Mientras dure**: los jobs fallan, se liberan los créditos y los assets quedan `failed`. Si la caída es larga, avisar a los usuarios; no hay cola de espera hasta que el proveedor vuelva (los jobs agotan sus 2 intentos en segundos).
5. **Al volver**: no hay reintento masivo automático. Los usuarios regeneran desde la app. Si se quiere reintentar por lote, hacerlo por cola y con concurrencia baja para no disparar los límites del proveedor.
6. **Verificar**: `reconcile` de créditos (sin `held` colgadas, `ledgerSum` = saldo) y que la proporción de `failed` en `generate.*` vuelve a la normalidad.

## Comprobaciones de seguridad

- En producción, el log `worker listo` debe mostrar `ai: "real"`. `AI_PROVIDER=fake` es solo para pruebas y carga: entrega salidas falsas sin gasto de proveedor.
- Las pruebas de carga (`scripts/load/*`) fuerzan `AI_PROVIDER=fake` en los procesos hijos con una lista blanca de variables; nunca heredan claves reales.
