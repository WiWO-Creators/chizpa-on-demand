import { describe, expect, it } from "vitest";
import {
  bulkAssetsSchema,
  matchesFileSignature,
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

  it("reconoce la firma real del archivo y rechaza contenido disfrazado", () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const webp = new TextEncoder().encode("RIFF\0\0\0\0WEBP");
    const mp4 = new TextEncoder().encode("\0\0\0\x18ftypisom");
    const html = new TextEncoder().encode("<script>alert(1)</script>");
    expect(matchesFileSignature("image/png", png)).toBe(true);
    expect(matchesFileSignature("image/jpeg", jpeg)).toBe(true);
    expect(matchesFileSignature("image/webp", webp)).toBe(true);
    expect(matchesFileSignature("video/mp4", mp4)).toBe(true);
    expect(matchesFileSignature("video/quicktime", mp4)).toBe(true);
    expect(matchesFileSignature("image/png", html)).toBe(false);
    expect(matchesFileSignature("image/png", jpeg)).toBe(false);
    expect(matchesFileSignature("video/mp4", webp)).toBe(false);
    expect(matchesFileSignature("image/png", png.subarray(0, 4))).toBe(false);
    expect(matchesFileSignature("application/pdf", png)).toBe(false);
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
