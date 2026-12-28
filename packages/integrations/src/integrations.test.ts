import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { credentialKeysFromEnv, decryptSecret, encryptSecret, hmacHex, reencryptSecret, rotateSecret, sealedVersion, verifyHmac } from "./crypto";
import { socialProviderFromEnv } from "./index";
import { checkZernioEvent, createFakeSocialProvider, createZernioProvider, verifyZernioSignature } from "./social";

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

  it("rota por versión: cifra con la actual y descifra según el prefijo", () => {
    const keyV2 = randomBytes(32).toString("base64");
    const legacy = encryptSecret("viejo", KEY);
    expect(legacy.startsWith("v1:")).toBe(true);
    const ring = credentialKeysFromEnv({ CREDENTIALS_ENCRYPTION_KEY: KEY, CREDENTIALS_ENCRYPTION_KEY_V2: keyV2 })!;
    expect(ring.current).toBe(2);
    const fresh = encryptSecret("nuevo", ring);
    expect(fresh.startsWith("v2:")).toBe(true);
    expect(decryptSecret(legacy, ring)).toBe("viejo");
    expect(decryptSecret(fresh, ring)).toBe("nuevo");
    expect(() => decryptSecret(fresh, KEY)).toThrow(/v2/);
    const migrated = reencryptSecret(legacy, ring);
    expect(migrated.startsWith("v2:")).toBe(true);
    expect(decryptSecret(migrated, ring)).toBe("viejo");
  });

  it("rotateSecret es idempotente y falla si falta la clave de la versión vieja", () => {
    const keyV2 = randomBytes(32).toString("base64");
    const legacy = encryptSecret("viejo", KEY);
    const ring = credentialKeysFromEnv({ CREDENTIALS_ENCRYPTION_KEY: KEY, CREDENTIALS_ENCRYPTION_KEY_V2: keyV2 })!;
    expect(sealedVersion(legacy)).toBe(1);
    expect(sealedVersion("sin-formato")).toBeNull();
    const rotated = rotateSecret(legacy, ring)!;
    expect(rotated.startsWith("v2:")).toBe(true);
    expect(decryptSecret(rotated, ring)).toBe("viejo");
    expect(rotateSecret(rotated, ring)).toBeNull();
    expect(() => rotateSecret(legacy, { current: 2, keys: { 2: keyV2 } })).toThrow(/v1/);
  });

  it("lee las claves del entorno y valida la versión actual", () => {
    expect(credentialKeysFromEnv({})).toBeNull();
    expect(credentialKeysFromEnv({ CREDENTIALS_ENCRYPTION_KEY: KEY })).toEqual({ current: 1, keys: { 1: KEY } });
    const both = { CREDENTIALS_ENCRYPTION_KEY: KEY, CREDENTIALS_ENCRYPTION_KEY_V2: KEY, CREDENTIALS_ENCRYPTION_KEY_CURRENT: "1" };
    expect(credentialKeysFromEnv(both)?.current).toBe(1);
    expect(() => credentialKeysFromEnv({ ...both, CREDENTIALS_ENCRYPTION_KEY_CURRENT: "3" })).toThrow(/versión 3/);
  });

  it("verifica firmas HMAC sin aceptar firmas ajenas", () => {
    const signature = hmacHex("{}", "s3cret");
    expect(verifyHmac("{}", signature, "s3cret")).toBe(true);
    expect(verifyHmac("{ }", signature, "s3cret")).toBe(false);
    expect(verifyHmac("{}", "abc", "s3cret")).toBe(false);
    expect(verifyZernioSignature("{}", null, "s3cret")).toBe(false);
  });
});

