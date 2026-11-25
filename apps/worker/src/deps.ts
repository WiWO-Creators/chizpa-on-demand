/** Dependencias compartidas por los procesadores y avisos al hilo. */
import type { AiConfig } from "@chizpa/ai";
import { balanceOf, fromHundredths } from "@chizpa/credits";
import type { Database } from "@chizpa/db";
import type { AdLibraryProvider, AdsProvider, BlogArticle, BlogDestination, BlogPublishResult, EncryptionKeys, SocialProvider } from "@chizpa/integrations";
import { creditsChannel, progressChannel, type ProgressMessage } from "@chizpa/jobs";
import type { SafeFetcher } from "@chizpa/scrape";
import type { AssetSnapshot } from "@chizpa/shared";
import type { Storage } from "@chizpa/storage";
import { updateAssetInWidget } from "@chizpa/threads";
import type { Redis } from "ioredis";
import type { Logger } from "pino";

export interface WorkerDeps {
  db: Database;
  /** Conexión para publicar (no la de BullMQ). */
  publisher: Redis;
  storage: Storage;
  ai: AiConfig;
  /** Descargas de sitios externos (research), con protección SSRF. */
  fetcher: SafeFetcher;
  /** Publicación en redes (Zernio o el falso de desarrollo). */
  social: SocialProvider;
  /** Meta Ads (Zernio o el falso de desarrollo). */
  ads: AdsProvider;
  /** Biblioteca de anuncios de Meta (o la falsa): anuncios de la competencia. */
  adLibrary: AdLibraryProvider;
  /** Publicación en el blog de cada marca. */
  blog: BlogPublisher;
  log: Logger;
}

export interface BlogPublisher {
  /** Clave para descifrar las credenciales; sin ella no se publica en blogs. */
  credentialsKey: EncryptionKeys | null;
  publish(destination: BlogDestination, article: BlogArticle): Promise<BlogPublishResult>;
}

/**
 * Actualiza el asset en el widget del hilo y avisa al agente.
 * @param deps Dependencias.
 * @param target Hilo e ítem del widget (pueden faltar si no vino del chat).
 * @param snapshot Estado del asset.
 */
export async function notifyAsset(
  deps: WorkerDeps,
  target: { threadId: string | null; itemId: string | null },
  snapshot: AssetSnapshot,
): Promise<void> {
  if (!target.threadId || !target.itemId) return;
  const item = await updateAssetInWidget(deps.db, target.itemId, snapshot);
  if (!item) return;
  const message: ProgressMessage = { kind: "item", itemId: item.id };
  await deps.publisher.publish(progressChannel(target.threadId), JSON.stringify(message));
}

/**
 * Publica el saldo actualizado del equipo.
 * @param deps Dependencias.
 * @param teamId Equipo.
 */
export async function notifyCredits(deps: WorkerDeps, teamId: string): Promise<void> {
  const balance = await balanceOf(deps.db, teamId);
  const payload = { available: fromHundredths(balance.availableHundredths), reserved: fromHundredths(balance.reservedHundredths) };
  await deps.publisher.publish(creditsChannel(teamId), JSON.stringify(payload));
}
