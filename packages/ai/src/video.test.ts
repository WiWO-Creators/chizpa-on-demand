import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiConfig } from "./config";
import { describeVideo, falVideoBody, fakeVideo, runFalVideo, omniVideoBody, runOmniVideo } from "./video";

const config = aiConfig({ AI_PROVIDER: "fake", VIDEO_POLL_MS: "1", VIDEO_TIMEOUT_MS: "1000", FAL_KEY: "test-key" });

describe("video falso", () => {
  it("genera un MP4 con la duración y el formato pedidos, y portada WebP", async () => {
    const video = await fakeVideo(config.video, { prompt: "Café al amanecer", aspectRatio: "9:16", durationSeconds: 5 });
    expect(video.mime).toBe("video/mp4");
    expect(video.height).toBeGreaterThan(video.width);
    const described = await describeVideo(config.video, video.bytes);
    expect(described.width).toBe(video.width);
    expect(described.durationSeconds).toBeCloseTo(5, 0);
    expect((await sharp(video.poster).metadata()).format).toBe("webp");
  });
});

describe("fal", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("usa aspect ratio en texto y data URI en imagen", () => {
    expect(falVideoBody({ prompt: "x", aspectRatio: "16:9", durationSeconds: 10 })).toEqual({ prompt: "x", duration: "10", aspect_ratio: "16:9" });
    const body = falVideoBody({ prompt: "x", aspectRatio: "1:1", durationSeconds: 5, image: new Uint8Array([1, 2]) });
    expect(body.image_url).toBe("data:image/png;base64,AQI=");
    expect(body).not.toHaveProperty("aspect_ratio");
    expect(body).not.toHaveProperty("tail_image_url");
  });

  it("agrega el frame final solo cuando hay imagen inicial", () => {
    const last = new Uint8Array([3]);
    expect(falVideoBody({ prompt: "x", aspectRatio: "9:16", durationSeconds: 5, image: new Uint8Array([1]), lastImage: last }).tail_image_url).toBe("data:image/png;base64,Aw==");
    expect(falVideoBody({ prompt: "x", aspectRatio: "9:16", durationSeconds: 5, lastImage: last })).not.toHaveProperty("tail_image_url");
  });

  it("encola, consulta el estado y descarga el resultado", async () => {
    const statuses = ["IN_QUEUE", "IN_PROGRESS", "COMPLETED"];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "https://queue.fal.run/modelo") {
        expect(init?.headers).toMatchObject({ Authorization: "Key test-key" });
        return Response.json({ status_url: "https://queue.fal.run/s", response_url: "https://queue.fal.run/r" });
      }
      if (url === "https://queue.fal.run/s") return Response.json({ status: statuses.shift() });
      if (url === "https://queue.fal.run/r") return Response.json({ video: { url: "https://cdn.fal.media/v.mp4" } });
      return new Response(new Uint8Array([7, 7, 7]));
    });
    vi.stubGlobal("fetch", fetchMock);
    const bytes = await runFalVideo(config.video, "modelo", { prompt: "x" });
    expect([...bytes]).toEqual([7, 7, 7]);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("falla si el trabajo termina en error o sin clave", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url.endsWith("/s") ? Response.json({ status: "FAILED" }) : Response.json({ status_url: "https://queue.fal.run/s", response_url: "https://queue.fal.run/r" }),
    ));
    await expect(runFalVideo(config.video, "modelo", {})).rejects.toThrow("FAILED");
    await expect(runFalVideo({ ...config.video, falKey: null }, "modelo", {})).rejects.toThrow("FAL_KEY");
  });

  it("rechaza URLs de resultado no HTTPS", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/s")) return Response.json({ status: "COMPLETED" });
      if (url.endsWith("/r")) return Response.json({ video: { url: "http://169.254.169.254/v.mp4" } });
      return Response.json({ status_url: "https://queue.fal.run/s", response_url: "https://queue.fal.run/r" });
    }));
    await expect(runFalVideo(config.video, "modelo", {})).rejects.toThrow("no segura");
  });
});

describe("gemini omni", () => {
  const veo = aiConfig({ AI_PROVIDER: "fake", VIDEO_POLL_MS: "1", VIDEO_TIMEOUT_MS: "1000", GEMINI_API_KEY: "g-key" });
  afterEach(() => vi.unstubAllGlobals());

  it("arma el cuerpo con texto, formato, duración e imagen inicial", () => {
    expect(omniVideoBody("m", { prompt: "x", aspectRatio: "9:16", durationSeconds: 5 })).toEqual({
      model: "m",
      input: [{ type: "text", text: "x" }],
      response_format: { type: "video", duration: "5s", aspect_ratio: "9:16", resolution: "720p", delivery: "inline" },
    });
    const withImage = omniVideoBody("m", { prompt: "x", aspectRatio: "16:9", durationSeconds: 10, image: new Uint8Array([1]) });
    expect((withImage.input as unknown[])[0]).toEqual({ type: "image", data: "AQ==", mime_type: "image/png" });
  });

  it("pide la interacción con la clave y decodifica el video inline", async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(String(url)).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
      expect(init?.headers).toMatchObject({ "x-goog-api-key": "g-key" });
      return Response.json({ status: "completed", steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "video", data: "CQk=", mime_type: "video/mp4" }] }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    expect([...(await runOmniVideo(veo.video, { prompt: "x", aspectRatio: "9:16", durationSeconds: 5 }))]).toEqual([9, 9]);
  });

  it("falla sin clave, sin video o con URI ajena", async () => {
    const input = { prompt: "x", aspectRatio: "16:9", durationSeconds: 5 } as const;
    await expect(runOmniVideo({ ...veo.video, googleKey: null }, input)).rejects.toThrow("clave de Google");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status: "failed", steps: [] })));
    await expect(runOmniVideo(veo.video, input)).rejects.toThrow("no devolvió video");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ steps: [{ content: [{ type: "video", uri: "https://evil.example/v.mp4" }] }] })));
    await expect(runOmniVideo(veo.video, input)).rejects.toThrow("no segura");
  });
});
