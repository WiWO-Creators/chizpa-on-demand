"use client";
import { ArrowRight, Loader2, Megaphone, Plus, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAdsActions, useAdsStatus } from "../ads/use-ads";
import { useErrorMessage } from "../settings/use-error-message";
import { IntegrationRow } from "./integration-row";

/**
 * Fila de Meta Ads en Integraciones: conectar, reconectar o ir al gestor.
 * @param props Marca.
 */
export function MetaAdsRow({ brandId }: { brandId: string }) {
  const t = useTranslations("integrations");
  const errorMessage = useErrorMessage();
  const status = useAdsStatus(brandId);
  const { connect } = useAdsActions(brandId);
  const name = t("metaAds");
  const icon = <Megaphone size={18} aria-hidden />;
  const connection = status.data?.connection ?? null;
  const onConnect = () => connect.mutate(undefined, { onError: (error) => toast.error(errorMessage(error)) });

  if (connection?.status === "connected") {
    const account = status.data?.adAccount?.name;
    return (
      <IntegrationRow icon={icon} name={name} status={`${t("connected")}${account ? ` • ${account}` : ""}`} tone="ok">
        <Button asChild variant="ghost" size="icon" aria-label={t("openAds")}>
          <Link href={`/workspace/${brandId}/ads`}>
            <ArrowRight size={16} aria-hidden />
          </Link>
        </Button>
      </IntegrationRow>
    );
  }
  const expired = connection !== null;
  return (
    <IntegrationRow icon={icon} name={name} status={t(expired ? "reconnectStatus" : "notConnected")} tone={expired ? "warn" : "idle"}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={t(expired ? "reconnect" : "connect", { name })}
        disabled={connect.isPending || status.isPending}
        onClick={onConnect}
      >
        {connect.isPending ? (
          <Loader2 size={16} aria-hidden className="animate-spin" />
        ) : expired ? (
          <RefreshCw size={16} aria-hidden className="text-amber-600" />
        ) : (
          <Plus size={16} aria-hidden />
        )}
      </Button>
    </IntegrationRow>
  );
}
