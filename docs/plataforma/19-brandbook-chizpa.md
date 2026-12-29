---
title: Brandbook de Chizpa
fecha: 2026-12-28
---

# 19. Brandbook de Chizpa

Sistema visual de Chizpa derivado de chizpa.com (hojas de estilo y `index.html`
del sitio público, diciembre de 2026) y aplicado a `apps/app`.

> **Aviso.** La marca Wiwo (brandbook-wiwo: azul `#4242FF`, beige, Outfit, etc.)
> **no aplica a Chizpa**. Chizpa usa este brandbook. Ningún valor de Wiwo debe
> entrar en la app, el sitio ni los correos de Chizpa.

Fuente de verdad en código: `packages/ui/tokens.css` (tokens Tailwind v4) y
`apps/app/src/app/globals.css` (base global y avisos). Los componentes usan solo
los tokens: no se escriben hex nuevos en `apps/app/src`.

## 1. Esencia

Chizpa es «tu equipo de marketing, en un chat». Su carácter es cálido, directo y
juguetón sin ser infantil: púrpura profundo como ancla, naranja como chispa,
lima como destello de energía y crema/lavanda como lienzo. La mascota es
**Chispita** (`/brand/chispita-*.webp`); se usa solo como asset, nunca redibujada.

## 2. Paleta

Valores renderizados de chizpa.com. El sitio declara dos bloques `:root`; el
segundo (`#5a16c8`, `#ff7a00`, `#f7f4ee`…) gana al cargar y es el que se adopta.
El primero (`#4f00be`, `#ff8400`, `#fff7ed`…) quedó obsoleto y se eliminó.

| Token Tailwind | Hex | Origen en el sitio | Rol |
|---|---|---|---|
| `purple` / `primary` | `#5a16c8` | `--purple` | Acción principal, enlaces, marca |
| `purple-deep` | `#241037` | `--purple-deep` | Hover/lift, texto sobre naranja, títulos de marca |
| `purple-night` | `#241037` | `--purple-deep` | Tinte de sombras y velos de overlay |
| `violet` / `ring` | `#8654ff` | `--violet` | Anillo de foco, acentos secundarios |
| `orange` / `accent` | `#ff7a00` | `--orange` | CTA de impacto, selección, destello |
| `orange-ink` | `#a34a00` | derivado de `--orange` | Texto/iconos naranja sobre claro (AA) |
| `cream` / `sand` / `background` | `#f7f4ee` | `--cream` | Fondo de página y chips cálidos |
| `lavender` / `lavender-soft` | `#f0e9fb` | `--lavender` | Selección, foco, chips informativos |
| `sand-deep` / `muted` | `#efeae1` | derivado de `--cream` | Superficies atenuadas y hover neutros (sin tinte morado; `muted-foreground` 4,8:1) |
| `peach` | `#fff0df` | `.service-card--energy` | Lavado cálido para tiles y avisos |
| `lime-ink` | `#285800` | texto sobre lima en chizpa.com | Texto/series sobre `lime-soft` (8,0:1) y gráficos |
| `ink` / `foreground` | `#19131f` | `--ink` | Texto principal; botón oscuro |
| `paper` / `card` | `#fffdfa` | `--white` | Tarjetas, campos, diálogos |
| `lime` | `#bfff63` | `--green` | Destello; foco sobre superficies oscuras |
| `lime-soft` | `#efffd5` | degradado de `.compare` | Lavados suaves de fondo |
| `coral` | `#ff4f4f` | `--coral` | Series de gráficos y decoración (no texto) |
| `line` / `border` | `#e5dfe9` | `--line` | Bordes de tarjetas y separadores |

Derivados propios de la app (no existen en el sitio, mantienen el tono):
`blush #ffe3ec` y `rose #b8264f` (estado «requiere atención» sobre `blush`),
`muted-foreground #6b6375` (texto secundario) y `input #8a8098` (borde de campos, 3,40:1 sobre sand).

### Estados

Cada estado trae un color de texto/relleno y un tono suave. Todos cumplen AA.

