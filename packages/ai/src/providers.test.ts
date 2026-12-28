import { describe, expect, it } from "vitest";
import { aiConfig, parseRoute, parseRouteList } from "./config";
import { fakeAgentModel } from "./fake-agent";
import { agentModels, languageModel } from "./models";
import { createImageModel, createLanguageModel, PROVIDERS, supportsImages, supportsLanguage, usesDirectImages } from "./providers";

const ENV = {
  XAI_API_KEY: "k",
  OPENAI_API_KEY: "k",
  GOOGLE_GENERATIVE_AI_API_KEY: "k",
  ANTHROPIC_API_KEY: "k",
  OPENAI_COMPATIBLE_API_KEY: "k",
  OPENAI_COMPATIBLE_BASE_URL: "https://ark.example.test/api/v3",
};

describe("rutas de modelo", () => {
  it("acepta todos los proveedores", () => {
    expect(PROVIDERS).toEqual(["xai", "openai", "google", "anthropic", "openai-compatible", "lab"]);
    for (const provider of PROVIDERS) expect(parseRoute(`${provider}:modelo-x`)).toEqual({ provider, model: "modelo-x" });
  });

  it("conserva los dos puntos del id del modelo", () => {
    expect(parseRoute("openai-compatible:ep:seed-1")).toEqual({ provider: "openai-compatible", model: "ep:seed-1" });
  });

  it("rechaza proveedores desconocidos, rutas vacías y prefijos heredados", () => {
    for (const bad of ["acme:x", "google", "google:", ":modelo", "", "toString:x", "constructor:x"]) expect(() => parseRoute(bad)).toThrow(/Ruta de modelo inválida/);
  });
});

describe("cadena del agente", () => {
  it("sin AGENT_MODELS usa AGENT_MODEL y AGENT_FALLBACK_MODEL con los defaults actuales", () => {
    expect(aiConfig({}).agentChain).toEqual([
      { provider: "xai", model: "grok-4.7" },
      { provider: "openai", model: "gpt-6.2-sol" },
    ]);
    expect(aiConfig({ AGENT_MODEL: "google:a", AGENT_FALLBACK_MODEL: "anthropic:b" }).agentChain.map((r) => r.provider)).toEqual(["google", "anthropic"]);
  });

  it("AGENT_MODELS tiene prioridad y respeta el orden", () => {
    const config = aiConfig({ AGENT_MODEL: "xai:grok-4.7", AGENT_MODELS: " google:flash , openai-compatible:ep-1,openai:gpt-6-luna, " });
    expect(config.agentChain).toEqual([
      { provider: "google", model: "flash" },
      { provider: "openai-compatible", model: "ep-1" },
      { provider: "openai", model: "gpt-6-luna" },
    ]);
  });

  it("un AGENT_MODELS en blanco se ignora", () => {
    expect(aiConfig({ AGENT_MODELS: "  ", AGENT_MODEL: "google:a" }).agentChain[0]).toEqual({ provider: "google", model: "a" });
  });

  it("valida cada ruta sin saltarse ninguna", () => {
    expect(() => aiConfig({ AGENT_MODELS: "google:flash,acme:x" })).toThrow(/acme:x/);
    expect(() => parseRouteList(" , ")).toThrow(/no tiene rutas/);
    expect(() => parseRouteList("google:a,google:a")).toThrow(/repetida/);
  });

  it("agentModels devuelve un modelo por ruta, en orden", () => {
    const config = aiConfig({ AGENT_MODELS: "google:gemini-x,anthropic:claude-x,openai-compatible:ep-1" });
    const models = agentModels(config, ENV);
    expect(models.map((m) => (typeof m === "string" ? m : m.modelId))).toEqual(["gemini-x", "claude-x", "ep-1"]);
  });

  it("agentModels falla con claridad si falta la clave del modelo primario", () => {
    const config = aiConfig({ AGENT_MODELS: "anthropic:claude-x,google:gemini-x" });
    expect(() => agentModels(config, { GOOGLE_GENERATIVE_AI_API_KEY: "k" })).toThrow(/ANTHROPIC_API_KEY.*anthropic/);
  });

  it("agentModels omite los respaldos sin clave y conserva el resto", () => {
    const config = aiConfig({ AGENT_MODELS: "google:gemini-x,anthropic:claude-x" });
    const models = agentModels(config, { GOOGLE_GENERATIVE_AI_API_KEY: "k" });
    expect(models.map((m) => (typeof m === "string" ? m : m.modelId))).toEqual(["gemini-x"]);
  });

  it("el modo fake devuelve fakeAgentModel sin leer claves", () => {
    const config = aiConfig({ AI_PROVIDER: "fake", AGENT_MODELS: "google:gemini-x" });
    const models = agentModels(config, {});
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({ provider: fakeAgentModel().provider, modelId: fakeAgentModel().modelId });
  });
});

