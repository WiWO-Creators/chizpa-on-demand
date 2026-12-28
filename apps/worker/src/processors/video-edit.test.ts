import { probeVideoFile, run, withTempDir } from "@chizpa/ai";
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { trimVideoBytes } from "./video-edit";

const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
const hasFfmpeg = spawnSync(FFMPEG, ["-version"]).status === 0 && spawnSync(FFPROBE, ["-version"]).status === 0;

/** Genera un clip de prueba de 4 s con ffmpeg. */
async function sampleClip(): Promise<Uint8Array> {
  return withTempDir(async (dir) => {
    const file = join(dir, "sample.mp4");
    await run(FFMPEG, ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=10:duration=4", "-pix_fmt", "yuv420p", file]);
    return new Uint8Array(await readFile(file));
  });
}

describe("trimVideoBytes", () => {
  it.each([
    [-1, 2],
    [3, 3],
    [3, 1],
    [Number.NaN, 2],
  ])("rechaza el tramo inválido %s–%s", async (start, end) => {
    await expect(trimVideoBytes(FFMPEG, new Uint8Array(), start, end)).rejects.toBeInstanceOf(RangeError);
  });

  it.skipIf(!hasFfmpeg)("conserva solo el tramo pedido", async () => {
    const trimmed = await trimVideoBytes(FFMPEG, await sampleClip(), 1, 3);
    const probe = await withTempDir(async (dir) => {
      const file = join(dir, "out.mp4");
      await writeFile(file, trimmed);
      return probeVideoFile(FFPROBE, file);
    });
    expect(probe.durationSeconds).toBeGreaterThan(1.8);
    expect(probe.durationSeconds).toBeLessThan(2.3);
    expect(probe).toMatchObject({ width: 160, height: 90 });
  });
});
