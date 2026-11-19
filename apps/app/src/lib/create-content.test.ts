import { describe, expect, it } from "vitest";
import {
  ASPECT_RATIO_OPTIONS,
  CONTENT_OPTIONS,
  createRequest,
} from "./create-content";

const option = (id: string) => CONTENT_OPTIONS.find((item) => item.id === id)!;
const base = {
  references: [],
  ratio: ASPECT_RATIO_OPTIONS[1],
  count: 2,
  brief: "  latte de otoño ",
};

describe("createRequest", () => {
  it("arma el pedido de imágenes con cantidad y formato", () => {
    expect(createRequest({ ...base, option: option("image") })).toEqual({
      key: "image",
      values: {
        brief: "latte de otoño",
        count: 2,
        ratio: "4:5",
        references: "",
      },
    });
  });

  it("incluye los ids de referencia cuando hay", () => {
    const ids = [
      "0190a0c4-0000-7000-8000-000000000001",
      "0190a0c4-0000-7000-8000-000000000002",
    ];
    const request = createRequest({
      ...base,
      option: option("variations"),
      references: ids,
    });
    expect(request.key).toBe("imageWithReferences");
    expect(request.values.references).toBe(ids.join(", "));
  });

  it("usa solo el brief para textos y rechaza un brief vacío", () => {
    expect(createRequest({ ...base, option: option("email") })).toEqual({
      key: "email",
      values: { brief: "latte de otoño" },
    });
    expect(() =>
      createRequest({ ...base, option: option("blog"), brief: "   " }),
    ).toThrow();
  });
});
