import { describe, expect, it } from "vitest";
import { ffmpegHealthCheck, healthStatusCode, runHealthChecks } from "./health";

describe("runHealthChecks", () => {
  it("marca ok cuando todas las dependencias responden", async () => {
    const report = await runHealthChecks({ db: async () => undefined, redis: async () => undefined });
    expect(report).toEqual({ status: "ok", checks: { db: "ok", redis: "ok" } });
    expect(healthStatusCode(report)).toBe(200);
  });

  it("falla si una dependencia rechaza y no filtra el mensaje de error", async () => {
    const report = await runHealthChecks({
      db: async () => undefined,
      redis: async () => {
        throw new Error("connect ECONNREFUSED redis://:secreto@10.0.0.5:6379");
      },
    });
    expect(report.status).toBe("fail");
    expect(report.checks).toEqual({ db: "ok", redis: "fail" });
    expect(JSON.stringify(report)).not.toContain("secreto");
    expect(healthStatusCode(report)).toBe(503);
  });

  it("da por caída una dependencia que no responde a tiempo", async () => {
    const report = await runHealthChecks({ db: () => new Promise<void>(() => undefined) }, 20);
    expect(report).toEqual({ status: "fail", checks: { db: "fail" } });
  });

  it("sin comprobaciones el informe es sano", async () => {
    expect((await runHealthChecks({})).status).toBe("ok");
  });
});

describe("ffmpegHealthCheck", () => {
  it("rechaza si el binario no existe", async () => {
    await expect(ffmpegHealthCheck("/ruta/inexistente/ffmpeg")()).rejects.toBeDefined();
  });

  it("resuelve con un binario que sale con código 0", async () => {
    await expect(ffmpegHealthCheck("true")()).resolves.toBeUndefined();
  });

  it("rechaza si el binario sale con error", async () => {
    await expect(ffmpegHealthCheck("false")()).rejects.toBeDefined();
  });
});
