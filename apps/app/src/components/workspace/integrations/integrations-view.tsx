"use client";
import {
  destinationKindOf,
  SOCIAL_PLATFORMS,
  type SocialPlatform,
} from "@chizpa/shared";
import { ArrowLeftRight, Check, Loader2, Plus, RefreshCw } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "../context";
import { useErrorMessage } from "../settings/use-error-message";
import { PlatformIcon } from "../socials/platform-icon";
import {
  type SocialAccountView,
  useAccountActions,
  useSocialAccounts,
} from "../socials/use-socials";
import { DESTINATION_COPY, DestinationPanel } from "./destination-panel";
import { IntegrationRow } from "./integration-row";
import { MetaAdsRow } from "./meta-ads-row";
import { WebsiteIntegrations } from "./website-integrations";

/**
 * Fila de una red social con conectar, reconectar o desconectar.
 * @param props Red, cuenta conectada (si hay) y acciones.
 */
function SocialRow({
  platform,
  account,
  connecting,
  disconnecting,
  onConnect,
  onDisconnect,
  onChooseDestination,
}: {
  platform: SocialPlatform;
  account: SocialAccountView | undefined;
  connecting: boolean;
  disconnecting: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  onChooseDestination: () => void;
}) {
  const t = useTranslations("integrations");
  const name = t(`platforms.${platform}`);
  const [confirming, setConfirming] = useState(false);
  const icon = <PlatformIcon platform={platform} size={22} />;
  if (!account) {
    return (
      <IntegrationRow
        icon={icon}
        name={name}
        status={t("notConnected")}
        tone="idle"
      >
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("connect", { name })}
          disabled={connecting}
          onClick={onConnect}
        >
          {connecting ? (
            <Loader2 size={16} aria-hidden className="animate-spin" />
          ) : (
            <Plus size={16} aria-hidden />
          )}
        </Button>
      </IntegrationRow>
    );
  }
  if (account.status !== "connected") {
    return (
      <IntegrationRow
        icon={icon}
        name={name}
        status={t("reconnectStatus")}
        tone="warn"
      >
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("reconnect", { name })}
          disabled={connecting}
          onClick={onConnect}
        >
          <RefreshCw size={16} aria-hidden className="text-amber-600" />
        </Button>
      </IntegrationRow>
    );
  }
  const kind = destinationKindOf(platform);
  const copy = kind ? DESTINATION_COPY[kind] : null;
  if (account.needsDestination && copy) {
    return (
      <IntegrationRow
        icon={icon}
        name={name}
        status={t(`destination.${copy}.pending`)}
        tone="warn"
      >
        <Button variant="outline" size="sm" onClick={onChooseDestination}>
          {t("destination.choose")}
        </Button>
      </IntegrationRow>
    );
  }
  const handle =
    account.destination?.name ??
    (account.username ? `@${account.username}` : (account.displayName ?? ""));
  return (
    <IntegrationRow
      icon={icon}
      name={name}
      status={`${t("connected")}${handle ? ` • ${handle}` : ""}`}
      tone="ok"
    >
      {copy && !confirming ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t(`destination.${copy}.change`)}
          onClick={onChooseDestination}
        >
          <ArrowLeftRight size={16} aria-hidden />
        </Button>
      ) : null}
      {confirming ? (
        <span className="flex items-center gap-1">
          <Button
            variant="destructive"
            size="sm"
            disabled={disconnecting}
            onClick={onDisconnect}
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
}

/** Plataformas del sitio web que vuelven del OAuth a esta vista. */
const SITE_PLATFORMS: readonly string[] = ["wordpress", "shopify"];

/**
 * Muestra el resultado del OAuth (`?connected=` o `?error=`) una sola vez y
 * limpia la URL. Con `?select=` abre el selector de destino de esa cuenta y
 * con `?selectBlog=1` el selector de blog de Shopify.
 * @param onSelect Recibe la cuenta a la que le falta el destino.
 * @param onSelectBlog Abre el selector de blog.
 */
function useConnectResult(
  onSelect: (accountId: string) => void,
  onSelectBlog: (open: boolean) => void,
) {
  const t = useTranslations("integrations");
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const shown = useRef(false);
  useEffect(() => {
    const connected = searchParams.get("connected");
    const error = searchParams.get("error");
    if (shown.current || (!connected && !error)) return;
    shown.current = true;
    const select = searchParams.get("select");
    if (select) onSelect(select);
    if (searchParams.get("selectBlog")) onSelectBlog(true);
    if (
      connected &&
      (SOCIAL_PLATFORMS as readonly string[]).includes(connected)
    ) {
      toast.success(
        t("connectedToast", {
          name: t(`platforms.${connected as SocialPlatform}`),
        }),
      );
    } else if (connected && SITE_PLATFORMS.includes(connected)) {
      toast.success(
        t("connectedToast", {
          name: t(`website.${connected as "wordpress" | "shopify"}.name`),
        }),
      );
    } else if (error) {
      toast.error(t(error === "denied" ? "deniedToast" : "failedToast"));
    }
    window.history.replaceState(null, "", pathname);
  }, [searchParams, pathname, t, onSelect, onSelectBlog]);
}

/**
 * Columna de integraciones con título.
 * @param props Título y filas.
 */
function Group({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2 rounded-card bg-muted p-2">
      <h2 className="px-1 pt-1 text-sm font-semibold">{title}</h2>
      <ul className="flex flex-col gap-2">{children}</ul>
    </section>
  );
}

/**
 * Vista Integraciones: redes sociales (conectar vía OAuth de Zernio), Ads y
 * sitio web (estas dos en fases siguientes).
 */
export function IntegrationsView() {
  const t = useTranslations("integrations");
  const { brand } = useWorkspace();
  const errorMessage = useErrorMessage();
  const accounts = useSocialAccounts(brand.id);
  const { connect, disconnect } = useAccountActions(brand.id);
  const [choosingId, setChoosingId] = useState<string | null>(null);
  const [choosingBlog, setChoosingBlog] = useState(false);
  useConnectResult(setChoosingId, setChoosingBlog);
  const byPlatform = new Map(
    (accounts.data ?? []).map((account) => [account.platform, account]),
  );
  const choosing =
    accounts.data?.find((account) => account.id === choosingId) ?? null;
  const onError = (error: unknown) => toast.error(errorMessage(error));

  return (
    <div className="flex w-full flex-col gap-5 p-4 sm:p-6">
      <h1 className="font-display text-3xl font-semibold">{t("title")}</h1>
      {accounts.isError ? (
        <div className="flex items-center gap-3 text-sm text-destructive">
          {t("loadError")}
          <Button
            variant="outline"
            size="sm"
            onClick={() => void accounts.refetch()}
          >
            {t("retry")}
          </Button>
        </div>
      ) : null}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Group title={t("groups.social")}>
          {SOCIAL_PLATFORMS.map((platform) => (
            <SocialRow
              key={platform}
              platform={platform}
              account={byPlatform.get(platform)}
              connecting={connect.isPending && connect.variables === platform}
              disconnecting={disconnect.isPending}
              onConnect={() => connect.mutate(platform, { onError })}
              onChooseDestination={() =>
                setChoosingId(byPlatform.get(platform)?.id ?? null)
              }
              onDisconnect={() => {
                const account = byPlatform.get(platform);
                if (account)
                  disconnect.mutate(account.id, {
                    onSuccess: () =>
                      toast.success(
                        t("disconnectedToast", {
                          name: t(`platforms.${platform}`),
                        }),
                      ),
                    onError,
                  });
              }}
            />
          ))}
        </Group>
        <Group title={t("groups.ads")}>
          <MetaAdsRow brandId={brand.id} />
        </Group>
        <Group title={t("groups.website")}>
          <WebsiteIntegrations
            choosingBlog={choosingBlog}
            onChooseBlog={setChoosingBlog}
          />
        </Group>
      </div>
      <DestinationPanel
        brandId={brand.id}
        account={choosing}
        onClose={() => setChoosingId(null)}
      />
    </div>
  );
}