| Estado | Token | Hex | Tono suave | Contraste |
|---|---|---|---|---|
| Éxito | `success` | `#176b3a` | `success-soft #e8f6ed` | 5.9:1 sobre su tono suave, 6.5:1 con texto blanco encima |
| Error / destructivo | `destructive` | `#c42b3a` | `destructive-soft #fdeaec` | 4.8:1 sobre su tono suave, 5.6:1 con texto blanco encima |
| Aviso | `warning` | `#8a4b00` | `warning-soft #fff0dc` | 6.1:1 sobre su tono suave |
| Info | `info` = `purple` | `#5a16c8` | `info-soft` = `lavender` | 7.5:1 sobre `lavender` |

El rojo de error ya no es `#e5484d` (3.9:1 con blanco, no pasaba AA). El naranja
puro nunca va como texto sobre claro (2.2:1): para texto o iconos naranja se usa
`orange-ink` (5.6:1 sobre `cream`).

### Contrastes de referencia (WCAG 2.2)

| Combinación | Ratio |
|---|---|
| `ink` sobre `sand` | 16.9:1 |
| `purple` sobre `paper` / `sand` | 10.0:1 / 9.2:1 |
| blanco sobre `purple` | 10.1:1 |
| `purple-deep` sobre `orange` | 6.7:1 |
| `muted-foreground` sobre `sand` / `lavender-soft` | 5.2:1 / 4.8:1 |
| `rose` sobre `blush` | 5.1:1 |
| `input` (borde de campo) sobre `paper` | 3.2:1 (mínimo 3:1, WCAG 1.4.11) |
| `violet` (foco) sobre `paper` | 4.4:1 (mínimo 3:1) |

### Gradientes

- `--brand-gradient`: `purple-deep → purple`, 90°. Apto para texto recortado
  sobre claro (títulos de crédito y marcas) y texto blanco encima.
- `--credits-gradient`: `--brand-gradient` con el destello naranja arriba a la
  derecha (como los blobs del hero). Solo para superficies destacadas con texto
  blanco; el destello cae fuera de la zona de lectura.
- `--progress-gradient`: `purple → violet → orange`. Solo barras sin texto.
- Lavados de fondo de iconos y tiles: pares de `lavender`, `blush`, `cream`,
  `lime-soft`. Prohibidos otros pasteles (sky, emerald, pink).

## 3. Tipografía

| Uso | Fuente | Pesos cargados |
|---|---|---|
| Títulos y números destacados | **Plus Jakarta Sans** (`font-display`, 800, tracking −0,035em) | 700, 800 |
| Wordmark «chizpa» (solo logotipo) | **Fredoka** (`font-wordmark`) | 700 |
| Interfaz y texto corrido | **Plus Jakarta Sans** (`font-sans`) | 400, 600, 700 |

Se cargan localmente con `@fontsource`. No hay itálicas ni fuentes serif.
El sitio usa además pesos 750–850 de Jakarta; la app se limita a 600/700 para no
sumar peso de carga.

Escala de la app (Tailwind por defecto, base 16 px):

| Rol | Clase | Notas |
|---|---|---|
| Título de página | `font-display text-4xl font-bold` | Plus Jakarta Sans, interlineado ajustado |
| Título de panel/diálogo | `font-display text-2xl font-bold` | |
| Título de tarjeta | `font-display text-lg/xl font-semibold` | |
| Cuerpo | `text-base` (16 px) | En móvil los campos son siempre 16 px (evita zoom iOS) |
| Interfaz densa | `text-sm` (14 px) | Etiquetas, botones, menús |
| Meta | `text-xs` (12 px) | Pistas, estados, sellos. Mínimo 11 px |
| Eyebrow | `text-xs font-bold uppercase tracking-widest text-primary` | Como `.section-kicker` del sitio |

## 4. Forma

| Token | Valor | Uso |
|---|---|---|
| `rounded-control` | 11 px | Botones pequeños no-pill, chips |
| `rounded-field` | 16 px | Campos de texto, selects, textarea |
| `rounded-card` | 20 px | Tarjetas, diálogos, paneles |
| `rounded-pill` | 999 px | Botones, badges, tabs |

El sitio varía entre 10 y 28 px; la app fija estos cuatro para coherencia.

