---
title: Runbook - Incidente de seguridad
fecha: 2026-11-23
---

# Incidente de seguridad

Cubre sospecha de filtración de secretos, acceso indebido a una cuenta o equipo, abuso del agente y compromiso del VPS. Complementa `docs/plataforma/11-seguridad.md`.

## 1. Contener (primeros 15 minutos)

Elegir solo lo necesario; cada medida tiene costo para los usuarios.

| Situación | Medida | Efecto |
|---|---|---|
| Un usuario abusa o está comprometido | Marcar `user.banned = true` (columna `banned`, con `ban_reason`/`ban_expires`) o desde el área de staff de la app (`/staff`) | Sin acceso a la app |
| Sesiones robadas | Borrar sus filas de la tabla `session`; para todos, rotar `BETTER_AUTH_SECRET` | Fuerza nuevo inicio de sesión |
| Tokens del agente sospechosos | Rotar `AGENT_JWT_SECRET` en app y agente a la vez | Los tokens (30 min) dejan de valer |
| Abuso de turnos o gasto | Bajar `AGENT_MESSAGES_PER_MINUTE_USER` / `_TEAM` y reiniciar el agente; el límite devuelve 429 sin cobrar | Frena el consumo |
| Gasto de IA descontrolado | Revocar la clave del proveedor (`XAI_API_KEY`, `OPENAI_API_KEY`, `FAL_KEY`) | Los turnos y jobs fallan y liberan créditos (ver `proveedor-ia-caido.md`) |
| Integraciones comprometidas | Revocar los tokens en el proveedor (Zernio, Meta, WordPress/Shopify) y rotar la clave de cifrado | Ver `rotacion-de-secretos.md` |
| VPS comprometido | Aislar (ufw solo SSH desde tu IP), tomar imagen/volcado para análisis, reconstruir desde cero | Servicios de agente y worker caídos |

El soporte puede entrar como un usuario (impersonación del staff): el token lleva `imp: true`, y el agente prohíbe en esas sesiones aprobar acciones, lanzar anuncios y borrar hilos. Si se sospecha mal uso del staff, revisar la tabla `impersonation_log` (`staff_user_id`, `target_user_id`, `reason`).

## 2. Preservar evidencia

- Copiar los logs (pino JSON) del VPS y de Vercel antes de rotar o reiniciar: reiniciar no los borra, pero la rotación de logs sí con el tiempo.
- Backup puntual: `npx tsx scripts/backup/backup.ts --out <dir> --checksums` (snapshot consistente con el manifiesto de filas). Sirve para comparar después.
- No borrar filas sospechosas: marcarlas.

## 3. Investigar

- Autenticación y membresía: tablas `session`, `member`, `user` (altas recientes, roles `owner/admin`).
- Cambios de integraciones: `integration_accounts` y `seo_connections` (fechas de actualización).
- Movimiento de créditos: el libro de créditos por equipo y `reconcile` de `@chizpa/credits` (cualquier descuadre es una señal).
- Webhooks: las firmas se verifican (HMAC con `timingSafeEqual`); un cambio de secreto del webhook de Stripe o Zernio no se hace sin que se note.
- Egreso de media: el bucket de assets; revisar accesos inusuales en el panel de R2.

## 4. Erradicar y recuperar

1. Rotar todo lo expuesto (`rotacion-de-secretos.md`), incluida la clave de cifrado si hubo acceso a la base o al entorno.
2. Si hay datos alterados, restaurar a una base nueva y comparar (`restaurar-backup.md`); Neon PITR permite elegir el instante anterior al incidente.
3. Cerrar la vía: dependencia, endpoint, llave filtrada. Agregar una prueba si es un bug.
4. Reabrir los servicios en este orden: base, Redis, worker, agente, app.
5. Verificar créditos (`reconcile`) y que las colas no tengan trabajo del atacante (jobs `generate.*` de equipos bloqueados).

## 5. Comunicar y cerrar

- Notificar a usuarios afectados si hubo acceso a sus datos o integraciones (qué pasó, qué rotar). Revisar obligaciones legales de aviso del país del usuario.
- Postmortem sin culpas en 5 días: línea de tiempo, causa raíz, qué detectó el incidente, qué lo habría detectado antes, acciones con responsable y fecha.

## Lo que el código ya limita

- JWT del agente: HS256, audiencia fija, 30 min; la membresía y la marca se comprueban en la base en cada petición.
- Mensajes: 20/min por usuario y 60/min por equipo; reconexiones al stream con un máximo triple.
- Créditos: reserva, captura y liberación idempotentes bajo concurrencia (probado en `scripts/load/credits.ts`): no se puede gastar más del saldo.
- Roles: solo `owner` y `admin` administran integraciones, anuncios y facturación en el agente.
