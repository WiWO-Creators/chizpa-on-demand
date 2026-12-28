---
title: Runbook - Colas atascadas o Redis lleno
fecha: 2026-11-23
---

# Colas atascadas o Redis lleno

Colas (`packages/jobs/src/index.ts`) con su concurrencia por proceso y reintentos:

| Cola | Concurrencia | Intentos | Notas |
|---|---|---|---|
| `generate.image` | 8 | 2 (backoff exp. 5 s) | `jobId = asset-{id}` |
| `generate.text` | 10 | 2 | |
| `generate.video` | 3 | 1 | `lockDuration` 120 s |
| `maintenance` | 1 | 1 | `release-stale` cada 5 min, `expire-grants` 15 min, `plan-credits` 07:00, `purge-trash` 03:30, `purge-observability` 03:40 |
| `export.zip` | 2 | 2 | |
| `brand.research` | 2 | 2 | |
| `publishing.tick` | 2 | 1 | la siguiente pasada retoma lo pendiente |
| `agent.scheduler` | 1 | 1 | |
| `ads` | 2 | 1 | el lanzamiento no se reintenta solo |

La concurrencia es por proceso del worker: dos procesos duplican la capacidad. No hay límite por equipo (`plans.max_parallel_jobs` del doc 07 no existe en el código): un equipo con mucho trabajo ocupa las 8 plazas de imagen.

## Síntomas

- Assets en `pending`/`processing` que no avanzan, hilos con tareas "cargando" eternas.
- Espera de `generate.*` creciente. Medido con fake: 300 imágenes en cola esperan p95 ~16 s con un worker (doc 16).
- Errores `OOM command not allowed` o `MISCONF` en los logs del agente o del worker (Redis lleno).

## Diagnóstico

No hay Bull Board ni API del worker: se inspecciona Redis directamente. `redis-cli` en el VPS (Redis solo escucha en 127.0.0.1):

1. Redis vivo y memoria: `redis-cli ping`, `redis-cli info memory` (`used_memory_human`, `maxmemory`), `redis-cli config get maxmemory-policy` (debe ser `noeviction`: con otra política Redis borraría jobs en silencio).
2. Conteos por cola (prefijo `bull:<cola>:`): `LLEN bull:generate.image:wait`, `LLEN bull:generate.image:active`, `ZCARD bull:generate.image:delayed`, `ZCARD bull:generate.image:failed`.
3. ¿Worker vivo? Proceso y logs: debe haber `worker listo` y, cada 5 min, `mantenimiento`. Si el proceso no existe, es el caso "worker caído".
4. Jobs `active` huérfanos tras una caída: BullMQ los recupera solo cuando vence el lock (~30 s). Medido: tras `kill -9` a un worker con 8 jobs activos, todo quedó `ready` y cobrado una sola vez en ~45 s (doc 16). No hay que hacer nada salvo esperar.
5. Reservas colgadas en la base: `credit_reservations` con `status = 'held'` y `expires_at` pasado. `release-stale` las libera cada 5 min (TTL de 30 min).

## Acciones

**Worker caído o lento**: reiniciar (SIGTERM; espera a los jobs activos). Con backlog grande, levantar un segundo proceso del worker: es seguro, BullMQ reparte y los jobs son idempotentes (`jobId` por asset, captura idempotente por reserva; verificado con 50 `add()` del mismo id y con kill -9).

**Cola con muchos `failed`**: causa casi siempre el proveedor (ver `proveedor-ia-caido.md`). Cada fallo definitivo ya marcó el asset `failed` y liberó los créditos (`failGeneration`); no hay que devolver nada a mano. Los `failed` conservados (5 000 en imagen/texto) no estorban.

**Redis lleno** (`used_memory` cerca de `maxmemory`):
1. Medido: ~730 bytes por job encolado, así que un millón de jobs son ~0,7 GB. Si la memoria está llena con un volumen normal, buscar la causa (cola que no se consume, `delayed` enorme) antes de subir `maxmemory`.
2. Subir `maxmemory` o la RAM del VPS: lo más seguro.
3. Si hay que liberar ya: borrar jobs `failed` y `completed` de las colas (`removeOnComplete`/`removeOnFail` ya los acotan a 100-5 000). Nunca `FLUSHALL`: borraría trabajo pagado en cola.
4. Si se pierde la cola de todos modos: los assets en `pending` quedan sin job; sus reservas `held` se liberan solas a los 30 min y el usuario recupera los créditos (puede reintentar). Las publicaciones programadas viven en la base y el tick de `publishing.tick` retoma lo pendiente en cada pasada (según el comentario de `JOB_DEFAULTS`); no se verificó con una pérdida real de Redis.

**Cola con jobs que fallan siempre** (job veneno): inspeccionar el error del job fallido, corregir la causa y reintentar. Los jobs `ads` y `publishing.tick` no se reintentan solos.

## Después

- Ejecutar el chequeo de invariantes de créditos (`reconcile` de `@chizpa/credits`) sobre los equipos afectados: `ledgerSum` = saldo disponible y sin reservas `held` vencidas.
- Anotar causa y duración. Si fue falta de capacidad, ver recomendaciones de tamaño en el doc 16.
