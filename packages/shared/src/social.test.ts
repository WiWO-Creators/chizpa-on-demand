import { describe, expect, it } from "vitest";
import { captionLength, createSocialPostSchema, platformLimitIssue, publishFromLibrarySchema } from "./social";

const ASSET = "00000000-0000-4000-8000-000000000001";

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

  it("los esquemas rechazan lo que la red no admite", () => {
    const post = { platform: "threads", caption: "a".repeat(501), scheduledAt: "2026-12-01T10:00:00Z", assetIds: [ASSET] };
    expect(createSocialPostSchema.safeParse(post).success).toBe(false);
    expect(createSocialPostSchema.safeParse({ ...post, caption: "a".repeat(500) }).success).toBe(true);
    const library = { platforms: ["youtube"], postType: "feed", assetIds: [ASSET, ASSET.replace(/1$/, "2")] };
    expect(publishFromLibrarySchema.safeParse(library).error?.issues[0]?.message).toMatch(/youtube admite hasta 1/);
  });
});