describe("registro de proveedores", () => {
  it("crea el modelo de lenguaje de cada proveedor", () => {
    for (const provider of PROVIDERS.filter(supportsLanguage)) {
      const model = createLanguageModel(provider, "m-1", ENV);
      expect(typeof model === "string" ? model : model.modelId).toBe("m-1");
    }
    expect(languageModel({ provider: "google", model: "g-1" }, ENV)).toMatchObject({ provider: expect.stringContaining("google") });
    expect(languageModel({ provider: "anthropic", model: "c-1" }, ENV)).toMatchObject({ provider: expect.stringContaining("anthropic") });
  });

  it("openai-compatible exige base URL y clave", () => {
    expect(() => createLanguageModel("openai-compatible", "ep", { OPENAI_COMPATIBLE_API_KEY: "k" })).toThrow(/OPENAI_COMPATIBLE_BASE_URL/);
    expect(() => createLanguageModel("openai-compatible", "ep", { OPENAI_COMPATIBLE_BASE_URL: "https://x.test" })).toThrow(/OPENAI_COMPATIBLE_API_KEY/);
    expect(() => createLanguageModel("openai-compatible", "ep", { OPENAI_COMPATIBLE_BASE_URL: "https://x.test", OPENAI_COMPATIBLE_API_KEY: " " })).toThrow(/OPENAI_COMPATIBLE_API_KEY/);
  });

  it("falta la clave del proveedor elegido", () => {
    for (const [provider, variable] of [
      ["xai", "XAI_API_KEY"],
      ["openai", "OPENAI_API_KEY"],
      ["google", "GOOGLE_GENERATIVE_AI_API_KEY"],
      ["anthropic", "ANTHROPIC_API_KEY"],
    ] as const) {
      expect(() => createLanguageModel(provider, "m", {})).toThrow(new RegExp(`${variable}.*${provider}`));
    }
    expect(() => createImageModel("google", "m", {})).toThrow(/GOOGLE_GENERATIVE_AI_API_KEY/);
  });

  it("elige la fábrica de imagen correcta", () => {
    expect(createImageModel("openai", "gpt-image-2.6-flare", ENV)).toMatchObject({ provider: "openai.image", modelId: "gpt-image-2.6-flare" });
    expect(createImageModel("xai", "grok-imagine-image-2.0", ENV)).toMatchObject({ provider: "xai.image", modelId: "grok-imagine-image-2.0" });
    expect(createImageModel("google", "gemini-x-image", ENV)).toMatchObject({ provider: expect.stringContaining("google"), modelId: "gemini-x-image" });
    expect(createImageModel("openai-compatible", "seedream", ENV)).toMatchObject({ provider: expect.stringContaining("openai-compatible"), modelId: "seedream" });
  });

  it("lab genera imágenes directas, no texto, y se elige por IMAGE_MODEL", () => {
    expect(supportsImages("lab")).toBe(true);
    expect(usesDirectImages("lab")).toBe(true);
    expect(usesDirectImages("xai")).toBe(false);
    expect(supportsLanguage("lab")).toBe(false);
    expect(() => createLanguageModel("lab", "m", ENV)).toThrow(/no genera texto/);
    expect(() => createImageModel("lab", "m", ENV)).toThrow();
    expect(aiConfig({ IMAGE_MODEL: "lab:seedream-5.0" }).image).toEqual({ provider: "lab", model: "seedream-5.0" });
    expect(aiConfig({}).image.provider).not.toBe("lab");
    expect(() => aiConfig({ TEXT_MODEL: "lab:x" })).toThrow(/TEXT_MODEL/);
  });

  it("anthropic no genera imágenes", () => {
    expect(supportsImages("anthropic")).toBe(false);
    expect(() => createImageModel("anthropic", "x", ENV)).toThrow(/no genera imágenes/);
    expect(() => aiConfig({ IMAGE_MODEL: "anthropic:x" })).toThrow(/IMAGE_MODEL/);
    expect(aiConfig({ IMAGE_MODEL: "google:gemini-x-image" }).image).toEqual({ provider: "google", model: "gemini-x-image" });
  });
});
