import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentDeps } from "./deps";
import { registerHealthRoute } from "./health";

type HealthDeps = Pick<AgentDeps, "db" | "redis" | "ai">;

/** Dependencias falsas: `redisOk`/`dbOk` controlan si responden y `ffmpegPath` qué binario se ejecuta. */
function fakeDeps(options: { dbOk?: boolean; redisOk?: boolean; ffmpegPath?: string } = {}): HealthDeps {
  const { dbOk = true, redisOk = true, ffmpegPath = "true" } = options;
  return {
    db: { execute: async () => (dbOk ? [] : Promise.reject(new Error("postgres://user:clave@host/db caído"))) } as unknown as HealthDeps["db"],
    redis: { ping: async () => (redisOk ? "PONG" : Promise.reject(new Error("redis://:clave@host caído"))) } as unknown as HealthDeps["redis"],
    ai: { video: { ffmpegPath } } as unknown as HealthDeps["ai"],
  };
}

const apps: ReturnType<typeof Fastify>[] = [];

/** Levanta una app Fastify con solo la ruta de salud. */
async function inject(deps: HealthDeps) {
  const app = Fastify();
  apps.push(app);
  registerHealthRoute(app, deps);
  return app.inject({ method: "GET", url: "/healthz" });
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("GET /healthz", () => {
  it("responde 200 cuando base, Redis y ffmpeg están sanos", async () => {
    const response = await inject(fakeDeps());
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok", checks: { db: "ok", redis: "ok", ffmpeg: "ok" } });
  });

  it("responde 503 si cae Redis", async () => {
    const response = await inject(fakeDeps({ redisOk: false }));
    expect(response.statusCode).toBe(503);
    expect(response.json().checks).toEqual({ db: "ok", redis: "fail", ffmpeg: "ok" });
  });

  it("responde 503 si cae la base sin filtrar la cadena de conexión", async () => {
    const response = await inject(fakeDeps({ dbOk: false }));
    expect(response.statusCode).toBe(503);
    expect(response.body).not.toContain("clave");
  });

  it("responde 503 si falta ffmpeg", async () => {
    const response = await inject(fakeDeps({ ffmpegPath: "/ruta/inexistente/ffmpeg" }));
    expect(response.statusCode).toBe(503);
    expect(response.json().checks.ffmpeg).toBe("fail");
  });
});
