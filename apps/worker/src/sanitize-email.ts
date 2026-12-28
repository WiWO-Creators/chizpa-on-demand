import DOMPurify from "isomorphic-dompurify";

/**
 * Limpia el HTML de un email generado por el modelo antes de guardarlo: quita
 * scripts, manejadores `on*`, iframes, formularios y URLs `javascript:`, y
 * conserva la estructura, los estilos en línea y los bloques `<style>` de los emails.
 * @param html HTML crudo del modelo.
 * @returns HTML seguro para guardar, previsualizar y exportar.
 */
export function sanitizeEmailHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: true,
    ADD_TAGS: ["style"],
    FORBID_TAGS: ["script", "iframe", "frame", "object", "embed", "form", "input", "button", "meta", "base", "link"],
  });
}
