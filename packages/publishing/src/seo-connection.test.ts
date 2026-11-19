import { describe, expect, it } from "vitest";
import type { SeoConnectionRow } from "./seo-articles";
import { publicSeoConnection, sealSeoConnection, seoDestination } from "./seo-connection";

const KEY = Buffer.alloc(32, 7).toString("base64");

/** Fila guardada a partir de valores sellados. */
const asRow = (sealed: ReturnType<typeof sealSeoConnection>["sealed"]): SeoConnectionRow => ({
  id: crypto.randomUUID(),
  brandId: crypto.randomUUID(),
  accountId: null,
  ...sealed,
  createdAt: new Date(),
  updatedAt: new Date(),
});

describe("conexión SEO", () => {
  it("cifra la contraseña de WordPress y la recupera para publicar", () => {
    const { sealed } = sealSeoConnection({ provider: "wordpress", siteUrl: "https://wp.example.com", username: "ana", appPassword: "abcd efgh" }, KEY, null);
    expect(JSON.stringify(sealed)).not.toContain("abcd efgh");
    const row = asRow(sealed);
    expect(seoDestination(row, KEY)).toMatchObject({ provider: "wordpress", appPassword: "abcd efgh" });
    expect(publicSeoConnection(row)).toMatchObject({ provider: "wordpress", target: "https://wp.example.com", publishKey: null });
  });

  it("genera el secreto del webhook solo si falta", () => {
    const generated = sealSeoConnection({ provider: "webhook", url: "https://hooks.example.com/x" }, KEY, null);
    expect(generated.webhookSecret).toHaveLength(32);
    expect(seoDestination(asRow(generated.sealed), KEY)).toMatchObject({ secret: generated.webhookSecret });
    expect(sealSeoConnection({ provider: "webhook", url: "https://hooks.example.com/x", secret: "s".repeat(20) }, KEY, null).webhookSecret).toBeNull();
  });

  it("conserva la clave de lectura del destino custom", () => {
    const first = asRow(sealSeoConnection({ provider: "custom", blogPageUrl: "https://example.com/blog" }, KEY, null).sealed);
    const again = sealSeoConnection({ provider: "custom", blogPageUrl: "https://example.com/news" }, KEY, first).sealed;
    expect(again.config.publishKey).toBe(first.config.publishKey);
  });
});
