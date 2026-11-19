import { describe, expect, it } from "vitest";
import {
  brandColorsSchema,
  brandFontsSchema,
  brandImageRejection,
  computeDnaScore,
  DNA_SCORE_WEIGHTS,
  DNA_SECTIONS,
  dnaSignals,
  productSchema,
  sectionGap,
  type DnaScoreInput,
} from "./brand-dna";

const empty: DnaScoreInput = {
  description: null,
  websiteUrl: null,
  logoKey: null,
  colorCount: 0,
  fontCount: 0,
  productCount: 0,
  toneOfVoice: null,
  targetAudience: null,
  idealCustomer: null,
  whatYouSell: null,
  uniqueSellingPoints: [],
  painPoints: [],
  keywords: [],
};

describe("Brand DNA Score", () => {
  it("los pesos suman 100", () => {
    expect(Object.values(DNA_SCORE_WEIGHTS).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("vale 0 sin datos y 100 completo", () => {
    expect(computeDnaScore(empty)).toBe(0);
    expect(
      computeDnaScore({
        description: "Café",
        websiteUrl: "https://a.cl",
        logoKey: "k",
        colorCount: 2,
        fontCount: 1,
        productCount: 1,
        toneOfVoice: "Cercano",
        targetAudience: null,
        idealCustomer: "Oficinistas",
        whatYouSell: "Café",
        uniqueSellingPoints: ["Origen"],
        painPoints: ["Sueño"],
        keywords: ["café"],
      }),
    ).toBe(100);
  });

  it("ignora textos en blanco", () => {
    expect(computeDnaScore({ ...empty, description: "   ", colorCount: 1 })).toBe(DNA_SCORE_WEIGHTS.colors);
  });
});

describe("secciones", () => {
  it("cubren todas las señales una sola vez", () => {
    const keys = Object.values(DNA_SECTIONS).flat();
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.sort()).toEqual(Object.keys(DNA_SCORE_WEIGHTS).sort());
  });

  it("identidad, visual, voz y productos completos superan el 50 %", () => {
    const score = computeDnaScore({
      ...empty,
      description: "Café",
      websiteUrl: "https://a.cl",
      logoKey: "k",
      colorCount: 1,
      fontCount: 1,
      toneOfVoice: "Cercano",
      idealCustomer: "Oficinistas",
      productCount: 1,
    });
    expect(score).toBeGreaterThan(50);
  });

  it("calcula lo que falta por sección", () => {
    const signals = dnaSignals({ ...empty, description: "Café" });
    expect(sectionGap(signals, "identity")).toBe(DNA_SCORE_WEIGHTS.websiteUrl);
    expect(sectionGap(signals, "products")).toBe(DNA_SCORE_WEIGHTS.products);
  });
});

describe("imágenes de marca", () => {
  it("acepta SVG solo como logo y respeta el tamaño por propósito", () => {
    expect(brandImageRejection("logo", "image/svg+xml", 1000)).toBeNull();
    expect(brandImageRejection("product", "image/svg+xml", 1000)).toBe("type");
    expect(brandImageRejection("logo", "image/png", 6 * 1024 * 1024)).toBe("size");
    expect(brandImageRejection("product", "image/png", 6 * 1024 * 1024)).toBeNull();
    expect(brandImageRejection("product", "application/pdf", 10)).toBe("type");
  });

  it("exige al menos una imagen por producto", () => {
    expect(productSchema.safeParse({ title: "Latte", images: [] }).success).toBe(false);
    expect(productSchema.safeParse({ title: "Latte", images: ["k"] }).success).toBe(true);
  });
});

describe("validación de identidad visual", () => {
  it("acepta HEX de 6 dígitos y rechaza otros formatos", () => {
    expect(brandColorsSchema.safeParse({ colors: [{ hex: "#C8102E" }] }).success).toBe(true);
    expect(brandColorsSchema.safeParse({ colors: [{ hex: "red" }] }).success).toBe(false);
  });

  it("rechaza nombres de fuente con caracteres raros", () => {
    expect(brandFontsSchema.safeParse({ heading: "Playfair Display" }).success).toBe(true);
    expect(brandFontsSchema.safeParse({ heading: "x');alert(1)" }).success).toBe(false);
  });
});
