import { type AbstractIntlMessages, createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import es from "../../messages/es.json";
import ptBR from "../../messages/pt-BR.json";
import {
  CONTENT_OPTIONS,
  createRequest,
  initialState,
  isHttpUrl,
  stepComplete,
  type WizardState,
} from "./create-content";

const option = (id: string) => CONTENT_OPTIONS.find((item) => item.id === id)!;
const ids = [
  "0190a0c4-0000-7000-8000-000000000001",
  "0190a0c4-0000-7000-8000-000000000002",
];

/** Estado inicial del método con cambios puntuales. */
function state(id: string, patch: Partial<WizardState>): WizardState {
  return { ...initialState(option(id)), ...patch };
}

describe("catálogo", () => {
  it("tiene los 36 métodos de Holo con ids únicos y pasos", () => {
    const all = CONTENT_OPTIONS.map((item) => item.id);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(36);
    for (const item of CONTENT_OPTIONS)
      expect(item.steps.length).toBeGreaterThan(0);
  });

  it("los pasos de formato y origen traen su configuración", () => {
    for (const item of CONTENT_OPTIONS) {
      if (item.steps.includes("format"))
        expect(item.counts?.length).toBeGreaterThan(0);
      if (item.steps.includes("videoFormat"))
        expect(item.durations?.length).toBeGreaterThan(0);
      if (item.steps.includes("source")) expect(item.source).toBeDefined();
      if (item.steps.includes("references"))
        expect(item.references).toBeDefined();
    }
  });
});

describe("isHttpUrl", () => {
  it("acepta http(s) y rechaza otros esquemas o texto", () => {
    expect(isHttpUrl(" https://cafe.cl/menu ")).toBe(true);
    expect(isHttpUrl("http://cafe.cl")).toBe(true);
    expect(isHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isHttpUrl("cafe.cl")).toBe(false);
    expect(isHttpUrl("")).toBe(false);
  });
});

describe("stepComplete", () => {
  it("exige el mínimo de referencias, origen, URL e idioma", () => {
    const variations = option("imageVariations");
    expect(
      stepComplete(variations, "references", state("imageVariations", {})),
    ).toBe(false);
    expect(
      stepComplete(
        variations,
        "references",
        state("imageVariations", { references: [ids[0]!] }),
      ),
    ).toBe(true);
    const translate = option("translateEmail");
    expect(stepComplete(translate, "source", state("translateEmail", {}))).toBe(
      false,
    );
    expect(
      stepComplete(
        translate,
        "language",
        state("translateEmail", { language: "en" }),
      ),
    ).toBe(true);
    expect(
      stepComplete(
        option("urlToBlog"),
        "url",
        state("urlToBlog", { url: "nope" }),
      ),
    ).toBe(false);
  });

  it("el brief es opcional solo donde corresponde", () => {
    expect(
      stepComplete(
        option("createEmail"),
        "brief",
        state("createEmail", { brief: "  " }),
      ),
    ).toBe(false);
    expect(
      stepComplete(option("urlToEmail"), "brief", state("urlToEmail", {})),
    ).toBe(true);
  });
});

describe("mensajes del asistente", () => {
  const filled: Partial<WizardState> = {
    references: ids,
    source: ids[1]!,
    url: "https://cafe.cl/menu",
    language: "en",
    brief: "latte de otoño",
  };

  it.each([
    ["es", es],
    ["en", en],
    ["pt-BR", ptBR],
  ])(
    "%s formatea títulos, pasos y pedidos de cada método",
    (locale, messages) => {
      const t = createTranslator({
        locale,
        messages: messages as AbstractIntlMessages,
        namespace: "createContent",
      }) as (key: string, values?: Record<string, string | number>) => string;
      for (const item of CONTENT_OPTIONS) {
        expect(t(`options.${item.id}.title`)).not.toContain("options.");
        for (const step of item.steps)
          expect(t(`steps.${step}`)).not.toContain("steps.");
        const { key, values } = createRequest(item, state(item.id, filled));
        const text = t(`request.${key}`, values);
        expect(text).not.toMatch(/[{}]|none/);
        if (item.steps.includes("brief"))
          expect(text).toContain("latte de otoño");
      }
    },
  );
});

describe("createRequest", () => {
  it("arma el pedido de imágenes con cantidad, formato y referencias", () => {
    const request = createRequest(
      option("createImage"),
      state("createImage", {
        ratio: "feed",
        count: 2,
        brief: "  latte de otoño ",
        references: ids,
      }),
    );
    expect(request.key).toBe("image");
    expect(request.values).toMatchObject({
      brief: "latte de otoño",
      count: 2,
      ratio: "4:5",
      references: ids.join(", "),
      imageUrls: "none",
    });
  });

  it("separa las imágenes de producto externas de los assets", () => {
    const url = "https://cdn.cafe.cl/latte.png";
    const request = createRequest(
      option("productShowcase"),
      state("productShowcase", { references: [ids[0]!, url] }),
    );
    expect(request.values).toMatchObject({
      references: ids[0],
      imageUrls: url,
      brief: "none",
    });
  });

  it("arma la traducción y el AI UGC con sus datos", () => {
    expect(
      createRequest(
        option("translateVideo"),
        state("translateVideo", { source: ids[0]!, language: "pt" }),
      ),
    ).toMatchObject({
      key: "translate",
      values: { source: ids[0], language: "pt" },
    });
    const ugc = createRequest(
      option("aiUgc"),
      state("aiUgc", {
        actorId: "mateo",
        duration: 6,
        ratio: "landscape",
        brief: "Probé este café",
      }),
    );
    expect(ugc).toMatchObject({
      key: "ugc",
      values: {
        actor: "mateo",
        duration: 6,
        ratio: "16:9",
        brief: "Probé este café",
        references: "none",
      },
    });
  });

  it("recorta el guion al límite del método", () => {
    const request = createRequest(
      option("aiUgc"),
      state("aiUgc", { brief: "a".repeat(400) }),
    );
    expect(String(request.values.brief)).toHaveLength(300);
  });

  it("pide dos frames en primer y último frame, y el idioma en subtítulos", () => {
    const frames = option("firstLastFrame");
    expect(
      stepComplete(
        frames,
        "references",
        state("firstLastFrame", { references: [ids[0]!] }),
      ),
    ).toBe(false);
    expect(
      createRequest(frames, state("firstLastFrame", { references: ids })),
    ).toMatchObject({
      key: "firstLastFrame",
      values: { references: ids.join(", "), brief: "none" },
    });
    expect(
      createRequest(
        option("addCaptions"),
        state("addCaptions", { source: ids[0]!, language: "es" }),
      ),
    ).toMatchObject({
      key: "addCaptions",
      values: { source: ids[0], language: "es" },
    });
  });

  it("rechaza pasos incompletos", () => {
    expect(() =>
      createRequest(
        option("createBlog"),
        state("createBlog", { brief: "   " }),
      ),
    ).toThrow();
    expect(() =>
      createRequest(
        option("urlToImage"),
        state("urlToImage", { url: "ftp://x" }),
      ),
    ).toThrow();
    expect(() =>
      createRequest(option("cloneVideo"), state("cloneVideo", {})),
    ).toThrow();
  });
});
