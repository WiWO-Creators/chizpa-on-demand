/**
 * Un turno activo por hilo: lock en Redis `thread:{id}:lock` con renovación
 * mientras el turno corre y liberación solo por su dueño.
 */
import type { Redis } from "ioredis";

export const LOCK_TTL_MS = 120_000;
const RENEW_EVERY_MS = 30_000;
const RELEASE_SCRIPT = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;
const RENEW_SCRIPT = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("pexpire", KEYS[1], ARGV[2]) else return 0 end`;

export const lockKey = (threadId: string) => `thread:${threadId}:lock`;

export interface ThreadLock {
  release(): Promise<void>;
}

/**
 * Intenta tomar el lock del hilo.
 * @param redis Conexión.
 * @param threadId Hilo.
 * @returns El lock, o `null` si otro turno lo tiene.
 */
export async function acquireThreadLock(redis: Redis, threadId: string): Promise<ThreadLock | null> {
  const key = lockKey(threadId);
  const token = crypto.randomUUID();
  const ok = await redis.set(key, token, "PX", LOCK_TTL_MS, "NX");
  if (ok !== "OK") return null;
  const timer = setInterval(() => void redis.eval(RENEW_SCRIPT, 1, key, token, String(LOCK_TTL_MS)).catch(() => undefined), RENEW_EVERY_MS);
  timer.unref();
  return {
    async release() {
      clearInterval(timer);
      await redis.eval(RELEASE_SCRIPT, 1, key, token);
    },
  };
}
