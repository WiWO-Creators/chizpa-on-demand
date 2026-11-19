import { describe, expect, it } from "vitest";
import { createBrandSchema, isValidTimezone, normalizeWebsiteUrl, updateBrandSchema } from "./brands";

describe("normalizeWebsiteUrl", () => {
  it("agrega https cuando falta el protocolo", () => {
    expect(normalizeWebsiteUrl(" chizpa.com ")).toBe("https://chizpa.com");
  });

  it("respeta http y https existentes", () => {
    expect(normalizeWebsiteUrl("http://a.cl")).toBe("http://a.cl");
    expect(normalizeWebsiteUrl("HTTPS://a.cl")).toBe("HTTPS://a.cl");
  });

  it("deja vacío lo vacío", () => {
    expect(normalizeWebsiteUrl("   ")).toBe("");
  });
});

describe("createBrandSchema", () => {
  it("acepta nombre y web sin protocolo", () => {
    expect(createBrandSchema.parse({ name: "Café", websiteUrl: "cafe.cl" })).toEqual({
      name: "Café",
      websiteUrl: "https://cafe.cl",
    });
  });

  it("rechaza nombre vacío, web inválida y protocolos no http", () => {
    expect(createBrandSchema.safeParse({ name: "  " }).success).toBe(false);
    expect(createBrandSchema.safeParse({ name: "A", websiteUrl: "no es web" }).success).toBe(false);
    expect(createBrandSchema.safeParse({ name: "A", websiteUrl: "javascript:alert(1)" }).success).toBe(false);
  });
});

describe("updateBrandSchema", () => {
  it("valida color e idioma", () => {
    expect(updateBrandSchema.safeParse({ iconColor: "#4f00be", contentLanguage: "es" }).success).toBe(true);
    expect(updateBrandSchema.safeParse({ iconColor: "morado" }).success).toBe(false);
    expect(updateBrandSchema.safeParse({ contentLanguage: "klingon" }).success).toBe(false);
  });
});

describe("isValidTimezone", () => {
  it("reconoce zonas IANA", () => {
    expect(isValidTimezone("America/Santiago")).toBe(true);
    expect(isValidTimezone("Marte/Base")).toBe(false);
  });
});
