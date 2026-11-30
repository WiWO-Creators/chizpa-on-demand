---
title: Runbook - Agente caído o lento
fecha: 2026-11-23
---

# Agente caído o lento

El agente (`apps/agent`) es un proceso Fastify con SSE. Cada turno: valida JWT (HS256, audiencia `chizpa-agent`, 5 min), comprueba membresía en la base, aplica límites de mensajes, toma el candado Redis `thread:{id}:lock`, reserva créditos y transmite el turno.

## Detectar

- `GET /healthz` comprueba base, Redis y ffmpeg con timeout corto: 200 si todo responde, 503 con el nombre de los checks en `fail` (sin detalles de error). Es el que usa el monitor externo.
- `GET /health` responde `{ ok: true, streams, runs }`. `streams` y `runs` son los turnos y suscripciones abiertos en ese proceso. No comprueba base ni Redis: un `ok` no garantiza que los turnos funcionen.
- Prueba funcional real: abrir un hilo desde la app o un `POST /v1/brands/{id}/threads` con un token válido y ver `done`.
- Errores típicos que ve el usuario (evento SSE `error`):
  - `PROVIDER_FAILED` (retryable): el modelo falló y el fallback también; los créditos del turno se liberaron.
  - HTTP 401: token inválido o vencido (`AGENT_JWT_SECRET` distinto entre app y agente).
  - HTTP 403: el usuario ya no es miembro del equipo o la marca no es del equipo.
  - HTTP 409: ya hay un turno corriendo en ese hilo (candado). Es normal con doble clic.
  - HTTP 429: límite de mensajes (20/min por usuario y 60/min por equipo por defecto; variables `AGENT_MESSAGES_PER_MINUTE_USER` y `_TEAM`). Se cuenta antes de cobrar: un 429 no cobra.

## Diagnóstico

1. ¿Proceso vivo? `pm2 status` o el gestor que se use; logs pino JSON.
2. ¿Caído por memoria? El consumo crece con los streams abiertos: medido ~340 MB en reposo y ~1,4 GB con 200 turnos simultáneos (~5,5 MB por turno abierto). Si se acerca al tope del VPS, reiniciar y limitar conexiones (ver doc 16).
3. ¿Lento? Medido con modelo falso en una máquina compartida de 6 núcleos: un proceso sostiene ~20 turnos/s a ~85 % de un núcleo; por encima, la latencia crece de forma lineal con la cola (a 100 turnos simultáneos, p50 ~4-10 s). Si la CPU del proceso está al 100 %, falta capacidad: segunda instancia.
4. Dependencias: Postgres (pool de 10 conexiones por proceso: si hay timeouts de conexión, revisar `pg_stat_activity` y el límite del proveedor) y Redis (`redis-cli ping`).
5. ¿Proveedor de IA lento? Los turnos tardan pero el proceso está sano: ver `proveedor-ia-caido.md`.

## Acciones

- **Proceso caído**: reiniciar. En un reinicio ordenado (SIGTERM) los turnos en curso se detienen (un turno detenido se cobra, igual que un "stop" del usuario) y el usuario puede pedir "Continuar" (acción `chizpa.continue_stopped_response`); `POST /v1/threads/{id}/resume` con `afterSeq` solo reengancha el stream de un turno vivo. Si fue un `kill -9`, el turno queda sin terminar. Las reservas de créditos de turnos huérfanos se liberan solas a los 30 min (`release-stale`).
- **Candados pegados**: `thread:{id}:lock` expira a los 120 s (el agente lo renueva mientras el turno vive), así que tras un `kill -9` el hilo vuelve a aceptar mensajes en ≤2 min. Si un hilo da 409 sin turno corriendo, esperar la expiración o borrar esa clave en Redis solo con el agente detenido o tras confirmar que no hay `run` activo en ese hilo.
- **Saturación**: levantar una segunda instancia (modo cluster/PM2). Es seguro: el candado es de Redis, no del proceso, y el límite de mensajes también.
- **Un usuario abusa**: ya lo contienen los límites por usuario y equipo; bajar `AGENT_MESSAGES_PER_MINUTE_*` y reiniciar si hace falta.
- **Sin capacidad de crédito/DB**: no hay degradación elegante; el agente responde errores. Priorizar la base.

## Verificación de que no se cobró de más

Tras un incidente, ejecutar `reconcile` de `@chizpa/credits` en los equipos afectados: `ledgerSum` igual al saldo disponible y sin reservas `held` vencidas. Las pruebas de carga (`scripts/load/agent.ts`) comprueban esta invariante bajo concurrencia, agotamiento de saldo y mensajes simultáneos al mismo hilo.
