---
title: Pruebas de carga y backups
fecha: 2026-11-23
---

# 16. Pruebas de carga y backups

Fase 8, parte operativa: cuánto aguanta el sistema, qué se rompe primero y cómo se respalda y restaura. Los runbooks que usan estas cifras están en `docs/plataforma/runbooks/`.

## Cómo reproducir

Requisitos: servicios locales (`scripts/dev-services.sh up`, Postgres, Redis y SeaweedFS con podman) y `apps/worker/.env.local` o `apps/agent/.env.local` con las conexiones. Todo se ejecuta desde la raíz.

| Comando | Qué hace |
|---|---|
| `npx tsx scripts/load/credits.ts` | Libro de créditos bajo concurrencia, directo contra la base |
| `npx tsx scripts/load/queues.ts [--reset] [--quick]` | BullMQ crudo, vaciado mixto con el worker real, idempotencia, fallos y `kill -9` |
| `npx tsx scripts/load/agent.ts [--reset] [--quick]` | Agente real por SSE (chat, imagen, mismo hilo, agotamiento de saldo, límite de mensajes) |
| `npx tsx scripts/backup/backup.ts ...` / `restore.ts ...` | Backup y restauración (ver `runbooks/restaurar-backup.md`) |

Garantías de seguridad de las pruebas de carga:

- Siempre `AI_PROVIDER=fake`; los procesos hijos reciben una lista blanca de variables, así que no heredan claves reales.
- Aíslan sus datos: base `chizpa_load`, Redis db 7, bucket `chizpa-load`, `AGENT_JWT_SECRET` aleatorio. `flushLoadRedis` se niega a vaciar la db 0.
- Resultados en `scripts/load/results/{credits,agent,queues}.json` (incluyen entorno y carga del equipo).
- El agente arranca con el límite de mensajes desactivado para medir capacidad; un escenario aparte lo prueba con los valores de producción.

## Advertencia sobre las cifras

Se midió en una máquina compartida con otras tareas: 6 núcleos, 10 GB de RAM, WSL2, **carga media de 8 a 15** durante las mediciones (cada resultado la registra en `environment.loadAverageAtEnd`). Postgres, Redis, S3, agente, worker y el generador de carga corren todos en la misma máquina. Las cifras absolutas son conservadoras y sirven sobre todo para comparar escenarios y encontrar el orden de magnitud. En una ejecución anterior, menos cargada, el agente sostuvo ~20-24 turnos/s hasta 100 simultáneos con p50 ~4 s a 100 simultáneos; la última ejecución (abajo) dio la mitad a partir de 50 simultáneos. Repetir en el VPS real antes de fijar objetivos.

El modelo es falso: el chat emite 15 ms por fragmento y la imagen es un PNG generado con `sharp`. Mide el agente, las colas, la base y el libro de créditos, **no** la latencia ni los límites de los proveedores reales.

## Resultados

### Créditos (libro de reservas)

Todas las comprobaciones pasan.

| Prueba | Resultado |
|---|---|
| 200 reservas con la misma referencia | 1 sola reserva, saldo descontado una vez |
| 100 reservas con saldo para 40 | 40 aceptadas, 60 rechazadas (`CREDITS_INSUFFICIENT`), saldo 0 |
| 200 capturas (5 por reserva) | descuenta una vez por reserva |
| Captura y liberación simultáneas de la misma reserva | un ganador por reserva, el otro recibe conflicto; saldo = lo liberado |
| `reconcile` tras cada fase | siempre consistente |

Rendimiento (ciclo reservar-capturar, 20 workers): un solo equipo ~44 ciclos/s (p50 447 ms, p95 1056 ms; el `FOR UPDATE` sobre su saldo serializa); 10 equipos ~211 ciclos/s (p50 85 ms, p95 159 ms). Un equipo caliente es el cuello de botella natural, pero 44 ciclos/s por equipo supera de lejos lo que un equipo puede pedir.

### Agente (SSE, modelo falso, 1 proceso)

| Simultáneos | Turnos | OK | Turnos/s | TTFB p50 / p95 | `done` p50 / p95 (ms) | CPU agente | RSS pico |
|---|---|---|---|---|---|---|---|
| 1 | 40 | 40 | 2,2 | 36 / 196 ms | 347 / 1022 | 22 % | 332 MB |
| 10 | 40 | 40 | 9,7 | 97 / 189 ms | 891 / 1386 | 57 % | 361 MB |
| 25 | 100 | 100 | 22,2 | 106 / 149 ms | 1003 / 1243 | 85 % | 451 MB |
| 50 | 200 | 200 | 11,4 | 348 / 874 ms | 4091 / 4758 | 66 % | 548 MB |
| 100 | 400 | 400 | 9,7 | 876 / 1365 ms | 9888 / 10944 | 51 % | 961 MB |
| 200 | 800 | 800 | 10,9 | 1641 / 3535 ms | 16644 / 21225 | 58 % | 1435 MB |

