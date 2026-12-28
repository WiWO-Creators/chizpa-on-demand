import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createHealthServer, listenHealthServer } from "./health-server";

const servers: ReturnType<typeof createHealthServer>[] = [];

/** Levanta el servidor en un puerto libre y devuelve su base de URL. */
async function start(checks: Parameters<typeof createHealthServer>[0]): Promise<string> {
  const server = createHealthServer(checks);
  servers.push(server);
  await listenHealthServer(server, 0, "127.0.0.1");
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

describe("health server del worker", () => {
  it("responde 200 con todo sano", async () => {
    const base = await start({ db: async () => undefined, redis: async () => undefined });
    const response = await fetch(`${base}/healthz`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok", checks: { db: "ok", redis: "ok" } });
  });

  it("responde 503 y no filtra detalles si una dependencia cae", async () => {
    const base = await start({
      redis: async () => {
        throw new Error("redis://:clave@host caído");
      },
    });
    const response = await fetch(`${base}/healthz?x=1`);
    expect(response.status).toBe(503);
    const body = await response.text();
    expect(JSON.parse(body)).toEqual({ status: "fail", checks: { redis: "fail" } });
    expect(body).not.toContain("clave");
  });

  it("responde 404 en otras rutas y métodos", async () => {
    const base = await start({});
    expect((await fetch(`${base}/otra`)).status).toBe(404);
    expect((await fetch(`${base}/healthz`, { method: "POST" })).status).toBe(404);
  });
});
