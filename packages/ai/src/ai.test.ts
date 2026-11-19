import { isStepCount, streamText, tool } from "ai";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { aiConfig, parseRoute } from "./config";
import { fakeAgentModel, fakeToolChoice } from "./fake-agent";
import { dimensionsFor, fakeImage } from "./images";
import { slugify } from "./text";

describe("configuración", () => {
  it("interpreta rutas y modo fake", () => {
    expect(parseRoute("openai:gpt-image-1")).toEqual({ provider: "openai", model: "gpt-image-1" });
    expect(() => parseRoute("acme:x")).toThrow();
    expect(aiConfig({ AI_PROVIDER: "fake" }).fake).toBe(true);
  });
});

describe("modelo falso", () => {
  it("elige la tool según el pedido", () => {
    expect(fakeToolChoice("Crea 3 imágenes para mi café")).toMatchObject({ toolName: "generate_image", input: { count: 3, aspectRatio: "1:1" } });
    expect(fakeToolChoice("Escribe un email de bienvenida")?.toolName).toBe("generate_email");
    expect(fakeToolChoice("Ayuda: ¿cómo conecto mis integraciones?")).toEqual({ toolName: "search_documentation", input: { query: "¿cómo conecto mis integraciones?" } });
    const assetId = "0190f3a2-1111-7000-8000-000000000001";
    expect(fakeToolChoice(`Programa un post de imagen ${assetId} para 2026-12-01T18:00:00-03:00`)).toMatchObject({
      toolName: "create_social_post",
      input: { platform: "instagram", scheduledAt: "2026-12-01T18:00:00-03:00", assetIds: [assetId] },
    });
    expect(fakeToolChoice(`Programa el artículo ${assetId} para 2026-12-01T09:00:00Z`)).toMatchObject({
      toolName: "create_seo_article",
      input: { blogAssetId: assetId, scheduledAt: "2026-12-01T09:00:00Z" },
    });
    expect(fakeToolChoice(`Revisa el email ${assetId}: acorta el titular y cambia el botón a Comprar`)).toEqual({
      toolName: "revise_email",
      input: { assetId, instructions: "acorta el titular y cambia el botón a Comprar" },
    });
    expect(fakeToolChoice('Crea la tarea "Posts semanales" con cron "0 9 * * 1": Crea una imagen del latte')).toMatchObject({
      toolName: "create_scheduled_task",
      input: { name: "Posts semanales", cronExpression: "0 9 * * 1", prompt: "Crea una imagen del latte" },
    });
    expect(fakeToolChoice(`Agrega subtítulos en inglés al video ${assetId}.`)).toEqual({ toolName: "add_captions", input: { assetId, language: "en" } });
    const lastId = "0190f3a2-1111-7000-8000-000000000002";
    expect(fakeToolChoice(`Crea un video de transición entre ${assetId} y ${lastId}`)).toMatchObject({
      toolName: "generate_video",
      input: { imageAssetId: assetId, lastImageAssetId: lastId },
    });
    expect(fakeToolChoice(`Arma un anuncio con ${assetId}`)).toMatchObject({ toolName: "create_ad_draft", input: { assetIds: [assetId] } });
    expect(fakeToolChoice("¿Cómo van mis campañas?")).toMatchObject({ toolName: "list_ad_campaigns", input: { days: 7 } });
    expect(fakeToolChoice("hola")).toBeNull();
  });

  it("llama a la tool y luego responde con texto", async () => {
    const calls: unknown[] = [];
    const result = streamText({
      model: fakeAgentModel(),
      prompt: "Crea 1 imagen de un latte",
      stopWhen: isStepCount(3),
      tools: {
        generate_image: tool({
          inputSchema: z.object({ prompt: z.string(), aspectRatio: z.string(), count: z.number() }),
          execute: async (input) => {
            calls.push(input);
            return { queued: 1 };
          },
        }),
      },
    });
    expect(await result.text).toContain("Listo");
    expect(calls).toHaveLength(1);
  });
});

describe("imágenes y texto", () => {
  it("respeta el aspect ratio", async () => {
    expect(dimensionsFor("9:16")).toEqual({ width: 576, height: 1024 });
    const image = await fakeImage({ prompt: "Latte <art>", aspectRatio: "16:9" });
    const meta = await sharp(image.bytes).metadata();
    expect([meta.width, meta.height]).toEqual([1024, 576]);
  });

  it("genera slugs sin acentos", () => {
    expect(slugify("Café de Especialidad: ¡Guía!")).toBe("cafe-de-especialidad-guia");
  });
});