Cero errores en todos los niveles. Imágenes por chat (turno + worker, hasta que el asset queda `ready`): con 10 simultáneos p50 1,6 s y p95 2,1 s; con 40, p50 6,6 s y p95 8,9 s (~5,5 imágenes/s con un worker).

Lectura:

- Hasta ~25 turnos simultáneos el agente escala (22 turnos/s al 85 % de un núcleo). Más allá, el rendimiento no sube y la latencia crece de forma proporcional al número de turnos en espera.
- A partir de 50 simultáneos el agente no está al 100 % de CPU y aun así rinde la mitad: el cuello no es el procesamiento del agente. Sospechosos, sin aislar: el pool de 10 conexiones a Postgres por proceso, la competencia con el resto de procesos en la máquina cargada y el crecimiento de memoria. Hay que repetirlo en el VPS.
- Memoria: ~330 MB en reposo y ~5,5 MB adicionales por turno abierto.

Integridad bajo carga (todo pasó):

- Mismo hilo, 20 mensajes simultáneos: 1 aceptado, 19 con 409; se cobraron solo 2 créditos (hilo inicial y el mensaje aceptado).
- Saldo para 20 turnos y 60 hilos simultáneos: exactamente 20 turnos cobrados, los otros 40 reciben el widget de recarga, saldo final 0 y nada reservado.
- Saldo para 10 imágenes y 30 pedidos simultáneos: nunca se gasta más del saldo; imágenes listas = capturas de `chat_image`; sin reservas `held`.
- Límite de mensajes con la configuración de producción (20/min por usuario): de 30 simultáneos de un usuario, 20 aceptados y 10 con 429; solo se cobraron los 20 aceptados.
- `reconcile` consistente después de todos los escenarios.

### Colas (BullMQ y worker real)

| Prueba | Resultado |
|---|---|
| BullMQ crudo, 10 000 jobs vacíos | encolar 7 500-11 900/s; procesar 1 900-4 000/s según concurrencia (1/8/32); espera p95 2,7-5,1 s; ~730 bytes de Redis por job en cola |
| Vaciado mixto: 300 imágenes + 150 correos | 26,4 jobs/s con un worker (245 % de CPU, pico 565 MB): imagen espera p50 9,3 s y p95 15,7 s, ejecuta p50 375 ms y p95 902 ms. 450 de 450 cobradas una vez |
| Idempotencia | 50 `add()` con el mismo `jobId` dan 1 job; dos jobs del mismo asset cobran una vez |
| Fallos | 20 trabajos que fallan: 20 reservas liberadas, ninguna cobrada, saldo intacto; los 10 correos con error quedan `failed` |
| `kill -9` del worker con 8 jobs activos | otro worker los recupera: 150 de 150 `ready`, 150 cobros, saldo exacto; tarda ~45 s (vencimiento del lock) |

El generador de imagen falso es de CPU (sharp): en producción, con un proveedor remoto, el límite real será la concurrencia configurada (8) y el tiempo del proveedor, no la CPU.

## Límites detectados

1. **Un agente: ~20 turnos/s** y crecimiento de memoria con los streams abiertos. Con 200 turnos simultáneos de modelo falso ya usa 1,4 GB.
2. **Sin imparcialidad por equipo.** La concurrencia es por cola y por proceso (imagen 8, texto 10, video 3) y la cola es FIFO: un equipo con 300 imágenes retrasa a los demás. El `plans.max_parallel_jobs` del doc 07 no existe en el código.
3. **Recuperación tras la caída de un worker: ~45 s** (lock de 30 s más el chequeo de jobs estancados). Ningún job se pierde ni se cobra dos veces, pero la espera es visible.
4. **Equipo caliente en el libro de créditos:** ~44 ciclos/s por equipo (serialización por `FOR UPDATE`). No es un problema práctico.
5. **Pool de base de datos: 10 conexiones por proceso de agente.** Con N instancias, 10 x N conexiones contra Postgres; con Neon, usar el endpoint pooled para la app y el agente, pero conexión directa para `pg_dump`.
6. **Redis: ~730 bytes por job encolado** con `noeviction`: un millón de jobs en cola son ~0,7 GB. Los completados conservados (100-1 000 por cola) pesan poco.
7. Un `kill -9` del agente deja el candado del hilo hasta 120 s.

## Recomendaciones de tamaño (a validar en el VPS)

Estimaciones a partir de lo medido; no son garantías.

