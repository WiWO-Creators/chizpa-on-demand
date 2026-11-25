import { describe, expect, it } from "vitest";
import { sanitizeEmailHtml } from "./sanitize-email";

describe("sanitizeEmailHtml", () => {
  it("quita scripts, manejadores, iframes y URLs javascript:", () => {
    const dirty =
      '<html><body><h1 onclick="steal()">Hola</h1><script>alert(1)</script><iframe src="https://evil.test"></iframe>' +
      '<a href="javascript:alert(1)">x</a><img src="https://cdn.test/a.png" onerror="alert(2)"></body></html>';
    const clean = sanitizeEmailHtml(dirty);
    expect(clean).not.toMatch(/<script|<iframe|onclick|onerror|javascript:/i);
    expect(clean).toContain("Hola");
    expect(clean).toContain("https://cdn.test/a.png");
  });

  it("conserva la estructura, los estilos y los enlaces seguros del email", () => {
    const html =
      '<html><head><style>.cta{color:#fff}</style></head><body><table style="width:100%"><tr><td class="cta">' +
      '<a href="https://tienda.test/oferta" style="color:#fff">Comprar</a></td></tr></table></body></html>';
    const clean = sanitizeEmailHtml(html);
    expect(clean).toContain("<style>.cta{color:#fff}</style>");
    expect(clean).toContain('<a href="https://tienda.test/oferta" style="color:#fff">Comprar</a>');
    expect(clean).toContain('<table style="width:100%">');
  });
});
