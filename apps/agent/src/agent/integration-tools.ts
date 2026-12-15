/**
 * Herramientas de integraciones y posts: estado de las conexiones, analytics
 * de redes, edición de posts en revisión y desconexión con aprobación.
 */
import { schema } from "@chizpa/db";
import { SocialProviderError } from "@chizpa/integrations";
import {
  getAdAccount,
  getAdsConnection,
  getPost,
  getSeoConnection,
  listSocialAccounts,
  removeAdsConnection,
  removeSeoConnection,
  removeSocialAccount,
  updatePost,
} from "@chizpa/publishing";
import { CAPTION_MAX_CHARS, EDITABLE_POST_STATUSES, isSocialPlatform, SOCIAL_PLATFORMS, socialPlatformSchema } from "@chizpa/shared";
import { tool, type ToolSet } from "ai";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { approvalField, consumeApproval, requestApproval, toolCall } from "./approvals";
import { domainResult, type TurnContext } from "./tools";

const { brands } = schema;

const SEO_PROVIDERS = ["wordpress", "shopify", "custom", "webhook"] as const;
const SOCIAL_PLATFORM_HINT = `Red social: ${SOCIAL_PLATFORMS.join(", ")} u otra que soporte Zernio.`;
const DISCONNECT_PLATFORM = z.union([socialPlatformSchema.describe(SOCIAL_PLATFORM_HINT), z.enum(["meta_ads", ...SEO_PROVIDERS])]);
type DisconnectPlatform = z.infer<typeof DISCONNECT_PLATFORM>;

const ANALYTICS_DEFAULT_LIMIT = 20;
const ANALYTICS_MAX_LIMIT = 40;

const isSeo = (platform: DisconnectPlatform): platform is (typeof SEO_PROVIDERS)[number] => (SEO_PROVIDERS as readonly string[]).includes(platform);

/**
 * Conexiones guardadas de la marca, sin consultar a los proveedores.
 * @param ctx Contexto del turno.
 */
async function integrationsSnapshot(ctx: TurnContext) {
  const { db } = ctx.deps;
  const [social, adsConnection, adAccount, blog] = await Promise.all([
    listSocialAccounts(db, ctx.brand.id),
    getAdsConnection(db, ctx.brand.id),
    getAdAccount(db, ctx.brand.id),
    getSeoConnection(db, ctx.brand.id),
  ]);
  return {
    timezone: ctx.brand.timezone,
    social: social.map((account) => ({ id: account.id, platform: account.provider, name: account.displayName, status: account.status })),
    metaAds: adsConnection ? { status: adsConnection.status, name: adsConnection.displayName, adAccount: adAccount ? { name: adAccount.name, currency: adAccount.currency } : null } : null,
    blog: blog ? { provider: blog.provider, canAutoPublish: blog.canAutoPublish } : null,
  };
}

/**
 * Quita la conexión pedida: primero en el proveedor (si aplica) y luego la fila.
 * @param ctx Contexto del turno.
 * @param platform Red, Meta Ads o destino del blog.
 * @returns `false` si no había nada conectado.
 */
async function removeConnection(ctx: TurnContext, platform: DisconnectPlatform): Promise<boolean> {
  const { db, social } = ctx.deps;
  if (isSeo(platform)) {
    const blog = await getSeoConnection(db, ctx.brand.id);
    if (blog?.provider !== platform) return false;
    await removeSeoConnection(db, ctx.brand.id);
    return true;
  }
  if (platform === "meta_ads") {
    const connection = await getAdsConnection(db, ctx.brand.id);
    if (!connection) return false;
    if (connection.externalAccountId) await social.disconnect(connection.externalAccountId);
    await removeAdsConnection(db, ctx.brand.id);
    return true;
  }
  const accounts = (await listSocialAccounts(db, ctx.brand.id)).filter((account) => account.provider === platform);
  for (const account of accounts) {
    if (account.externalAccountId) await social.disconnect(account.externalAccountId);
    await removeSocialAccount(db, account.id);
  }
  return accounts.length > 0;
}

/**
 * Indica si la marca tiene algo conectado en esa plataforma.
 * @param ctx Contexto del turno.
 * @param platform Plataforma pedida.
 */
