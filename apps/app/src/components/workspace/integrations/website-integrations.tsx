"use client";
import {
  SEO_PROVIDERS,
  type SeoConnectionInput,
  type SeoProvider,
} from "@chizpa/shared";
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  Copy,
  Globe,
  Loader2,
  Plus,
  ShoppingBag,
  Webhook,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SidePanel } from "@/components/ui/side-panel";
import { ApiError } from "@/lib/api-client";
import { useWorkspace } from "../context";
import {
  type PublicSeoConnection,
  useSeoConnection,
  useSeoConnectionActions,
} from "../seo/use-seo";
import { useErrorMessage } from "../settings/use-error-message";
import { IntegrationRow } from "./integration-row";
import { ShopifyBlogPanel } from "./shopify-blog-panel";

/**
 * Endpoint público de lectura del destino propio.
 * @param publishKey Clave de la conexión.
 */
const endpointUrl = (publishKey: string) =>
  `${window.location.origin}/api/public/seo/${publishKey}`;

const REASONS = ["unsafeUrl", "credentials", "unreachable"] as const;

/**
 * Motivo conocido por el que el servidor rechazó la conexión.
 * @param error Error de la mutación.
 * @returns Motivo, o `null` si es otro error.
 */
function connectionReason(error: unknown): (typeof REASONS)[number] | null {
  if (!(error instanceof ApiError)) return null;
  const reason = (error.details as { reason?: string } | undefined)?.reason;
  return REASONS.find((known) => known === reason) ?? null;
}

const ICONS: Record<SeoProvider, typeof Globe> = {
  wordpress: Globe,
  shopify: ShoppingBag,
  custom: Globe,
  webhook: Webhook,
};

/** Campos del formulario de cada proveedor (nombre, tipo y si es secreto). */
const FIELDS: Record<
  SeoProvider,
  { name: string; type: "url" | "text" | "password"; optional?: boolean }[]
> = {
  wordpress: [
    { name: "siteUrl", type: "url" },
    { name: "username", type: "text" },
    { name: "appPassword", type: "password" },
  ],
  shopify: [
    { name: "shopDomain", type: "text" },
    { name: "blogId", type: "text" },
    { name: "accessToken", type: "password" },
  ],
  webhook: [
    { name: "url", type: "url" },
    { name: "secret", type: "password", optional: true },
  ],
  custom: [{ name: "blogPageUrl", type: "url" }],
};

/**
 * Arma el input de la API desde el formulario; omite opcionales vacíos.
 * @param provider Proveedor.
 * @param form Datos del formulario.
 */
function toInput(provider: SeoProvider, form: FormData): SeoConnectionInput {
  const values: Record<string, string> = {};
  for (const field of FIELDS[provider]) {
    const value = String(form.get(field.name) ?? "").trim();
    if (value || !field.optional) values[field.name] = value;
  }
  return { provider, ...values } as SeoConnectionInput;
}

/**
 * Texto copiable con botón (clave de lectura, secreto o endpoint).
 * @param props Etiqueta y valor.
 */
function CopyField({ label, value }: { label: string; value: string }) {
  const t = useTranslations("integrations.website");
  return (
    <div className="flex flex-col gap-1 text-sm">
      <span className="font-semibold">{label}</span>
      <span className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2">
        <code className="min-w-0 flex-1 truncate text-xs">{value}</code>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("copy", { label })}
          onClick={() =>
            void navigator.clipboard
              .writeText(value)
              .then(() => toast.success(t("copied")))
          }
        >
          <Copy size={14} aria-hidden />
        </Button>
      </span>
    </div>
  );
}

/**
 * Datos para integrar el destino propio: endpoint de lectura con su clave.
 * @param props Conexión y secreto recién generado del webhook (si hay).
 */
function ConnectionDetails({
  connection,
  webhookSecret,
}: {
  connection: PublicSeoConnection;
  webhookSecret: string | null;
}) {
  const t = useTranslations("integrations.website");
  return (
    <div className="flex flex-col gap-3 rounded-card bg-muted/60 p-4">
      {connection.publishKey ? (
        <>
          <p className="text-sm text-muted-foreground">{t("customHelp")}</p>
          <CopyField
            label={t("endpoint")}
            value={endpointUrl(connection.publishKey)}
          />
        </>
      ) : null}
      {webhookSecret ? (
        <>
          <p className="text-sm text-muted-foreground">{t("secretOnce")}</p>
          <CopyField label={t("fields.secret")} value={webhookSecret} />
        </>
      ) : null}
    </div>
  );
}

