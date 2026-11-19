import { describe, expect, it } from "vitest";
import {
  bulkAssetsSchema,
  uploadRejection,
  uploadRequestSchema,
} from "./library";

const MB = 1024 * 1024;

describe("subidas a la Library", () => {
  it("acepta imágenes y videos dentro de su tamaño", () => {
    expect(uploadRejection("image/png", 5 * MB)).toBeNull();
    expect(uploadRejection("video/mp4", 200 * MB)).toBeNull();
  });

  it("rechaza tipos no admitidos y archivos grandes", () => {
    expect(uploadRejection("application/pdf", 10)).toBe("type");
    expect(uploadRejection("image/png", 26 * MB)).toBe("size");
    expect(
      uploadRequestSchema.safeParse({
        fileName: "a.png",
        mime: "image/png",
        size: 26 * MB,
      }).success,
    ).toBe(false);
  });

  it("limita las acciones masivas", () => {
    expect(
      bulkAssetsSchema.safeParse({ ids: [], action: "delete" }).success,
    ).toBe(false);
    expect(
      bulkAssetsSchema.safeParse({
        ids: [crypto.randomUUID()],
        action: "archive",
      }).success,
    ).toBe(false);
  });
});
