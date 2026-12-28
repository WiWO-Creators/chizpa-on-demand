import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import es from "../../messages/es.json";
import ptBR from "../../messages/pt-BR.json";

/**
 * Lista de claves hoja con su ruta completa.
 * @param value Objeto de mensajes.
 * @param prefix Ruta acumulada.
 */
function keys(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) => keys(child, prefix ? `${prefix}.${key}` : key));
}

describe("mensajes", () => {
  const base = keys(es).sort();

  it.each([
    ["en", en],
    ["pt-BR", ptBR],
  ])("%s tiene las mismas claves que es", (_locale, messages) => {
    expect(keys(messages).sort()).toEqual(base);
  });

  it("no hay textos vacíos", () => {
    for (const messages of [es, en, ptBR]) {
      const empty = keys(messages).filter((path) => {
        const leaf = path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], messages);
        return typeof leaf !== "string" || leaf.trim() === "";
      });
      expect(empty).toEqual([]);
    }
  });
});
