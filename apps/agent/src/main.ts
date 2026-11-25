/**
 * Proceso del agente (VPS): API SSE del chat. Se apaga ordenadamente con
 * SIGTERM/SIGINT deteniendo los turnos en curso.
 */
import { agentModels, aiConfig } from "@chizpa/ai";
import { toHundredths } from "@chizpa/credits";
import { createDb } from "@chizpa/db";
import { adLibraryFromEnv, socialProviderFromEnv } from "@chizpa/integrations";
import { createQueues, redisConnection } from "@chizpa/jobs";
import { configFromEnv, createObservability, installProcessErrorHandlers, setObservability } from "@chizpa/observability";
import { createSafeFetcher } from "@chizpa/scrape";
import { createStorage } from "@chizpa/storage";
import { loadEnv } from "./env";
import { bridgeRedis, EventHub } from "./hub";
import { startScheduler } from "./scheduler";
import { buildServer } from "./server";

async function main(): Promise<void> {
  const env = loadEnv();
  const db = createDb(env.DATABASE_URL);
  const observability = createObservability({ db, config: configFromEnv("agent") });
  setObservability(observability);
  installProcessErrorHandlers(observability.captureError);
  const redis = redisConnection(env.REDIS_URL);
  const subscriber = redisConnection(env.REDIS_URL);
  const hub = new EventHub();
  const runs = new Map<string, AbortController>();
  const queues = createQueues(redis);
  const ai = aiConfig();
  const storage = createStorage({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    publicUrl: env.S3_PUBLIC_URL,
  });
  const fetcher = createSafeFetcher();
  const deps = {
    db,
    redis,
    queues,
    storage,
    hub,
    fetcher,
    social: socialProviderFromEnv(),
    adLibrary: adLibraryFromEnv(),
    spendApprovalHundredths: toHundredths(env.AGENT_SPEND_APPROVAL_CREDITS),
    messageLimits: { perUserPerMinute: env.AGENT_MESSAGES_PER_MINUTE_USER, perTeamPerMinute: env.AGENT_MESSAGES_PER_MINUTE_TEAM },
    models: agentModels(ai),
    ai,
    runs,
  };
  const app = await buildServer(deps, { appUrl: env.APP_URL, jwtSecret: env.AGENT_JWT_SECRET, logLevel: env.LOG_LEVEL });
  await bridgeRedis(hub, subscriber, db);
  const schedulerConnection = redisConnection(env.REDIS_URL);
  const scheduler = await startScheduler({ ...deps, log: app.log }, queues, schedulerConnection);

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "apagando el agente");
    await scheduler.close();
    for (const run of runs.values()) run.abort();
    await app.close();
    schedulerConnection.disconnect();
    await Promise.all(Object.values(queues).map((queue) => queue.close()));
    await fetcher.close();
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
