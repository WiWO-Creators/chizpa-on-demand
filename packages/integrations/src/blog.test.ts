import { describe, expect, it, vi } from "vitest";
import { type BlogArticle, BlogPublishError, markdownToHtml, publishBlogArticle, verifyWordPress } from "./blog";
import { hmacHex } from "./crypto";
import { assertPublicUrl, isPrivateIp, UnsafeUrlError } from "./safe-url";

const ARTICLE: BlogArticle = {
  id: "a1",
  title: "Cómo preparar café",
  slug: "como-preparar-cafe",
  metaTitle: null,
  metaDescription: "Guía corta",
  bodyMd: "# Hola\n\n<script>alert(1)</script>",
  coverUrl: null,
};
const allowAll = async () => undefined;

/**
 * Fetch falso que registra las llamadas y responde en orden.
 * @param responses Respuestas a devolver.
 */
function fakeFetch(...responses: Response[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return responses.shift() ?? new Response(null, { status: 500 });
  });
  return { calls, fetch: impl as unknown as typeof fetch };
}

describe("blog", () => {
  it("convierte Markdown sin dejar pasar HTML crudo", () => {
    const html = markdownToHtml(ARTICLE.bodyMd);
    expect(html).toContain("<h1>Hola</h1>");
    expect(html).not.toContain("<script>");
  });

  it("firma el webhook con HMAC sobre timestamp y cuerpo", async () => {
    const { calls, fetch } = fakeFetch(Response.json({ url: "https://blog.example.com/como-preparar-cafe" }));
    const now = () => new Date("2026-11-19T12:00:00Z");
    const result = await publishBlogArticle({ provider: "webhook", url: "https://hooks.example.com/x", secret: "s".repeat(20) }, ARTICLE, {
      timeoutMs: 1_000,
      fetch,
      checkUrl: allowAll,
      now,
    });
    expect(result.liveUrl).toBe("https://blog.example.com/como-preparar-cafe");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers["x-chizpa-timestamp"]).toBe("1795089600");
    expect(headers["x-chizpa-signature"]).toBe(`sha256=${hmacHex(`1795089600.${String(calls[0]!.init.body)}`, "s".repeat(20))}`);
    expect(calls[0]!.init.redirect).toBe("manual");
  });

  it("publica en WordPress y marca credenciales rechazadas", async () => {
    const wp = { provider: "wordpress" as const, siteUrl: "https://wp.example.com", username: "ana", appPassword: "abcd efgh ijkl" };
    const ok = fakeFetch(Response.json({ id: 9, link: "https://wp.example.com/como-preparar-cafe/" }));
    const result = await publishBlogArticle(wp, ARTICLE, { timeoutMs: 1_000, fetch: ok.fetch, checkUrl: allowAll });
    expect(result.liveUrl).toBe("https://wp.example.com/como-preparar-cafe/");
    expect(ok.calls[0]!.url).toBe("https://wp.example.com/wp-json/wp/v2/posts");
    expect(JSON.parse(String(ok.calls[0]!.init.body))).toMatchObject({ slug: "como-preparar-cafe", status: "publish" });

    const denied = fakeFetch(new Response(null, { status: 401 }));
    await expect(verifyWordPress(wp, { timeoutMs: 1_000, fetch: denied.fetch, checkUrl: allowAll })).rejects.toMatchObject({ auth: true });
  });

  it("custom arma la URL con la página del blog", async () => {
    const result = await publishBlogArticle({ provider: "custom", blogPageUrl: "https://example.com/blog" }, ARTICLE, { timeoutMs: 1_000 });
    expect(result.liveUrl).toBe("https://example.com/blog/como-preparar-cafe");
  });

  it("propaga errores del destino", async () => {
    const failing = fakeFetch(new Response("boom", { status: 502 }));
    await expect(
      publishBlogArticle({ provider: "webhook", url: "https://hooks.example.com/x", secret: "s".repeat(20) }, ARTICLE, {
        timeoutMs: 1_000,
        fetch: failing.fetch,
        checkUrl: allowAll,
      }),
    ).rejects.toBeInstanceOf(BlogPublishError);
  });
});

describe("safe-url", () => {
  it("detecta IPs internas", () => {
    for (const ip of ["127.0.0.1", "10.2.3.4", "172.16.0.1", "192.168.1.1", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1"]) {
      expect(isPrivateIp(ip)).toBe(true);
    }
    expect(isPrivateIp("93.184.216.34")).toBe(false);
  });

  it("exige HTTPS y destinos públicos", async () => {
    await expect(assertPublicUrl("http://example.com")).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(assertPublicUrl("https://127.0.0.1/x")).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(assertPublicUrl("https://interno.example", async () => ["10.0.0.5"])).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(assertPublicUrl("https://ok.example", async () => ["93.184.216.34"])).resolves.toBeInstanceOf(URL);
  });
});
