import { describe, expect, it } from "vitest";
import { collectUsage, emptyUsage, usageMiddleware } from "./usage";

/** Llama al middleware como lo haría el AI SDK, con un uso de tokens fijo. */
async function callModel(inputTokens: number, outputTokens: number): Promise<void> {
  await usageMiddleware.wrapGenerate!({
    doGenerate: async () => ({ usage: { inputTokens: { total: inputTokens }, outputTokens: { total: outputTokens } } }),
    model: { provider: "xai", modelId: "grok" },
  } as never);
}

describe("collectUsage", () => {
  it("devuelve el resultado y suma los tokens de las llamadas", async () => {
    const { result, usage } = await collectUsage(async () => {
      await callModel(10, 5);
      await callModel(1, 2);
      return "ok";
    });
    expect(result).toBe("ok");
    expect(usage).toMatchObject({ inputTokens: 11, outputTokens: 7, calls: 2, provider: "xai", model: "grok" });
  });

  it("conserva en el colector entregado el uso medido antes de un fallo", async () => {
    const usage = emptyUsage();
    await expect(
      collectUsage(async () => {
        await callModel(30, 4);
        throw new Error("falló");
      }, usage),
    ).rejects.toThrow("falló");
    expect(usage).toMatchObject({ inputTokens: 30, outputTokens: 4, calls: 1 });
  });
});
