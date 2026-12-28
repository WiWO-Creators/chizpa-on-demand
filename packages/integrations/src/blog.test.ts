import { describe, expect, it, vi } from "vitest";
import { type BlogArticle, BlogPublishError, listShopifyBlogs, markdownToHtml, publishBlogArticle, verifyWordPress } from "./blog";
import { hmacHex } from "./crypto";
import { createSiteOAuthProvider, shopifySignedMessage } from "./site-oauth";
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

  it("filtra esquemas peligrosos en enlaces e imágenes y conserva los seguros", () => {
    const html = markdownToHtml(
      [
        "[malo](javascript:alert(1)) [raro](JaVa\tScRiPt:alert(1)) [datos](data:text/html;base64,AAAA) [vb](vbscript:x)",
        "![img](javascript:alert(1)) ![ok](https://cdn.example.com/a.png)",
        "[web](https://ejemplo.cl/a) [mail](mailto:hola@ejemplo.cl) [rel](/blog/otro) [ancla](#seccion)",
      ].join("\n\n"),
    );
    expect(html).not.toMatch(/javascript:|data:text|vbscript:/i);
    expect(html).toContain('<a href="https://ejemplo.cl/a">web</a>');
    expect(html).toContain('href="mailto:hola@ejemplo.cl"');
    expect(html).toContain('href="/blog/otro"');
    expect(html).toContain('href="#seccion"');
    expect(html).toContain('<img src="https://cdn.example.com/a.png"');
    expect(html).toContain("malo");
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

  it("publica en WordPress.com con el token OAuth del sitio", async () => {
    const wpcom = { provider: "wordpress-com" as const, siteId: "123", siteUrl: "https://demo.wordpress.com", accessToken: "tok" };
    const ok = fakeFetch(Response.json({ id: 9, link: "https://demo.wordpress.com/como-preparar-cafe/" }));
    const result = await publishBlogArticle(wpcom, ARTICLE, { timeoutMs: 1_000, fetch: ok.fetch, checkUrl: allowAll });
    expect(result.liveUrl).toBe("https://demo.wordpress.com/como-preparar-cafe/");
    expect(ok.calls[0]!.url).toBe("https://public-api.wordpress.com/wp/v2/sites/123/posts");
    expect((ok.calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("lista los blogs de una tienda Shopify", async () => {
    const { calls, fetch } = fakeFetch(Response.json({ data: { blogs: { nodes: [{ id: "gid://shopify/Blog/1", title: "Noticias" }] } } }));
    const blogs = await listShopifyBlogs({ shopDomain: "demo.myshopify.com", accessToken: "tok" }, { timeoutMs: 1_000, fetch, checkUrl: allowAll });
    expect(blogs).toEqual([{ id: "gid://shopify/Blog/1", title: "Noticias" }]);
    expect(calls[0]!.url).toContain("https://demo.myshopify.com/admin/api/");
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

  it("detecta IPv6 que embeben IPv4 interno (mapeadas, compatibles, NAT64, 6to4)", () => {
    for (const ip of ["::ffff:7f00:1", "::7f00:1", "0:0:0:0:0:0:7f00:1", "64:ff9b::7f00:1", "64:ff9b::a00:1", "2002:7f00:1::1", "2002:a9fe:a9fe::1"]) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
    expect(isPrivateIp("2606:4700::1111")).toBe(false);
  });

  it("exige HTTPS y destinos públicos", async () => {
    await expect(assertPublicUrl("http://example.com")).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(assertPublicUrl("https://127.0.0.1/x")).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(assertPublicUrl("https://interno.example", async () => ["10.0.0.5"])).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(assertPublicUrl("https://ok.example", async () => ["93.184.216.34"])).resolves.toBeInstanceOf(URL);
  });
});

describe("site-oauth", () => {
  const provider = (fetch?: typeof globalThis.fetch) =>
    createSiteOAuthProvider({
      wordpress: { clientId: "wp-id", clientSecret: "wp-secret" },
      shopify: { clientId: "sh-id", clientSecret: "sh-secret", scopes: "read_content,write_content" },
      timeoutMs: 1_000,
      fetch,
    });

  it("verifica el HMAC del callback de Shopify", () => {
    const query = new URLSearchParams({ code: "c1", shop: "demo.myshopify.com", state: "st", timestamp: "1" });
    query.set("hmac", hmacHex(shopifySignedMessage(query), "sh-secret"));
    expect(provider().verifyCallback("shopify", query)).toBe(true);
    query.set("code", "otro");
    expect(provider().verifyCallback("shopify", query)).toBe(false);
    expect(provider().verifyCallback("shopify", new URLSearchParams({ code: "c1" }))).toBe(false);
  });

  it("arma la URL de autorización y canjea el código de WordPress.com", async () => {
    const url = new URL(provider().authorizeUrl({ platform: "wordpress", state: "st", redirectUrl: "https://app.example.com/cb" }));
    expect(url.origin + url.pathname).toBe("https://public-api.wordpress.com/oauth2/authorize");
    expect(url.searchParams.get("client_id")).toBe("wp-id");
    const { calls, fetch } = fakeFetch(Response.json({ access_token: "tok", blog_id: 42, blog_url: "https://demo.wordpress.com" }));
    const grant = await provider(fetch).exchange({ platform: "wordpress", code: "c1", redirectUrl: "https://app.example.com/cb" });
    expect(grant).toEqual({ platform: "wordpress", accessToken: "tok", siteId: "42", siteUrl: "https://demo.wordpress.com" });
    expect(String(calls[0]!.init.body)).toContain("grant_type=authorization_code");
  });

  it("rechaza un canje fallido de Shopify", async () => {
    const { fetch } = fakeFetch(new Response("{}", { status: 400 }));
    await expect(provider(fetch).exchange({ platform: "shopify", shopDomain: "demo.myshopify.com", code: "c1" })).rejects.toThrow(/400/);
  });
});
