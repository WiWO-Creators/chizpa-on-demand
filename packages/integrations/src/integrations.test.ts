import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { decryptSecret, encryptSecret, hmacHex, verifyHmac } from "./crypto";
import { socialProviderFromEnv } from "./index";
import { createFakeSocialProvider, createZernioProvider, verifyZernioSignature } from "./social";

const KEY = randomBytes(32).toString("base64");

describe("cifrado de secretos", () => {
  it("cifra y descifra con la misma clave", () => {
    const sealed = encryptSecret("app-password 123", KEY);
    expect(sealed.startsWith("v1:")).toBe(true);
    expect(sealed).not.toContain("app-password");
    expect(decryptSecret(sealed, KEY)).toBe("app-password 123");
  });

  it("rechaza otra clave, un texto alterado o una clave corta", () => {
    const sealed = encryptSecret("secreto", KEY);
    expect(() => decryptSecret(sealed, randomBytes(32).toString("base64"))).toThrow();
    expect(() => decryptSecret(`${sealed.slice(0, -2)}xx`, KEY)).toThrow();
    expect(() => decryptSecret("v2:a:b:c", KEY)).toThrow();
    expect(() => encryptSecret("x", "corta")).toThrow(/32 bytes/);
  });

  it("verifica firmas HMAC sin aceptar firmas ajenas", () => {
    const signature = hmacHex("{}", "s3cret");
    expect(verifyHmac("{}", signature, "s3cret")).toBe(true);
    expect(verifyHmac("{ }", signature, "s3cret")).toBe(false);
    expect(verifyHmac("{}", "abc", "s3cret")).toBe(false);
    expect(verifyZernioSignature("{}", null, "s3cret")).toBe(false);
  });
});

describe("proveedor social", () => {
  it("usa el falso salvo que se pida Zernio con clave", () => {
    expect(socialProviderFromEnv({}).name).toBe("fake");
    expect(() => socialProviderFromEnv({ SOCIAL_PROVIDER: "zernio" })).toThrow(/ZERNIO_API_KEY/);
    expect(socialProviderFromEnv({ SOCIAL_PROVIDER: "zernio", ZERNIO_API_KEY: "k" }).name).toBe("zernio");
  });

  it("el falso vuelve al callback con una cuenta verificable", async () => {
    const provider = createFakeSocialProvider();
    const url = new URL(await provider.connectUrl({ profileId: "p1", platform: "instagram", redirectUrl: "https://app.test/cb?state=abc" }));
    expect(url.searchParams.get("state")).toBe("abc");
    const accountId = url.searchParams.get("accountId")!;
    expect(await provider.getAccount("p1", accountId)).toMatchObject({ platform: "instagram", username: "demo_instagram" });
    expect(await provider.getAccount("p1", "otra-cosa")).toBeNull();
  });

  it("Zernio publica con la cuenta y traduce el estado", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ post: { _id: "post1", status: "published", platforms: [{ status: "published", platformPostUrl: "https://ig/p/1" }] } }),
    );
    const provider = createZernioProvider({ apiKey: "k", baseUrl: "https://z.test/api", timeoutMs: 1_000, fetch: fetchMock as unknown as typeof fetch });
    const result = await provider.publish({
      accountId: "acc1",
      platform: "instagram",
      caption: "Hola",
      media: [{ type: "image", url: "https://cdn/x.png" }],
      metadata: { postId: "abc" },
    });
    expect(result).toEqual({ externalPostId: "post1", status: "published", url: "https://ig/p/1", error: null });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://z.test/api/v1/posts");
    expect(JSON.parse(init.body as string)).toMatchObject({ publishNow: true, platforms: [{ platform: "instagram", accountId: "acc1" }] });
  });

  it("Zernio lee analytics del perfil y descarta métricas no numéricas", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        posts: [{ _id: "p1", platform: "instagram", publishedAt: "2026-11-01T10:00:00Z", platformPostUrl: "https://ig/p/1", analytics: { likes: 12, reach: 300, note: "x" } }],
      }),
    );
    const provider = createZernioProvider({ apiKey: "k", baseUrl: "https://z.test/api", timeoutMs: 1_000, fetch: fetchMock as unknown as typeof fetch });
    const posts = await provider.postAnalytics({ profileId: "prof", platform: "instagram", fromDate: "2026-10-01", limit: 10 });
    expect(posts).toEqual([{ externalPostId: "p1", platform: "instagram", publishedAt: "2026-11-01T10:00:00Z", url: "https://ig/p/1", metrics: { likes: 12, reach: 300 } }]);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    const query = new URL(url).searchParams;
    expect(query.get("profileId")).toBe("prof");
    expect(query.get("platform")).toBe("instagram");
    expect(query.get("fromDate")).toBe("2026-10-01");
    expect(query.has("toDate")).toBe(false);
  });

  it("Zernio propaga errores y tolera desconectar dos veces", async () => {
    const fetchMock = vi.fn(async () => Response.json({ error: "not found" }, { status: 404 }));
    const provider = createZernioProvider({ apiKey: "k", baseUrl: "https://z.test/api", timeoutMs: 1_000, fetch: fetchMock as unknown as typeof fetch });
    await expect(provider.disconnect("acc1")).resolves.toBeUndefined();
    await expect(provider.createProfile("Marca", "b1")).rejects.toThrow("not found");
  });
});
