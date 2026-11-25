import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportClientError } from "./report-client-error";

const PAGE_URL = "https://app.chizpa.test/workspace/b1/library";

/** Cuerpo JSON de la primera llamada a fetch. */
const sentBody = (fetchMock: ReturnType<typeof vi.fn>) => JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string) as Record<string, unknown>;

describe("reportClientError", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { location: { href: PAGE_URL } });
    vi.stubGlobal("navigator", { userAgent: "test-agent" });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("envía mensaje, stack, digest, url y userAgent con keepalive", () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    reportClientError(Object.assign(new Error("boom"), { digest: "abc123" }));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/observability/client");
    expect(init.method).toBe("POST");
    expect(init.keepalive).toBe(true);
    expect(sentBody(fetchMock)).toMatchObject({ message: "boom", digest: "abc123", url: PAGE_URL, userAgent: "test-agent" });
  });

  it("ignora el fallo del endpoint", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect(() => reportClientError(new Error("x"))).not.toThrow();
    await Promise.resolve();
  });

  it("recorta mensajes y stacks enormes", () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const error = new Error("m".repeat(5_000));
    error.stack = "s".repeat(50_000);
    reportClientError(error);
    const sent = sentBody(fetchMock) as { message: string; stack: string };
    expect(sent.message).toHaveLength(1_000);
    expect(sent.stack).toHaveLength(8_000);
  });
});
