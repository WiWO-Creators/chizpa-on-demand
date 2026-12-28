/**
 * Artículos del centro de ayuda de Chizpa (`/ayuda`). El agente los consulta
 * con `search_documentation` y `get_doc_page` para responder dudas de uso.
 */

/** Secciones del centro de ayuda, en orden de lectura. */
export const HELP_SECTIONS = ["start", "create", "publish", "account"] as const;
export type HelpSection = (typeof HELP_SECTIONS)[number];

export interface HelpArticle {
  slug: string;
  section: HelpSection;
  title: string;
  summary: string;
  /** Markdown. */
  body: string;
}

export const HELP_ARTICLES: readonly HelpArticle[] = [
  {
    slug: "primeros-pasos",
    section: "start",
    title: "Primeros pasos con Chizpa",
    summary: "Crea tu marca, deja que Chizpita la analice y elige por dónde empezar.",
    body: `Al crear tu cuenta, Chizpa te guía en un onboarding corto:

1. **Tu sitio web.** Pega la URL de tu marca y Chizpita la analiza: lee tus páginas, tu logo, tus colores y tus productos. Si el análisis no termina, puedes reintentar o completar los datos a mano.
2. **Revisión.** Confirma el nombre, la descripción y el tono que encontró.
3. **Pilares.** Elige qué quieres que Chizpita haga por ti: redes sociales, Ads, emails o SEO.
4. **Equipo.** Invita a quien trabaje contigo (puedes saltarlo).

Al terminar se abre la vista del primer pilar que elegiste y Chizpita empieza una conversación guiada para crear tu primer contenido.

Todo lo que Chizpita aprende de tu marca vive en **Brand DNA**. Mientras más completo esté, mejor será el contenido.`,
  },
  {
    slug: "brand-dna",
    section: "start",
    title: "Brand DNA y su puntaje",
    summary: "Qué es el Brand DNA, cómo se calcula su puntaje y cómo subirlo.",
    body: `**Brand DNA** reúne la identidad de tu marca: descripción, público, tono de voz, colores, tipografías, logo, productos y memorias.

El **puntaje** (de 0 a 100) mide qué tan completa está esa información. Cada sección suma puntos. Por ejemplo:

- Completar la descripción, el público y el tono.
- Subir tu logo y definir tus colores.
- Cargar tus productos o servicios. Un producto con **5 o más imágenes** queda con calidad *perfecta* y suma puntos extra.

En cada sección verás qué falta para llegar al máximo. Chizpita usa este perfil en cada pieza que crea, así que vale la pena tenerlo al día.

### Memoria de marca

Chizpita puede recordar datos útiles (promociones vigentes, frases que no debe usar, públicos clave). Puedes pedírselo en el chat («recuerda que…») o editarlas en la sección **Memoria** de Brand DNA.`,
  },
  {
    slug: "productos",
    section: "start",
    title: "Productos y servicios",
    summary: "Carga tu catálogo y mejora la calidad de cada producto.",
    body: `En **Productos y servicios** guardas lo que vendes. Chizpita lo usa para crear anuncios, posts y emails que muestren tus productos reales.

Cada producto tiene una **calidad**:

- **Mala:** le falta el nombre o no tiene imágenes.
- **Buena:** tiene nombre y entre 1 y 4 imágenes.
- **Perfecta:** tiene 5 imágenes o más (máximo 20).

Agrega imágenes desde distintos ángulos y en uso: es lo que más mejora los resultados.`,
  },
  {
    slug: "chat-con-chizpita",
    section: "create",
    title: "Cómo trabajar con Chizpita en el chat",
    summary: "Pide contenido, adjunta imágenes, aprueba gastos y retoma conversaciones.",
    body: `El chat de la derecha es tu forma principal de trabajar con Chizpita. Escríbele lo que necesitas en lenguaje natural: «haz un carrusel con nuestros 3 productos más vendidos», «escribe un email de bienvenida» o «programa posts para la próxima semana».

- **Adjuntos:** con el clip puedes subir imágenes o videos, o elegirlos de tu Library.
- **Aprobación de gastos:** cuando una acción usa muchos créditos, Chizpita te muestra el costo y espera tu aprobación antes de ejecutarla.
- **Historial:** tus conversaciones quedan guardadas; puedes buscarlas y retomarlas.
- **Leer páginas:** comparte una URL y Chizpita puede leerla para inspirarse o extraer productos e imágenes.

Si tienes una duda sobre cómo usar Chizpa, pregúntale: consulta este centro de ayuda para responderte.`,
  },
  {
    slug: "crear-contenido",
    section: "create",
    title: "Crear contenido: imágenes, videos, carruseles y emails",
    summary: "Los métodos de creación y lo que cuesta cada uno.",
    body: `Desde **Crear contenido** eliges un método y Chizpita te guía paso a paso. También puedes pedirlo directo en el chat.

- **Imágenes:** a partir de una idea, de tus productos o de una imagen de referencia.
- **Videos:** de texto o animando una imagen, en 1:1, 9:16 o 16:9.
- **Carruseles:** varias slides con un mismo estilo.
- **AI UGC:** un actor habla a cámara con tu guion y, si quieres, sostiene tu producto.
- **Emails y blogs:** textos completos con el tono de tu marca.
- **Traducciones:** imágenes, emails, blogs y videos (con doblaje) a otros idiomas.

Cada creación usa créditos según el tipo y la duración. Todo lo que creas queda en tu **Library**.`,
  },
  {
    slug: "library",
    section: "create",
    title: "Library: tus contenidos",
    summary: "Encuentra, edita, descarga, publica y recupera contenidos.",
    body: `La **Library** guarda todo lo que creas o subes, ordenado por tipo (imágenes, videos, carruseles, emails, blogs) y con una pestaña de favoritos.

- **Abrir:** haz clic en una pieza para verla en grande.
- **Editar en el chat:** envía una o varias piezas al chat para pedir cambios.
- **Revisar un email:** en el visor de un email escribe qué quieres cambiar (hasta 4000 caracteres) y pulsa **Crear email revisado**. El original se conserva.
- **Publicar:** manda piezas a tus redes o a un anuncio de Meta.
- **Descargar:** de a una o en lote (ZIP). Los blogs se descargan en Markdown, HTML o Word.
- **Compartir:** genera un enlace público de solo lectura.
- **Papelera:** lo que borras se puede restaurar durante un tiempo antes de eliminarse.`,
  },
  {
    slug: "redes-sociales",
    section: "publish",
    title: "Redes sociales: calendario y publicación",
    summary: "Conecta tus redes, revisa los posts y prográmalos.",
    body: `En **Socials** ves el calendario de posts de tus redes.

1. Conecta tus cuentas en **Integraciones** (Instagram, Facebook, TikTok, LinkedIn, X, Pinterest y otras). Algunas piden un segundo paso, como elegir la página de Facebook o el tablero de Pinterest.
2. Pide posts a Chizpita o crea un plan semanal. Cada post queda **en revisión**.
3. Revisa el texto y las piezas, y **aprueba** para programarlo. Chizpa lo publica a la hora indicada.

Cada red tiene sus límites de caracteres y de piezas por post; Chizpa los valida antes de programar. Si una publicación falla, el post queda marcado con el motivo para que lo corrijas y reprogrames.`,
  },
  {
    slug: "calendario-seo",
    section: "publish",
    title: "Calendario SEO y artículos de blog",
    summary: "Planifica ideas de artículos, escríbelos con IA y publícalos en tu blog.",
    body: `En **SEO** planificas los artículos de tu blog.

1. Pulsa **Configura tu calendario de blog** y elige cuántos artículos quieres por semana (de 1 a 7). Chizpita investiga keywords y propone ideas para las próximas dos semanas.
2. Abre una idea para ver su tema, keyword y enfoque, y pulsa **Crear artículo**. Chizpita lo escribe (usa créditos).
3. Revisa y edita el borrador. Cuando esté listo, **apruébalo** para programarlo en su fecha.

Para publicar necesitas un blog conectado (ver *Conectar tu blog*). Si publicas por tu cuenta, usa **Marcar como publicado** e indica la URL.

### Automatizaciones

En **Gestionar automatizaciones** puedes activar:

- **Ideas automáticas:** cada lunes Chizpita propone las ideas de la semana siguiente.
- **Redacción automática:** escribe las ideas que se publican en los próximos siete días. Cada artículo usa créditos de tu equipo.
- **Aprobación y publicación automáticas:** programa lo escrito en su fecha. Requiere un blog conectado.`,
  },
  {
    slug: "conectar-blog",
    section: "publish",
    title: "Conectar tu blog: WordPress, Shopify o personalizado",
    summary: "Las formas de conectar tu sitio para publicar artículos.",
    body: `En **Integraciones › Sitio web** eliges dónde se publican tus artículos:

- **WordPress.com:** conéctalo en un clic y elige el sitio.
- **WordPress propio:** usa la URL del sitio, tu usuario y una *contraseña de aplicación* (Usuarios › Perfil en tu WordPress).
- **Shopify:** instala la app de Chizpa en tu tienda y elige el blog donde publicar. También puedes usar el token de una app personalizada con permiso \`write_content\`.
- **Webhook:** enviamos cada artículo publicado como JSON firmado con HMAC a tu URL.
- **Personalizado:** te damos un endpoint con tus artículos publicados para que tu sitio los muestre.

Si el blog rechaza las credenciales, la conexión queda marcada con el error: reconéctala y vuelve a programar el artículo.`,
  },
  {
    slug: "meta-ads",
    section: "publish",
    title: "Meta Ads: crear y gestionar anuncios",
    summary: "Conecta tu cuenta publicitaria, lanza campañas y revisa resultados.",
    body: `En **Ads** gestionas tus anuncios de Facebook e Instagram.

1. Conecta Meta Ads en **Integraciones** y elige la cuenta publicitaria.
2. Usa el asistente de 5 pasos: objetivo, público, presupuesto, piezas y revisión. También puedes partir desde la Library con **Publicar › Anuncio**.
3. Al lanzar, la campaña se crea **en pausa**, se verifica y recién entonces se activa. Si algo falla, no queda nada a medias gastando.

En el administrador ves gasto, alcance, clics y resultados, y puedes pausar o reanudar campañas, conjuntos y anuncios.`,
  },
  {
    slug: "competidores",
    section: "publish",
    title: "Competidores",
    summary: "Sigue los anuncios activos de tu competencia y clónalos con tu marca.",
    body: `En **Competidores** buscas anunciantes por nombre y los sigues. Chizpa lee sus anuncios activos en la biblioteca de anuncios de Meta y te los muestra en una galería.

Con **Clonar visual** el anuncio viaja al chat como referencia y Chizpita crea una versión con tu marca.`,
  },
  {
    slug: "tareas-programadas",
    section: "publish",
    title: "Tareas programadas",
    summary: "Pide a Chizpita que haga algo de forma recurrente.",
    body: `En **Tareas programadas** creas pedidos que Chizpita ejecuta solo, por ejemplo «cada lunes a las 9, crea los posts de la semana».

Cada tarea tiene un nombre, el pedido y su frecuencia en la zona horaria de tu marca. Puedes pausarla, reanudarla o ejecutarla ya. Cada ejecución abre una conversación nueva con el resultado, a nombre de quien creó la tarea.`,
  },
  {
    slug: "creditos-y-planes",
    section: "account",
    title: "Créditos, planes y facturación",
    summary: "Cómo funcionan los créditos y cómo comprar más.",
    body: `Las creaciones con IA usan **créditos** del equipo. Antes de generar, Chizpa reserva los créditos; si la generación falla, se devuelven.

- Tu saldo se ve en la barra superior.
- Las acciones que usan muchos créditos piden tu aprobación en el chat.
- Puedes **comprar créditos** o cambiar de plan desde el menú de tu cuenta.
- Con **Ganar créditos gratis** invitas a otras personas y recibes créditos cuando se suman.

Leer páginas, consultar tus integraciones o buscar en este centro de ayuda no usa créditos.`,
  },
  {
    slug: "equipo-y-marcas",
    section: "account",
    title: "Equipo, marcas y configuración",
    summary: "Invita personas, gestiona varias marcas y ajusta tu cuenta.",
    body: `Un **equipo** comparte créditos y marcas. Desde **Configuración** puedes:

- Invitar personas por email y cambiar su rol.
- Crear o cambiar de **marca** con el selector de la barra lateral; cada marca tiene su Brand DNA, Library, calendarios e integraciones.
- Ajustar tu perfil, el idioma de la app y las notificaciones.

¿Necesitas ayuda humana? Usa **Contactar soporte** en el menú de tu cuenta.`,
  },
];