## 5. Sombras y profundidad

La firma de Chizpa es la **base sólida**: una sombra sin desenfoque en
`purple-deep` bajo el elemento, como si se levantara del suelo. Se reserva para
acciones primarias. Las superficies flotantes usan sombra suave teñida de
`purple-night` (nunca negra pura).

| Token | Valor | Uso |
|---|---|---|
| `shadow-lift` | `0 4px 0 purple-deep` | Hover de botón primario y acento (con `-translate-y-0.5`) |
| `shadow-solid` | `0 6px 0 purple-deep` | Énfasis decorativo (tarjetas ilustradas, mascota) |
| `shadow-soft` | `0 12px 32px purple-night 9%` | Menús y popovers |
| `shadow-pop` | `0 24px 60px purple-night 12%` | Diálogos y paneles laterales |

Velos de overlay: `purple-night` al 30 % con desenfoque (diálogo), 20 % (panel
lateral).

## 6. Movimiento

| Token | Valor | Uso |
|---|---|---|
| `--ease-chizpa` / `ease-chizpa` | `cubic-bezier(.22,.8,.22,1)` | Transiciones de interfaz y entradas |
| `--ease-pop` | `cubic-bezier(.16,1,.3,1)` | Aparición con rebote suave |
| `--ease-soft` | `cubic-bezier(.22,.61,.36,1)` | Cambios de estado discretos |
| `--motion-fast` | 0.14 s | Hover de iconos y chips |
| `--motion-ui` | 0.22 s | Botones, campos, panel lateral |
| `--motion-surface` | 0.32 s | Tarjetas, elevaciones |
| `--motion-enter` | 0.48 s | Entradas de bloques |

Anima solo `transform`, `opacity`, color y sombra. Todo movimiento respeta
`prefers-reduced-motion` (`motion-reduce:`): sin traslaciones ni animaciones.

## 7. Componentes

### Botón (`components/ui/button.tsx`)

Pill, peso 600, 32/40/44/48 px de alto según tamaño (44 px mínimo en móvil).

| Variante | Aspecto | Uso |
|---|---|---|
| `primary` | `purple` + texto blanco; hover: sube 2 px con `shadow-lift` | Acción principal (una por vista) |
| `accent` | `orange` + texto `purple-deep`; mismo lift | CTA de impacto (suscribirse, crear) |
| `secondary` | `muted` + `ink`; hover `border` | Acciones neutras (cancelar) |
| `outline` | borde `input`, fondo `paper`; hover borde `primary` + `lavender` | Acciones alternativas |
| `ghost` | sin fondo; hover `muted` | Acciones terciarias, iconos |
| `dark` | `ink` + blanco | Selección activa (tabs, píldoras de vista) |
| `destructive` | `destructive` + blanco | Eliminar, cancelar suscripción |
| `gradient` | `--credits-gradient` + blanco | Créditos, referidos |

Deshabilitado: 50 % de opacidad, sin eventos. Foco: ver §8.

### Tarjeta

Fondo `paper` (`bg-card`), borde 1 px `line` (`border-border`), radio
`rounded-card`. Sin sombra por defecto; las tarjetas ilustradas pueden usar
`shadow-solid`. Superficies de énfasis: `lavender`, `cream` o `blush` sin borde.

### Campo (`components/ui/input.tsx`, `FIELD_CLASS`)

Fondo `paper`, borde de **2 px** `input` (3:1), radio `rounded-field`, texto de
16 px, placeholder `muted-foreground`. Foco: borde `primary` + anillo de 4 px
`lavender` (sin outline nativo). Error: borde `destructive` y mensaje con
`role="alert"`. Selects y textarea usan la misma base (`FIELD_CLASS`).

### Diálogo, panel lateral y menú

- Diálogo: `paper`, borde `line`, `rounded-card`, `shadow-pop`, velo `purple-night/30`.
  En móvil es hoja a pantalla completa.
- Panel lateral: `paper`, borde izquierdo `line`, `shadow-pop`, velo `purple-night/20`.
- Menú: `paper`, borde `line`, `shadow-soft`; opción resaltada `lavender` con
  texto `purple-deep`.

