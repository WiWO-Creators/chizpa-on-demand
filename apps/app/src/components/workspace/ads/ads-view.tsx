"use client";
import type { AdAccountOption, AdsStatusView } from "@chizpa/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Megaphone, RefreshCw } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { useChat } from "../chat/chat-context";
import { useWorkspace } from "../context";
import { useErrorMessage } from "../settings/use-error-message";
import { AdsManager } from "./ads-manager";
import { CampaignWizard } from "./campaign-wizard";
import { adsKey, useAdAccountOptions, useAdDraftActions, useAdsActions, useAdsStatus } from "./use-ads";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Muestra una vez el resultado del OAuth de Meta Ads y limpia la URL. */
function useAdsConnectResult() {
  const t = useTranslations("ads");
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const shown = useRef(false);
  useEffect(() => {
    const connected = searchParams.get("connected");
    const error = searchParams.get("error");
    if (shown.current || (!connected && !error)) return;
    shown.current = true;
    if (connected === "meta_ads") toast.success(t("connectedToast"));
    else if (error) toast.error(t("connectFailedToast"));
    window.history.replaceState(null, "", pathname);
  }, [searchParams, pathname, t]);
}

/**
 * Estado bloqueado: conectar Meta o pedirle al agente que guíe el inicio.
 * @param props Estado de la conexión (puede estar vencida) y acciones.
 */
function LockedAds({ status, connecting, onConnect }: { status: AdsStatusView; connecting: boolean; onConnect: () => void }) {
  const t = useTranslations("ads.locked");
  const chat = useChat();
  const expired = status.connection?.status === "expired" || status.connection?.status === "error";
  return (
    <div className="flex flex-col items-center gap-4 rounded-card bg-card px-6 py-16 text-center">
      <span className="flex size-16 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        <Megaphone size={28} aria-hidden />
      </span>
      <h1 className="font-display text-2xl font-semibold">{t(expired ? "expiredTitle" : "title")}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{t(expired ? "expiredBody" : "body")}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="gradient" disabled={connecting} onClick={onConnect}>
          {connecting ? <Loader2 size={16} aria-hidden className="animate-spin" /> : null}
          {t(expired ? "reconnect" : "connect")}
        </Button>
        <Button variant="outline" disabled={chat.state.running} onClick={() => chat.send(t("startRequest"))}>
          {t("startInChat")}
        </Button>
      </div>
    </div>
  );
}

/**
 * Elección de la cuenta publicitaria entre las que alcanza la conexión.
 * @param props Marca y receptor del id elegido.
 */
function AccountPicker({ brandId }: { brandId: string }) {
  const t = useTranslations("ads.accounts");
  const errorMessage = useErrorMessage();
  const options = useAdAccountOptions(brandId, true);
  const { selectAccount, disconnect } = useAdsActions(brandId);
  const choose = (option: AdAccountOption) =>
    selectAccount.mutate(option.id, {
      onSuccess: () => toast.success(t("selectedToast", { name: option.name })),
      onError: (error) => toast.error(errorMessage(error)),
    });
  const accounts = options.data?.accounts ?? [];
  return (
    <div className="flex flex-col gap-4 rounded-card bg-card p-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("body")}</p>
        </div>
        <Button variant="ghost" size="sm" disabled={options.isFetching} onClick={() => void options.refetch()}>
          <RefreshCw size={14} aria-hidden className={cn(options.isFetching && "animate-spin")} />
          {t("refresh")}
        </Button>
      </header>
      {options.isPending ? (
        <Loader2 size={20} aria-label={t("loading")} className="mx-auto my-8 animate-spin text-muted-foreground" />
      ) : options.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(options.error)}
        </p>
      ) : accounts.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {accounts.map((option) => (
            <li key={option.id} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
              <div className="min-w-0">
                <p className="truncate font-semibold">{option.name}</p>
                <p className="text-xs text-muted-foreground">
                  {option.id} · {option.currency}
                  {option.unusableReason ? ` · ${option.unusableReason}` : ""}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={!option.selectable || selectAccount.isPending}
                onClick={() => choose(option)}
              >
                {t("use")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button variant="ghost" size="sm" className="self-start text-destructive" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
        {t("disconnect")}
      </Button>
    </div>
  );
}

/**
 * Vista Ads: conectar Meta, elegir la cuenta publicitaria, gestionar campañas
 * y crear nuevas con el asistente.
 */
export function AdsView() {
  const t = useTranslations("ads");
  const errorMessage = useErrorMessage();
  const client = useQueryClient();
  const { brand } = useWorkspace();
  const status = useAdsStatus(brand.id);
  const { connect } = useAdsActions(brand.id);
  const { create } = useAdDraftActions(brand.id);
  const searchParams = useSearchParams();
  const pathname = usePathname();
  // El agente enlaza a `?draft=<id>` para que el usuario revise y lance su borrador.
  const [draftId, setDraftId] = useState<string | null>(() => {
    const requested = searchParams.get("draft");
    return requested && UUID_PATTERN.test(requested) ? requested : null;
  });
  useAdsConnectResult();

  const startCampaign = () =>
    create.mutate(undefined, {
      onSuccess: ({ draft }) => setDraftId(draft.id),
      onError: (error) => toast.error(errorMessage(error)),
    });
  const closeWizard = () => {
    setDraftId(null);
    if (searchParams.has("draft")) window.history.replaceState(null, "", pathname);
    void client.invalidateQueries({ queryKey: adsKey(brand.id) });
  };

  if (status.isPending)
    return (
      <div className="flex justify-center py-16 text-muted-foreground" role="status" aria-label={t("loading")}>
        <Loader2 size={20} aria-hidden className="animate-spin" />
      </div>
    );
  if (status.isError)
    return (
      <div role="alert" className="m-6 flex flex-col items-center gap-3 rounded-card bg-card py-10 text-sm text-destructive">
        {t("loadError")}
        <Button variant="outline" size="sm" onClick={() => void status.refetch()}>
          {t("retry")}
        </Button>
      </div>
    );
  const { connection, adAccount } = status.data;
  const connected = connection?.status === "connected";
  return (
    <div className="flex w-full flex-col gap-4 p-4 sm:p-6">
      {!connected ? (
        <LockedAds status={status.data} connecting={connect.isPending} onConnect={() => connect.mutate(undefined, { onError: (error) => toast.error(errorMessage(error)) })} />
      ) : !adAccount ? (
        <AccountPicker brandId={brand.id} />
      ) : (
        <>
          <AdsManager brandId={brand.id} account={adAccount} onCreate={startCampaign} />
          <CampaignWizard brandId={brand.id} account={adAccount} draftId={draftId} onClose={closeWizard} />
        </>
      )}
    </div>
  );
}
