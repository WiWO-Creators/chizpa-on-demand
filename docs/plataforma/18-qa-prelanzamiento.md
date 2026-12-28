---
title: QA previo al lanzamiento
fecha: 2026-11-26
---

# 18. QA previo al lanzamiento

Lista de pruebas manuales y automáticas antes de subir a producción. Marca cada
ítem con fecha y quién lo probó. Usa Stripe en **modo de prueba** y una base de
Neon de preview, nunca la de producción. Los e2e existentes están en
`apps/app/e2e/`; aquí van las pruebas que ellos no cubren.

## 0. Puerta automática

- [ ] `npm run check` pasa (typecheck, lint, test, build).
- [ ] `npm run e2e -w @chizpa/app` (Playwright, proveedor de IA `fake`) pasa.
- [ ] `npm audit --omit=dev` sin vulnerabilidades altas o críticas sin justificar.

## 1. Cuentas y acceso

- [ ] Registro con email nuevo: llega el correo de verificación y no se puede entrar sin verificar.
- [ ] Login, logout y sesión que expira; recuperar contraseña.
- [ ] Invitación a un equipo: aceptar con otro usuario; rol `member` no ve cobros ni ajustes de dueño.
- [ ] Un usuario no puede leer ni modificar marcas, assets o equipos de otro (probar IDs ajenos en las URLs y en `/api/brands/*`).
- [ ] Impersonación de staff: banner visible, no permite cobrar ni cambiar el plan.
- [ ] `/account-error` aparece con email sin verificar y con equipo sin acceso; el texto explica qué hacer.

## 2. Billing con Stripe (modo prueba)

Tarjetas de prueba: `4242 4242 4242 4242` (ok), `4000 0000 0000 0341` (falla al renovar), `4000 0025 0000 3155` (3DS).

- [ ] Suscribirse a un plan: el equipo pasa a `active`, se otorgan los créditos del plan y se ve en Settings → Credits.
- [ ] Comprar un top-up: el saldo sube una sola vez.
- [ ] Reenviar el mismo evento del webhook (Stripe CLI `stripe events resend`): no duplica créditos (idempotencia, migración 0013).
- [ ] Webhook con firma inválida responde 400 y no cambia nada.
- [ ] Upgrade de plan: cobro prorrateado inmediato y créditos ajustados.
- [ ] Downgrade o cambio de cadencia: se aplica al renovar.
- [ ] Cancelar en el Customer Portal: el equipo queda en solo lectura al terminar el periodo y el workspace redirige a `/no-subscription`.
- [ ] `/no-subscription` → "Reactivar": cancelado usa checkout con el plan anterior; pausado y `past_due` llevan al portal.
- [ ] Pago fallido: estado `past_due`; el acceso completo se mantiene durante la gracia (3 días) y luego redirige a `/no-subscription`.
- [ ] Un miembro que no es dueño ve en `/no-subscription` el aviso de contactar al dueño, sin botón de cobro.
- [ ] Equipo sin fila de suscripción (plan de prueba): conserva acceso completo. **Decidir si es lo deseado.**
- [ ] Los pedidos del sitio on-demand (`apps/site`, `metadata.app = "site"`) siguen funcionando y no tocan créditos.

## 3. Páginas de error y 404

- [ ] Ruta inexistente en app y en site: 404 con Chizpita y enlace a inicio.
- [ ] Forzar un error de render en una ruta: aparece la pantalla de error con "Reintentar" y código de referencia.
- [ ] Forzar un error en el layout raíz: aparece `global-error`.
- [ ] Cada error del navegador queda registrado en `/staff → Errores` (una sola fila agrupada, contador sube).
- [ ] 375 px y 1280 px sin desbordes; contraste legible; navegable con teclado; lector de pantalla lee el título.
- [ ] Textos correctos en es, en y pt-BR.

## 4. Observabilidad propia