### Badges y estados

Píldora con tono suave + texto del mismo estado: `bg-success-soft text-success`,
`bg-warning-soft text-warning`, `bg-destructive-soft text-destructive`,
`bg-info-soft text-purple-deep`, `bg-blush text-rose` (requiere atención).

### Avisos (sonner)

Se tematizan por variables en `globals.css`: superficie `paper` y, en
`richColors`, tono suave y texto del estado correspondiente.

### Gráficos

Series en orden: `chart-1` purple, `chart-2` orange, `chart-3` lime-ink,
`chart-4` lime, `chart-5` coral. Pista del anillo de progreso: `muted`; avance:
`success`. Nunca más de cinco series; lime necesita borde o fondo oscuro para
distinguirse sobre claro.

## 8. Accesibilidad

- Texto normal ≥ 4.5:1; texto grande (≥ 24 px, o ≥ 18.66 px en negrita) y
  componentes de interfaz ≥ 3:1.
- Foco: `outline` de 3 px `violet` con 2 px de separación (global). Sobre
  superficies oscuras (`ink`, `purple`) se usa `lime`. Cambia respecto al sitio,
  que usa lima también sobre claro, porque `lime` sobre `paper` rinde solo 1.2:1.
- El color nunca es el único canal: los estados llevan icono o texto.
- Áreas táctiles ≥ 44 px bajo 1024 px.

## 9. Reglas de uso

**Haz**
- Un solo CTA `primary` o `accent` por vista; el resto `outline`/`ghost`.
- Usa `purple-deep` como texto sobre `orange`, nunca blanco.
- Usa los tokens (`bg-primary`, `text-success`, `bg-lavender`); si falta uno, se
  agrega a `tokens.css` y a este documento.
- Fredoka solo para el logotipo; los títulos van en Plus Jakarta Sans, como en chizpa.com.
- Tinta de sombras en `purple-night`.

**No hagas**
- No uses `orange`, `lime` o `coral` como color de texto sobre claro.
- No pongas texto blanco sobre `orange`, `lime`, `violet` (pequeño) ni `coral`.
- No escribas hex en componentes ni uses la paleta por defecto de Tailwind
  (`amber-*`, `sky-*`, `emerald-*`, `pink-*`).
- No uses negro puro ni sombras grises; no uses itálicas ni serif.
- No redibujes a Chispita ni el logotipo; solo assets oficiales.
- No uses colores de Wiwo.
- No crees un degradado nuevo: usa los tres definidos.

Excepciones aceptadas: colores de plataformas de terceros en
`platform-icon.tsx` y botones de compartir (Instagram, Facebook, WhatsApp, etc.),
los colores de marca de cliente guardados como datos (`lib/brands.ts`,
selector de color) y el HTML de correos (`lib/email.ts`), que no admite
variables CSS y copia los hex de este documento.

## 10. Mapeo a tokens de la app

| Concepto de marca | Token de la app |
|---|---|
| Fondo de página | `background` (`sand`) |
| Superficie / tarjeta | `card` (`paper`) |
| Superficie atenuada | `muted` (`lavender-soft`) |
| Borde decorativo | `border` (`line`) |
| Borde de campo | `input` |
| Texto | `foreground` (`ink`) |
| Texto secundario | `muted-foreground` |
| Acción principal | `primary` / `primary-foreground` |
| Acción de acento | `accent` / `accent-foreground` |
| Foco | `ring` (`violet`) |
| Éxito / aviso / error / info | `success` / `warning` / `destructive` / `info` y sus `-soft` |
| Series de gráficos | `chart-1` … `chart-5` |
| Radios | `rounded-control`, `rounded-field`, `rounded-card`, `rounded-pill` |
| Sombras | `shadow-lift`, `shadow-solid`, `shadow-soft`, `shadow-pop` |
| Movimiento | `ease-chizpa`, `--motion-fast/ui/surface/enter` |

**Modo oscuro.** La app es solo modo claro y no declara `dark:`. Los tokens son
semánticos (rol, no tono), de modo que un tema oscuro se añadiría redefiniéndolos
bajo un selector, sin tocar componentes. No se construye hasta que se pida.