/** Proveedores que se conectan por OAuth además del formulario manual. */
type OAuthProvider = "wordpress" | "shopify";
const hasOAuth = (provider: SeoProvider): provider is OAuthProvider =>
  provider === "wordpress" || provider === "shopify";

/**
 * Conexión por OAuth (WordPress.com o la app de Chizpa en Shopify), con un
 * separador hacia el formulario manual que va debajo.
 * @param props Proveedor.
 */
function OAuthConnect({ provider }: { provider: OAuthProvider }) {
  const t = useTranslations("integrations.website");
  const { brand } = useWorkspace();
  const errorMessage = useErrorMessage();
  const { authorize } = useSeoConnectionActions(brand.id);
  const [shopDomain, setShopDomain] = useState("");

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    authorize.mutate(
      provider === "shopify"
        ? { platform: "shopify", shopDomain: shopDomain.trim().toLowerCase() }
        : { platform: "wordpress" },
      { onError: (error) => toast.error(errorMessage(error)) },
    );
  }

  return (
    <form onSubmit={start} className="flex flex-col gap-3">
      {provider === "shopify" ? (
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-semibold">{t("fields.shopDomain")}</span>
          <Input
            name="oauthShopDomain"
            required
            autoComplete="off"
            pattern="[a-zA-Z0-9][a-zA-Z0-9\-]*\.myshopify\.com"
            value={shopDomain}
            onChange={(event) => setShopDomain(event.target.value)}
            placeholder={t("placeholders.shopDomain")}
          />
        </label>
      ) : null}
      <Button type="submit" variant="gradient" disabled={authorize.isPending}>
        {authorize.isPending ? (
          <Loader2 size={16} aria-hidden className="animate-spin" />
        ) : null}
        {t(`oauth.${provider}.action`)}
      </Button>
      <p className="text-xs text-muted-foreground">
        {t(`oauth.${provider}.help`)}
      </p>
      <div
        role="separator"
        className="flex items-center gap-3 text-xs text-muted-foreground"
      >
        <span className="h-px flex-1 bg-border" />
        {t(`oauth.${provider}.or`)}
        <span className="h-px flex-1 bg-border" />
      </div>
    </form>
  );
}

/**
 * Panel para conectar un proveedor: formulario, verificación y datos finales.
 * @param props Proveedor elegido (o `null` cerrado), conexión actual y cierre.
 */
function ConnectPanel({
  provider,
  current,
  onClose,
}: {
  provider: SeoProvider | null;
  current: PublicSeoConnection | null;
  onClose: () => void;
}) {
  const t = useTranslations("integrations.website");
  const { brand } = useWorkspace();
  const errorMessage = useErrorMessage();
  const { connect } = useSeoConnectionActions(brand.id);
  const [result, setResult] = useState<{
    connection: PublicSeoConnection;
    webhookSecret: string | null;
  } | null>(null);
  const close = () => {
    setResult(null);
    connect.reset();
    onClose();
  };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!provider) return;
    connect.mutate(toInput(provider, new FormData(event.currentTarget)), {
      onSuccess: (data) => {
        toast.success(t("connectedToast", { name: t(`${provider}.name`) }));
        if (data.connection.publishKey || data.webhookSecret) setResult(data);
        else close();
      },
    });
  }

  return (
    <SidePanel
      open={provider !== null}
      onOpenChange={(next) => !next && close()}
      title={provider ? t("connectTitle", { name: t(`${provider}.name`) }) : ""}
      description={provider ? t(`${provider}.help`) : undefined}
      backLabel={t("back")}
    >
      {provider && result ? (
        <>
          <ConnectionDetails
            connection={result.connection}
            webhookSecret={result.webhookSecret}
          />
          <Button className="mt-auto" onClick={close}>
            {t("done")}
          </Button>
        </>
      ) : provider ? (
        <>
          {hasOAuth(provider) ? <OAuthConnect provider={provider} /> : null}
          <form onSubmit={submit} className="flex flex-1 flex-col gap-4">
            {FIELDS[provider].map((field) => (
              <label key={field.name} className="flex flex-col gap-1.5 text-sm">
                <span className="font-semibold">
                  {t(`fields.${field.name}`)}
                  {field.optional ? (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      {t("optional")}
                    </span>
                  ) : null}
                </span>
                <Input
                  name={field.name}
                  type={field.type}
                  required={!field.optional}
                  autoComplete="off"
                  placeholder={t(`placeholders.${field.name}`)}
                />
              </label>
            ))}
            {current && current.provider !== provider ? (
              <p className="rounded-card bg-blush/60 p-3 text-sm">
                {t("replaces", { name: t(`${current.provider}.name`) })}
              </p>
            ) : null}
            {connect.isError ? (
              <p
                role="alert"
                className="flex gap-2 rounded-card bg-destructive/10 p-3 text-sm text-destructive"
              >
                <AlertTriangle
                  size={16}
                  aria-hidden
                  className="mt-0.5 shrink-0"
                />
                {connectionReason(connect.error)
                  ? t(`errors.${connectionReason(connect.error)}`)
                  : errorMessage(connect.error)}
              </p>
            ) : null}
            <Button
              type="submit"
              variant={hasOAuth(provider) ? "outline" : "gradient"}
              className="mt-auto"
              disabled={connect.isPending}
            >
              {connect.isPending ? t("verifying") : t("connectAction")}
            </Button>
          </form>
        </>
      ) : null}
    </SidePanel>
  );
}