- [ ] Lanzar el mismo error 20 veces: una fila, contador 20, `first_seen` y `last_seen` coherentes.
- [ ] Error nuevo dispara el webhook de alerta (`OBSERVABILITY_ALERT_WEBHOOK_URL`); uno repetido no.
- [ ] Marcar como resuelto y reproducir: reaparece como abierto y vuelve a alertar.
- [ ] El contexto guardado no contiene contraseñas, tokens, cookies ni cabeceras de autorización.
- [ ] `POST /api/observability/client` rechaza cuerpos enormes, JSON inválido y ráfagas (rate-limit); no filtra información en el error.
- [ ] Un error del worker (job fallido) y uno del agente aparecen con su app y release.
- [ ] Si la DB de observabilidad cae, la app sigue respondiendo (solo log en consola).
- [ ] `/staff → Producto`: eventos `signup`, `brand_created`, `onboarding_completed`, `checkout_started` y `subscription_activated` aparecen; el funnel une los pasos por usuario.
- [ ] Solo staff accede a `/staff` y a `/api/staff/observability/*` (probar con usuario normal y sin sesión).
- [ ] Retención: `purgeOldObservability` borra solo lo anterior al límite.
- [ ] Pendiente conocido: `first_content_generated` sin instrumentar.

## 5. Producto (flujos principales)

- [ ] Onboarding de marca completo (URL, ADN de marca, productos).
- [ ] Generar una imagen, un video y un post desde el chat; el costo de créditos coincide con `credit_costs`.
- [ ] Programar y publicar un post en una red conectada de prueba; el calendario lo refleja.
- [ ] Flujo SEO: idea → redacción → aprobación → publicación en un blog de prueba.
- [ ] Anuncios: borrador y lanzamiento contra una cuenta de pruebas, nunca una real.
- [ ] Biblioteca: subir, descargar, compartir con enlace, revocar el enlace (`/share/{token}` da 404 al revocar), papelera.
- [ ] Notificaciones, encuestas, referidos y centro de ayuda (`/ayuda`).
- [ ] Sin créditos: el agente avisa y no ejecuta; ningún cobro queda negativo (reconciliación de créditos).

## 6. Seguridad

- [ ] Cabeceras: CSP, HSTS, `X-Frame-Options` en app y site (revisar con `curl -I`).
- [ ] Ninguna variable con secretos aparece en el bundle del navegador (buscar en `.next/static`).
- [ ] Verificar que `/api/*` sin sesión responde 401 y con IDs ajenos 403/404.
- [ ] Subida de archivos: tipo y tamaño validados; un `.html` o `.svg` con script no se ejecuta al abrirlo.
- [ ] Contenido no confiable (páginas scrapeadas, emails) no logra que el agente ejecute acciones (`untrusted.ts`).
- [ ] Enlace de compartir y claves públicas de SEO no permiten listar otros recursos.
- [ ] Rotación de claves de cifrado (runbook `rotacion-de-secretos.md`): ensayo y `--apply` de `scripts/rotate-credentials/reencrypt.ts` contra una copia de la base de preview; conteos de `v1:%` en cero y las integraciones siguen publicando.

## 7. Operación

- [ ] Backup y restauración (`scripts/backup/`): restaurar en una base nueva y comparar conteos con el manifiesto.
- [ ] Prueba de carga (`scripts/load/`) contra preview; revisar p95 de colas y créditos sin descuadres.
- [ ] `/healthz` del agente y del worker responde y falla si Redis o la base caen.
- [ ] Reiniciar el worker con jobs en curso: no se pierden ni se duplican publicaciones.
- [ ] Deploy y rollback siguiendo `runbooks/deploy-rollback.md`; migraciones en modo expand → migrate → contract.
- [ ] Redis con `maxmemory-policy noeviction` y solo en `127.0.0.1`; firewall solo con 22, 80 y 443.

## 8. Compatibilidad

- [ ] Chrome, Safari y Firefox recientes; iOS Safari y Android Chrome.
- [ ] Móvil: el acceso al workspace desde móvil se comporta como se decidió (`mobile_gate`).
- [ ] Idiomas es, en y pt-BR: sin claves sin traducir ni textos cortados.
- [ ] Zona horaria: programación de posts correcta para usuarios en distintas zonas.

## Criterio de salida

Sin fallos críticos ni altos abiertos en las secciones 1, 2, 4 y 6; el resto puede
salir con fallos medios documentados y con responsable.
