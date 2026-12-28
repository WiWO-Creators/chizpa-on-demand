/** Registro del costo de un intento, con la base y los precios simulados. */
import type { LlmUsage } from "@chizpa/ai";
import { recordProviderCost } from "@chizpa/credits";
import { describe, expect, it, vi } from "vitest";
import type { WorkerDeps } from "../deps";
import { recordJobCost } from "./job-cost";

vi.mock("@chizpa/credits", () => ({ providerPricing: () => ({}), providerUnits: () => 3, recordProviderCost: vi.fn() }));

const asset = { id: "a1", brandId: "b1", assetType: "image", generationParams: null };
const job = { reservationId: "r1", teamId: "t1" };
const usage: LlmUsage = { inputTokens: 100, outputTokens: 20, calls: 1, provider: "xai", model: "grok" };

/** Deps con la reserva del job y un proveedor real (no `fake`). */
function deps(): WorkerDeps {
  const select = () => ({ from: () => ({ where: async () => [{ operation: "chat_image", amount: 200 }] }) });
  return { db: { select }, ai: { fake: false, image: { provider: "xai", model: "img" }, text: { provider: "xai", model: "grok" } }, log: { warn: vi.fn() } } as unknown as WorkerDeps;
}

describe("recordJobCost", () => {
  it("un éxito factura las unidades del job y lo cobrado", async () => {
    await recordJobCost(deps(), job, asset, usage);
    expect(recordProviderCost).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ outcome: "succeeded", units: 3, creditsHundredths: 200, inputTokens: 100 }), expect.anything());
  });

  it("un fallo cuenta solo los tokens medidos: sin unidades de imagen o video", async () => {
    await recordJobCost(deps(), job, asset, usage, "failed");
    expect(recordProviderCost).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ outcome: "failed", units: 0, inputTokens: 100, outputTokens: 20 }), expect.anything());
  });
});