describe("eventos del webhook de Zernio", () => {
  const now = new Date("2026-11-23T12:00:00Z");
  const at = (offsetMs: number) => new Date(now.getTime() + offsetMs).toISOString();

  it("acepta un evento reciente y devuelve su id", () => {
    expect(checkZernioEvent({ id: "evt1", timestamp: at(-60_000) }, now, 3_600)).toEqual({ ok: true, eventId: "evt1" });
  });

  it("rechaza eventos vencidos, del futuro o sin id/timestamp", () => {
    expect(checkZernioEvent({ id: "e", timestamp: at(-7_200_000) }, now, 3_600)).toEqual({ ok: false, reason: "stale" });
    expect(checkZernioEvent({ id: "e", timestamp: at(10 * 60_000) }, now, 3_600)).toEqual({ ok: false, reason: "stale" });
    expect(checkZernioEvent({ timestamp: at(0) }, now, 3_600)).toEqual({ ok: false, reason: "malformed" });
    expect(checkZernioEvent({ id: "e" }, now, 3_600)).toEqual({ ok: false, reason: "malformed" });
    expect(checkZernioEvent({ id: "e", timestamp: "ayer" }, now, 3_600)).toEqual({ ok: false, reason: "malformed" });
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

  it("Zernio traduce X a twitter al conectar y publicar, y vuelve a x al leer la cuenta", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      Response.json(
        url.includes("/v1/connect/")
          ? { authUrl: "https://z.test/auth" }
          : url.includes("/v1/accounts")
            ? { accounts: [{ _id: "acc1", platform: "twitter", username: "marca" }] }
            : { post: { _id: "post1", status: "published" } },
      ),
    );
    const provider = createZernioProvider({ apiKey: "k", baseUrl: "https://z.test/api", timeoutMs: 1_000, fetch: fetchMock as unknown as typeof fetch });
    await provider.connectUrl({ profileId: "p1", platform: "x", redirectUrl: "https://app.test/cb" });
    expect(await provider.getAccount("p1", "acc1")).toMatchObject({ platform: "x", username: "marca" });
    await provider.publish({ accountId: "acc1", platform: "x", caption: "Hola", media: [], metadata: {} });
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![0]).toContain("/v1/connect/twitter?");
    expect(JSON.parse(calls[2]![1].body as string)).toMatchObject({ platforms: [{ platform: "twitter", accountId: "acc1" }] });
  });

  it("Zernio conecta y publica en Bluesky, una red fuera de las ocho originales", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      Response.json(url.includes("/v1/connect/") ? { authUrl: "https://z.test/auth" } : { post: { _id: "post1", status: "published" } }),
    );
    const provider = createZernioProvider({ apiKey: "k", baseUrl: "https://z.test/api", timeoutMs: 1_000, fetch: fetchMock as unknown as typeof fetch });
    await provider.connectUrl({ profileId: "p1", platform: "bluesky", redirectUrl: "https://app.test/cb" });
    await provider.publish({ accountId: "acc1", platform: "bluesky", caption: "Hola", media: [], metadata: {} });
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![0]).toContain("/v1/connect/bluesky?");
    expect(JSON.parse(calls[1]![1].body as string)).toMatchObject({ platforms: [{ platform: "bluesky", accountId: "acc1" }] });
  });

  it("el falso soporta cualquier red, incluidas las nuevas", async () => {
    const provider = createFakeSocialProvider();
    const url = new URL(await provider.connectUrl({ profileId: "p1", platform: "googlebusiness", redirectUrl: "https://app.test/cb" }));
    expect(await provider.getAccount("p1", url.searchParams.get("accountId")!)).toMatchObject({ platform: "googlebusiness" });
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

  it("Zernio lista y elige la página, la organización o el tablero", async () => {
    const replies: Record<string, unknown> = {
      "GET /api/v1/accounts/a1/facebook-page": { pages: [{ id: "p1", name: "Café", username: "cafe" }, { id: "p2", name: "Tienda", category: "Tienda" }], selectedPageId: "p2" },
      "GET /api/v1/accounts/a1/linkedin-organizations": { organizations: [{ id: "o1", localizedName: "Café SpA", vanityName: "cafe-spa" }] },
      "GET /api/v1/accounts/a1/pinterest-boards": { boards: [{ id: "b1", name: "Ideas", description: "" }] },
    };
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => Response.json(replies[`${init.method} ${new URL(url).pathname}`] ?? { message: "ok" }));
    const provider = createZernioProvider({ apiKey: "k", baseUrl: "https://z.test/api", timeoutMs: 1_000, fetch: fetchMock as unknown as typeof fetch });

    await expect(provider.listDestinations("a1", "facebook-page")).resolves.toEqual({
      options: [
        { id: "p1", name: "Café", detail: "@cafe" },
        { id: "p2", name: "Tienda", detail: "Tienda" },
      ],
      selectedId: "p2",
    });
    await expect(provider.listDestinations("a1", "linkedin-organization")).resolves.toEqual({
      options: [{ id: "o1", name: "Café SpA", detail: "cafe-spa" }],
      selectedId: null,
    });
    await expect(provider.listDestinations("a1", "pinterest-board")).resolves.toEqual({ options: [{ id: "b1", name: "Ideas", detail: null }], selectedId: null });

    await provider.selectDestination("a1", "facebook-page", { id: "p1", name: "Café", detail: null });
    await provider.selectDestination("a1", "linkedin-organization", null);
    await provider.selectDestination("a1", "pinterest-board", { id: "b1", name: "Ideas", detail: null });
    const puts = fetchMock.mock.calls.filter(([, init]) => init.method === "PUT").map(([url, init]) => [new URL(url).pathname, JSON.parse(String(init.body))]);
    expect(puts).toEqual([
      ["/api/v1/accounts/a1/facebook-page", { selectedPageId: "p1" }],
      ["/api/v1/accounts/a1/linkedin-organization", { accountType: "personal" }],
      ["/api/v1/accounts/a1/pinterest-boards", { defaultBoardId: "b1", defaultBoardName: "Ideas" }],
    ]);
    await expect(provider.selectDestination("a1", "facebook-page", null)).rejects.toThrow("Falta el destino.");
  });
});
