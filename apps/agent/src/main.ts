/**
 * Proceso del agente (VPS): API SSE del chat. Se apaga ordenadamente con
 * SIGTERM/SIGINT deteniendo los turnos en curso.
 */
import { agentModels, aiConfig } from "@chizpa/ai";
import { createDb } from "@chizpa/db";
import { createQueues, redisConnection } from "@chizpa/jobs";
import { loadEnv } from "./env";
import { bridgeRedis, EventHub } from "./hub";
import { buildServer } from "./server";

async function main(): Promise<void> {
  const env = loadEnv();
  const db = createDb(env.DATABASE_URL);
  const redis = redisConnection(env.REDIS_URL);
  const subscriber = redisConnection(env.REDIS_URL);
  const hub = new EventHub();
  const runs = new Map<string, AbortController>();
  const queues = createQueues(redis);
  const ai = aiConfig();
  const app = await buildServer({ db, redis, queues, hub, models: agentModels(ai), ai, runs }, { appUrl: env.APP_URL, jwtSecret: env.AGENT_JWT_SECRET, logLevel: env.LOG_LEVEL });
  await bridgeRedis(hub, subscriber, db);

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "apagando el agente");
    for (const run of runs.values()) run.abort();
    await app.close();
    await Promise.all([queues.image.close(), queues.text.close(), queues.maintenance.close()]);
    subscriber.disconnect();
    redis.disconnect();
    await db.$client.end({ timeout: 5 });
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));

  await app.listen({ port: env.PORT, host: env.HOST });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
