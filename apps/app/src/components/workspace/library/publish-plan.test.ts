import { describe, expect, it } from "vitest";
import { defaultPlatforms, publishPlan } from "./publish-plan";

const asset = (id: string, type: string, status = "ready") => ({
  id,
  type,
  status,
});

describe("publishPlan", () => {
  it("una imagen va a redes y a ads", () => {
    expect(publishPlan([asset("a", "image")])).toEqual({
      socialIds: ["a"],
      kind: "image",
      skipped: 0,
      adIds: ["a"],
      adsBlocker: null,
    });
  });

  it("un carrusel se publica en redes pero no como ad", () => {
    const plan = publishPlan([asset("c", "carousel")]);
    expect(plan.kind).toBe("carousel");
    expect(plan.adsBlocker).toBe("unsupported");
  });

  it("un email no se publica", () => {
    const plan = publishPlan([asset("e", "email")]);
    expect(plan.kind).toBeNull();
    expect(plan.socialIds).toEqual([]);
  });

  it("varias piezas forman un carrusel y omiten lo que no cabe", () => {
    const plan = publishPlan([
      asset("a", "image"),
      asset("b", "blog"),
      asset("v", "video"),
      asset("p", "image", "processing"),
    ]);
    expect(plan.kind).toBe("carousel");
    expect(plan.socialIds).toEqual(["a", "v"]);
    expect(plan.skipped).toBe(2);
    expect(plan.adsBlocker).toBe("unsupported");
  });

  it("los ads admiten hasta 5 creativos", () => {
    const six = ["1", "2", "3", "4", "5", "6"].map((id) => asset(id, "image"));
    expect(publishPlan(six).adsBlocker).toBe("limit");
  });
});

describe("defaultPlatforms", () => {
  it("prefiere las redes conectadas que aceptan la media", () => {
    expect(defaultPlatforms("image", ["tiktok", "linkedin"])).toEqual([
      "linkedin",
    ]);
  });

  it("sin conexiones propone Instagram", () => {
    expect(defaultPlatforms("video", [])).toEqual(["instagram"]);
  });

  it("descarta las redes que no admiten tantas piezas", () => {
    expect(defaultPlatforms("carousel", ["x", "linkedin"], 6)).toEqual([
      "linkedin",
    ]);
  });
});
