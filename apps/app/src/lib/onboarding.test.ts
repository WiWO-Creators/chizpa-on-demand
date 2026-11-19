import { DNA_SCORE_WEIGHTS, type DnaSignal } from "@chizpa/shared";
import { describe, expect, it } from "vitest";
import {
  previousStep,
  researchErrorKey,
  reviewScore,
  sectionPoints,
  stepAfterPillars,
} from "./onboarding";

const all = (value: boolean) =>
  Object.fromEntries(
    Object.keys(DNA_SCORE_WEIGHTS).map((key) => [key, value]),
  ) as Record<DnaSignal, boolean>;

describe("onboarding", () => {
  it("suma solo las secciones confirmadas, como en la revisión de Holo", () => {
    const signals = all(true);
    expect(
      [0, 1, 2, 3, 4].map((confirmed) => reviewScore(signals, confirmed)),
    ).toEqual([0, 15, 30, 45, 56]);
  });

  it("no suma señales vacías", () => {
    const signals = { ...all(false), description: true };
    expect(sectionPoints(signals, "identity")).toBe(10);
    expect(reviewScore(signals, 4)).toBe(10);
  });

  it("espera al research solo si sigue corriendo", () => {
    expect(stepAfterPillars("running")).toBe("analyzing");
    expect(stepAfterPillars("done")).toBe("brand-dna-review");
    expect(stepAfterPillars("failed")).toBe("brand-dna-review");
  });

  it("vuelve al paso anterior según tenga web o no", () => {
    expect(previousStep("website-url", true)).toBeNull();
    expect(previousStep("select-pillars", true)).toBe("website-url");
    expect(previousStep("select-pillars", false)).toBe("manual-brand-profile");
    expect(previousStep("brand-dna-review", true)).toBe("select-pillars");
    expect(previousStep("invite-team", false)).toBe("brand-dna-review");
  });

  it("agrupa los errores del research", () => {
    expect(researchErrorKey("robots")).toBe("robots");
    expect(researchErrorKey("network")).toBe("unreachable");
    expect(researchErrorKey(null)).toBe("generic");
  });
});
