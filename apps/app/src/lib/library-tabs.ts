/**
 * Pestañas de la Library y su traducción a filtros de `/api/brands/{id}/assets`.
 * Módulo sin dependencias de servidor: lo usan los componentes del cliente.
 */
export const LIBRARY_TABS = [
  "all",
  "images",
  "videos",
  "blogs",
  "emails",
  "favorites",
  "trash",
] as const;
export type LibraryTab = (typeof LIBRARY_TABS)[number];

export const LIBRARY_PAGE_SIZE = 30;
/** Intervalo y tope de espera al consultar un export ZIP en el agente. */
export const EXPORT_POLL_MS = 1_500;
export const EXPORT_TIMEOUT_MS = 180_000;

const TAB_FILTERS: Record<LibraryTab, Record<string, string>> = {
  all: { view: "all" },
  images: { view: "all", type: "image" },
  videos: { view: "all", type: "video" },
  blogs: { view: "all", type: "blog" },
  emails: { view: "all", type: "email" },
  favorites: { view: "favorites" },
  trash: { view: "trash" },
};

/**
 * Normaliza el valor de `?tab=`; cualquier valor desconocido es "all".
 * @param value Parámetro de la URL.
 */
export function parseLibraryTab(value: string | null | undefined): LibraryTab {
  return (LIBRARY_TABS as readonly string[]).includes(value ?? "")
    ? (value as LibraryTab)
    : "all";
}

/**
 * Query string de una página de la pestaña.
 * @param tab Pestaña.
 * @param cursor Cursor de la página siguiente.
 */
export function libraryQuery(tab: LibraryTab, cursor?: string | null): string {
  const params = new URLSearchParams({
    ...TAB_FILTERS[tab],
    limit: String(LIBRARY_PAGE_SIZE),
  });
  if (cursor) params.set("cursor", cursor);
  return params.toString();
}

/** Las subidas solo aceptan imágenes y videos: se ofrecen donde tienen sentido. */
export function tabAllowsUpload(tab: LibraryTab): boolean {
  return tab === "all" || tab === "images" || tab === "videos";
}