- **Agente:** 2 instancias (cluster) en un VPS de 4 vCPU y 8 GB. Cada instancia: unas decenas de turnos simultáneos reales; presupuestar ~6 MB por turno abierto además de ~350 MB base, y fijar `--max-old-space-size` ~1,5 GB para que una avalancha reinicie en vez de agotar el VPS. Los turnos reales con un LLM duran segundos y mantienen la conexión: el límite será memoria y sockets, no CPU. Nginx con `proxy_buffering off` y `proxy_read_timeout` alto (doc 12).
- **Worker:** 1 proceso por cada grupo de colas (doc 12) para empezar; si la espera de `generate.*` supera ~30 s de forma sostenida, agregar un proceso (se multiplica la concurrencia, el trabajo es idempotente). Con un proveedor de imágenes de ~20 s por imagen, 8 de concurrencia rinden unas 24 imágenes/min por proceso (estimación): dimensionar según el pico esperado de pedidos de imagen.
- **Postgres (Neon):** 10 conexiones por instancia de agente, más las del worker y la app; usar el endpoint pooled para ellas y directo solo para migraciones y backups.
- **Redis:** 1 GB basta para decenas de miles de jobs; `maxmemory` ~70 % de la RAM, AOF activo y `noeviction`.
- **Límites de uso:** los 20 mensajes/min por usuario y 60/min por equipo (por defecto) cubren con holgura el uso humano; subirlos solo con la capacidad de arriba.
- **Alertas sugeridas:** espera p95 de `generate.image` > 30 s, `failed` creciendo, RSS del agente > 70 % del límite, `held` vencidas > 0 tras 10 min, reconciliación descuadrada.

## Backups: resultado del ciclo real

Ciclo ejecutado en local sobre la base `chizpa_load` (62 tablas, 12 019 filas, dump de 0,61 MB) y un bucket de 3 558 objetos:

| Paso | Resultado |
|---|---|
| Backup 1 (`--checksums`) | dump 830 ms; espejo del bucket 10,8 s (3 558 objetos nuevos) |
| Backup 2 (incremental) | dump 823 ms; espejo 1,0 s (0 objetos nuevos, 3 558 ya copiados) |
| Restauración a base nueva `chizpa_restore` y bucket nuevo `chizpa-restore` | `pg_restore` 1,1 s; 62 tablas, 12 019 filas, **0 diferencias** con el manifiesto (conteos y md5 por tabla); bucket: 3 558 objetos, 0 diferencias |
| Comprobación independiente | conteo por `psql` (dentro del contenedor) de las 57 tablas del esquema `public` en origen y destino: idénticos |
| Negativos | restaurar sobre una base existente: rechazado. Bucket destino igual al de origen: rechazado antes de crear la base. Manifiesto adulterado (+1 fila): `VERIFICACION FALLIDA`, código 2 |

Diseño: `pg_dump --format=custom` con `--snapshot` exportado, de modo que dump y conteos describen el mismo instante aunque haya escrituras; espejo incremental por clave, tamaño y ETag; las contraseñas viajan por variable de entorno, no por argumentos.

No verificado: el backup con escrituras concurrentes en curso (el diseño con snapshot lo cubre, pero no se ejecutó una prueba con escritores), y el rendimiento con volúmenes de producción (GB de dump y bucket). El script no cifra los backups ni los copia fuera de la máquina: eso es responsabilidad del destino y del cron.

## Discrepancias entre el doc 12 y el código

- Estado al medir esta fase; corregido después en la rama `feat/plataforma-infra`: ahora hay `/healthz` en agente y worker (base, Redis y ffmpeg), `ecosystem.config.cjs`, `deploy/nginx/`, `deploy/README.md` y `.github/workflows/ci.yml` (solo `npm run check`). Sigue sin existir Bull Board ni `worker-api`.
- Health check (al medir): el código tenía `GET /health` solo en el agente (no comprueba base ni Redis) y el worker no tenía HTTP.
- Clave de cifrado: el doc nombraba `INTEGRATIONS_ENC_KEY` (ya corregido en los docs); el código usa `CREDENTIALS_ENCRYPTION_KEY` (v1) y `CREDENTIALS_ENCRYPTION_KEY_V<n>` / `_CURRENT`. Existe `reencryptSecret` y el script `scripts/rotate-credentials/reencrypt.ts` (ver `runbooks/rotacion-de-secretos.md`).
- Límite por equipo `plans.max_parallel_jobs` (doc 07): no existe.
- Sentry y PostHog: no hay dependencias ni llamadas en `apps/` ni `packages/`; los reemplaza `@chizpa/observability` (doc 17), y los docs 03, 04, 08 y 11 ya lo reflejan.
- Cambios recientes ajenos a esta fase que afectan lo medido: el agente ahora aplica límites de mensajes por usuario y equipo (rutas de turno responden 429); las pruebas de carga los desactivan salvo en su escenario propio.