async function hasConnection(ctx: TurnContext, platform: DisconnectPlatform): Promise<boolean> {
  const snapshot = await integrationsSnapshot(ctx);
  if (isSeo(platform)) return snapshot.blog?.provider === platform;
  if (platform === "meta_ads") return Boolean(snapshot.metaAds);
  return isSocialPlatform(platform) && snapshot.social.some((account) => account.platform === platform);
}

/**
 * Tools de integraciones y posts del turno.
 * @param ctx Contexto del turno.
 */
export function integrationTools(ctx: TurnContext): ToolSet {
  const { db } = ctx.deps;
  return {
    get_integrations: tool({
      description:
        "Conexiones guardadas de la marca (redes, Meta Ads y blog), incluidas las vencidas o con error, y la zona horaria. No consulta a los proveedores en vivo.",
      inputSchema: z.object({}),
      execute: () => integrationsSnapshot(ctx),
    }),
    update_social_post: tool({
      description:
        "Cambia el texto o la fecha de un post del calendario que aún está en borrador, en revisión o fallido. Vuelve a pedir la aprobación del usuario; no publica nada.",
      inputSchema: z
        .object({
          postId: z.uuid(),
          caption: z.string().trim().max(CAPTION_MAX_CHARS).optional(),
          scheduledAt: z.iso.datetime({ offset: true }).optional(),
        })
        .refine((input) => input.caption !== undefined || input.scheduledAt !== undefined, { message: "Indica caption o scheduledAt." }),
      execute: ({ postId, ...changes }) =>
        domainResult(async () => {
          const { post } = await getPost(db, ctx.brand.id, postId);
          if (!EDITABLE_POST_STATUSES.includes(post.status)) {
            return { status: "not_editable", message: "El post ya está aprobado o publicado; el usuario puede cancelarlo o reprogramarlo desde Socials." };
          }
          const updated = await updatePost(db, ctx.brand.id, postId, changes);
          return { status: "updated", postId, reviewStatus: updated.post.status, scheduledAt: updated.post.scheduledAt?.toISOString() };
        }),
    }),
    get_social_analytics: tool({
      description: "Métricas de los posts publicados en redes (impresiones, alcance, likes, comentarios, etc.), del más reciente al más antiguo. Fechas YYYY-MM-DD, rango máximo 366 días.",
      inputSchema: z.object({
        platform: socialPlatformSchema.describe(SOCIAL_PLATFORM_HINT).optional(),
        fromDate: z.iso.date().optional(),
        toDate: z.iso.date().optional(),
        limit: z.number().int().min(1).max(ANALYTICS_MAX_LIMIT).default(ANALYTICS_DEFAULT_LIMIT),
      }),
      execute: async (input) => {
        const [brand] = await db.select({ profileId: brands.zernioProfileId }).from(brands).where(eq(brands.id, ctx.brand.id));
        if (!brand?.profileId) return { status: "no_accounts", message: "La marca no tiene redes conectadas." };
        try {
          return { status: "ok", posts: await ctx.deps.social.postAnalytics({ profileId: brand.profileId, ...input }) };
        } catch (error) {
          if (error instanceof SocialProviderError) return { status: "error", message: error.message };
          throw error;
        }
      },
    }),
    disconnect_account: tool({
      description:
        "Desconecta una red social, Meta Ads o el blog. Úsala solo si el usuario lo pide; primero muestra una confirmación y, cuando el usuario la acepte, vuelve a llamarla con el approvalId.",
      inputSchema: z.object({ platform: DISCONNECT_PLATFORM, ...approvalField }),
      execute: async (input) => {
        const { call, approvalId } = toolCall("disconnect_account", input);
        if (!(await hasConnection(ctx, input.platform))) return { status: "not_connected" };
        if (!approvalId || !(await consumeApproval(ctx, approvalId, "disconnect", call))) {
          return requestApproval(ctx, "disconnect", call, `Desconectar ${input.platform} de la marca`);
        }
        await removeConnection(ctx, input.platform);
        return { status: "disconnected", platform: input.platform };
      },
    }),
  };
}