/**
 * Grupo "Sitio web": un blog conectado por marca (WordPress, Shopify, webhook
 * o destino propio) para publicar los artículos del calendario SEO.
 * @param props Si el selector de blog de Shopify está abierto y su control.
 */
export function WebsiteIntegrations({
  choosingBlog,
  onChooseBlog,
}: {
  choosingBlog: boolean;
  onChooseBlog: (open: boolean) => void;
}) {
  const t = useTranslations("integrations.website");
  const tIntegrations = useTranslations("integrations");
  const { brand } = useWorkspace();
  const errorMessage = useErrorMessage();
  const connection = useSeoConnection(brand.id);
  const { disconnect } = useSeoConnectionActions(brand.id);
  const [panel, setPanel] = useState<SeoProvider | null>(null);
  const [confirming, setConfirming] = useState(false);
  const current = connection.data ?? null;

  return (
    <>
      {SEO_PROVIDERS.map((provider) => {
        const Icon = ICONS[provider];
        const name = t(`${provider}.name`);
        const active = current?.provider === provider ? current : null;
        if (active?.needsBlog) {
          return (
            <IntegrationRow
              key={provider}
              icon={<Icon size={18} aria-hidden />}
              name={name}
              status={t("blog.pending")}
              tone="warn"
            >
              <Button
                variant="outline"
                size="sm"
                onClick={() => onChooseBlog(true)}
              >
                {t("blog.choose")}
              </Button>
            </IntegrationRow>
          );
        }
        const status = active
          ? (active.lastError ?? `${t("connected")} • ${active.target}`)
          : tIntegrations("notConnected");
        return (
          <IntegrationRow
            key={provider}
            icon={<Icon size={18} aria-hidden />}
            name={name}
            status={status}
            tone={active ? (active.lastError ? "warn" : "ok") : "idle"}
          >
            {active?.oauth && provider === "shopify" && !confirming ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("blog.change")}
                onClick={() => onChooseBlog(true)}
              >
                <ArrowLeftRight size={16} aria-hidden />
              </Button>
            ) : null}
            {!active ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("connect", { name })}
                onClick={() => setPanel(provider)}
              >
                <Plus size={16} aria-hidden />
              </Button>
            ) : confirming ? (
              <span className="flex items-center gap-1">
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={disconnect.isPending}
                  onClick={() =>
                    disconnect.mutate(undefined, {
                      onSuccess: () => {
                        setConfirming(false);
                        toast.success(t("disconnectedToast", { name }));
                      },
                      onError: (error) => toast.error(errorMessage(error)),
                    })
                  }
                >
                  {t("disconnectYes")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirming(false)}
                >
                  {t("cancel")}
                </Button>
              </span>
            ) : (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("disconnect", { name })}
                onClick={() => setConfirming(true)}
              >
                <Check size={16} aria-hidden className="text-success" />
              </Button>
            )}
          </IntegrationRow>
        );
      })}
      {current?.publishKey ? (
        <li className="px-1">
          <CopyField
            label={t("endpoint")}
            value={endpointUrl(current.publishKey)}
          />
        </li>
      ) : null}
      <ConnectPanel
        provider={panel}
        current={current}
        onClose={() => setPanel(null)}
      />
      <ShopifyBlogPanel
        brandId={brand.id}
        open={choosingBlog && current?.provider === "shopify"}
        shopDomain={current?.target ?? ""}
        onClose={() => onChooseBlog(false)}
      />
    </>
  );
}
