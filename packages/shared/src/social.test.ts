import { describe, expect, it } from "vitest";
import {
  captionLength,
  commonPostTypes,
  createSocialPostSchema,
  fromProviderPlatform,
  isSocialPlatform,
  platformLabel,
  platformLimitIssue,
  platformLimits,
  platformsToShow,
  postTypesFor,
  publishFromLibrarySchema,
  SOCIAL_PLATFORM_REGISTRY,
  toProviderPlatform,
} from "./social";

const ASSET = "00000000-0000-4000-8000-000000000001";

describe("registro de redes", () => {
  it("cada red conocida tiene ficha completa y sin ids repetidos", () => {
    const ids = SOCIAL_PLATFORM_REGISTRY.map((spec) => spec.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["instagram", "x", "bluesky", "googlebusiness"]));
    for (const spec of SOCIAL_PLATFORM_REGISTRY) {
      expect(spec.captionLimit).toBeGreaterThan(0);
      expect(spec.maxMedia).toBeGreaterThan(0);
      expect(isSocialPlatform(spec.id)).toBe(true);
    }
  });

  it("Bluesky: 300 grafemas, 4 piezas y feed", () => {
    expect(platformLimits("bluesky")).toEqual({ captionLimit: 300, maxMedia: 4, measure: "graphemes" });
    expect(captionLength("👨‍👩‍👧 hola", "bluesky")).toBe(6);
    expect(platformLimitIssue(["bluesky"], "a".repeat(301), 1)).toEqual({ platform: "bluesky", reason: "caption" });
    expect(platformLimitIssue(["bluesky"], "ok", 5)).toEqual({ platform: "bluesky", reason: "media" });
    expect(postTypesFor("bluesky", "image")).toEqual(["feed"]);
  });

  it("Google Business admite una imagen y ningún video", () => {
    expect(postTypesFor("googlebusiness", "video")).toEqual([]);
    expect(platformLimitIssue(["googlebusiness"], "", 2)).toEqual({ platform: "googlebusiness", reason: "media" });
  });

  it("una red desconocida usa límites seguros y nombre capitalizado", () => {
    expect(platformLimits("mastodon")).toEqual({ captionLimit: 280, maxMedia: 1, measure: "characters" });
    expect(platformLabel("mastodon")).toBe("Mastodon");
    expect(postTypesFor("mastodon", "image")).toEqual(["feed"]);
    expect(postTypesFor("mastodon", "carousel")).toEqual([]);
    expect(commonPostTypes(["mastodon", "bluesky"], "image")).toEqual(["feed"]);
  });

  it("traduce los ids de Zernio (X es twitter) en ambos sentidos", () => {
    expect(toProviderPlatform("x")).toBe("twitter");
    expect(fromProviderPlatform("twitter")).toBe("x");
    expect(toProviderPlatform("bluesky")).toBe("bluesky");
    expect(fromProviderPlatform("mastodon")).toBe("mastodon");
  });

  it("acepta redes nuevas pero no Ads ni proveedores no sociales", () => {
    expect(isSocialPlatform("mastodon")).toBe(true);
    for (const value of ["meta_ads", "metaads", "googleads", "wordpress", "shopify", "", "A", "../x", 3, null]) {
      expect(isSocialPlatform(value)).toBe(false);
    }
  });

  it("muestra las conocidas y, al final, las conectadas sin ficha", () => {
    const shown = platformsToShow(["mastodon", "bluesky", "mastodon"]);
    expect(shown.slice(-1)).toEqual(["mastodon"]);
    expect(shown.filter((platform) => platform === "bluesky")).toHaveLength(1);
  });

  it("los esquemas aceptan una red nueva con límites por defecto", () => {
    const post = { platform: "mastodon", caption: "hola", scheduledAt: "2026-12-01T10:00:00Z", assetIds: [ASSET] };
    expect(createSocialPostSchema.safeParse(post).success).toBe(true);
    expect(createSocialPostSchema.safeParse({ ...post, platform: "meta_ads" }).success).toBe(false);
    expect(createSocialPostSchema.safeParse({ ...post, caption: "a".repeat(281) }).success).toBe(false);
  });
});

describe("límites por red", () => {
  it("cuenta como cada red: X pondera enlaces y emoji, YouTube cuenta bytes", () => {
    expect(captionLength("Hola 👋", "instagram")).toBe(6);
    expect(captionLength("Hola 👋", "x")).toBe(7);
    expect(captionLength("Mira https://example.com/una/ruta/muy/larga", "x")).toBe(5 + 23);
    expect(captionLength("café", "youtube")).toBe(5);
  });

  it("detecta el caption largo y el exceso de piezas", () => {
    expect(platformLimitIssue(["instagram", "x"], "a".repeat(300), 1)).toEqual({ platform: "x", reason: "caption" });
    expect(platformLimitIssue(["pinterest"], "", 6)).toEqual({ platform: "pinterest", reason: "media" });
    expect(platformLimitIssue(["instagram", "linkedin"], "a".repeat(2_000), 3)).toBeNull();
  });

  it("admite posts de solo texto solo donde la red lo permite y con caption", () => {
    const base = { caption: "hola", scheduledAt: "2026-12-01T10:00:00Z", assetIds: [] };
    expect(createSocialPostSchema.safeParse({ ...base, platform: "bluesky" }).success).toBe(true);
    expect(createSocialPostSchema.safeParse({ ...base, platform: "instagram" }).success).toBe(false);
    expect(createSocialPostSchema.safeParse({ ...base, platform: "bluesky", caption: "" }).success).toBe(false);
    const { assetIds: _omitted, ...withoutAssets } = base;
    expect(createSocialPostSchema.safeParse({ ...withoutAssets, platform: "x" }).success).toBe(true);
  });

  it("los esquemas rechazan lo que la red no admite", () => {
    const post = { platform: "threads", caption: "a".repeat(501), scheduledAt: "2026-12-01T10:00:00Z", assetIds: [ASSET] };
    expect(createSocialPostSchema.safeParse(post).success).toBe(false);
    expect(createSocialPostSchema.safeParse({ ...post, caption: "a".repeat(500) }).success).toBe(true);
    const library = { platforms: ["youtube"], postType: "feed", assetIds: [ASSET, ASSET.replace(/1$/, "2")] };
    expect(publishFromLibrarySchema.safeParse(library).error?.issues[0]?.message).toMatch(/YouTube admite hasta 1/);
  });
});
