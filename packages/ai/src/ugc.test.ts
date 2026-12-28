import { describe, expect, it } from "vitest";
import { aiConfig } from "./config";
import { falUgcBody, generateUgcVideo, ugcPrompt } from "./ugc";

describe("AI UGC", () => {
  it("arma el prompt con el guion literal y el producto solo si hay imagen", () => {
    const prompt = ugcPrompt({ actor: "a woman", script: 'Me encanta "este" café' });
    expect(prompt).toContain(`saying exactly: "Me encanta 'este' café"`);
    expect(prompt).not.toContain("holding the product");
    expect(ugcPrompt({ actor: "a woman", script: "x", product: new Uint8Array([1]) })).toContain("holding the product");
  });

  it("pide audio y manda el producto como data URI", () => {
    const body = falUgcBody({ actor: "a man", script: "Hola", aspectRatio: "16:9", durationSeconds: 6, product: new Uint8Array([1, 2]) });
    expect(body).toMatchObject({ aspect_ratio: "16:9", duration: "6s", generate_audio: true, image_url: "data:image/png;base64,AQI=" });
  });

  it("en modo fake devuelve un MP4 vertical de la duración pedida", async () => {
    const video = await generateUgcVideo(aiConfig({ AI_PROVIDER: "fake" }), { actor: "a woman", script: "Hola", aspectRatio: "9:16", durationSeconds: 4 });
    expect(video.height).toBeGreaterThan(video.width);
    expect(video.durationSeconds).toBe(4);
  });
});
