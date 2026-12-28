---
title: Runbooks de operación
fecha: 2026-11-30
---

# Runbooks de operación

Procedimientos para incidentes y tareas operativas de la plataforma. Contexto de operación: `../12-operacion-deploy.md`; cifras de carga y backups: `../16-carga-y-backups.md`; observabilidad y alertas: `../17-observabilidad.md`.

## Qué runbook abrir

| Síntoma o necesidad | Runbook |
|---|---|
| El chat no responde, el VPS no contesta o `/healthz` falla en agente y worker a la vez | [caida-del-vps.md](caida-del-vps.md) |
| El agente responde lento, corta streams o `/healthz` da 503 | [agente-caido-lento.md](agente-caido-lento.md) |
| Generaciones que no avanzan, colas crecen o Redis sin memoria | [colas-atascadas-redis-lleno.md](colas-atascadas-redis-lleno.md) |
| Errores del proveedor de IA (límites, caída, modelo retirado) | [proveedor-ia-caido.md](proveedor-ia-caido.md) |
| Un pago o suscripción no se reflejó; entregas fallidas en Stripe | [stripe-webhooks-atrasados.md](stripe-webhooks-atrasados.md) |
| Un deploy rompió algo o hay que volver atrás | [deploy-rollback.md](deploy-rollback.md) |
| Un cambio reciente corrompió o borró datos (dentro de 7 días) | [restaurar-neon-pitr.md](restaurar-neon-pitr.md) |
| Corrupción vieja, pérdida de cuenta o migración de proveedor | [restaurar-backup.md](restaurar-backup.md) |
| Se filtró o debe cambiarse una clave o secreto | [rotacion-de-secretos.md](rotacion-de-secretos.md) |
| Sospecha de acceso indebido o fuga de datos | [incidente-de-seguridad.md](incidente-de-seguridad.md) |

## Orden sugerido ante un incidente

1. Confirma el alcance con `/healthz` de agente y worker y con `/staff` (errores y eventos).
2. Contén: detén lo que sigue dañando (worker, deploy, credencial) antes de reparar.
3. Repara con el runbook del síntoma. Si hay datos dañados, empieza por PITR y deja el dump para lo que PITR no alcance.
4. Verifica: `/healthz` en 200, un turno de chat y `reconcile` de créditos sin diferencias.
5. Anota causa, tiempos y cambios en el runbook si algo no calzó.

## Convenciones

- Un runbook por síntoma, con secciones Detectar, Diagnóstico o Acciones y Después.
- Frontmatter con `title: Runbook - <tema>` y `fecha` de la última revisión.
- Comandos ejecutables tal cual; sin secretos en el texto. Las variables viven en `/etc/chizpa/*.env` (VPS) y en Vercel.
- Al cambiar un procedimiento, actualiza la fecha y este índice.
