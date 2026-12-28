"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CircleAlert, CircleCheck, Unplug } from "lucide-react";
import Link from "next/link";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { useState } from "react";
import type { NotificationItem, NotificationKind, WorkspaceView } from "@chizpa/shared";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/components/ui/menu";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { useWorkspace } from "./context";

const NOTIFICATIONS_PATH = "/api/me/notifications";
const NOTIFICATIONS_KEY = ["notifications"] as const;
/** Cada cuánto se busca si hay avisos nuevos (además de al volver a la pestaña). */
const POLL_MS = 60_000;

type NotificationsData = { items: NotificationItem[]; unread: number };

/** Vista del workspace que abre cada tipo de aviso. */
const KIND_VIEW: Record<NotificationKind, WorkspaceView> = {
  post_published: "socials",
  post_failed: "socials",
  article_published: "seo",
  article_failed: "seo",
  campaign_launched: "ads",
  campaign_failed: "ads",
  integration_expired: "integrations",
};

/**
 * Campana con los avisos de publicaciones, artículos, campañas e
 * integraciones del equipo. Al abrirla marca todo como visto, pero los puntos
 * de "nuevo" se mantienen mientras el menú siga abierto.
 */
export function NotificationsMenu() {
  const t = useTranslations("notifications");
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: NOTIFICATIONS_KEY,
    queryFn: () => apiFetch<NotificationsData>(NOTIFICATIONS_PATH),
    refetchInterval: POLL_MS,
  });
  const markSeen = useMutation({
    mutationFn: () => apiFetch(NOTIFICATIONS_PATH, { method: "PATCH", body: JSON.stringify({}) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY }),
  });
  // Lista congelada al abrir: así los avisos recién vistos siguen destacados.
  const [opened, setOpened] = useState<NotificationItem[] | null>(null);
  const unread = query.data?.unread ?? 0;

  function onOpenChange(open: boolean) {
    setOpened(open ? (query.data?.items ?? []) : null);
    if (open && unread > 0) markSeen.mutate();
  }

  const label = unread > 0 ? t("labelUnread", { count: unread }) : t("label");
  return (
    <Menu onOpenChange={onOpenChange}>
      <MenuTrigger
        aria-label={label}
        title={label}
        className="relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <Bell size={18} aria-hidden />
        {unread > 0 ? (
          <span
            aria-hidden
            className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-4 font-semibold text-primary-foreground tabular-nums"
          >
            {unread > 9 ? "9+" : unread}
          </span>
        ) : null}
      </MenuTrigger>
      <MenuContent align="end" className="max-h-[min(480px,70vh)] w-80 overflow-y-auto">
        <MenuLabel>{t("title")}</MenuLabel>
        <NotificationList items={opened ?? query.data?.items ?? []} loading={query.isPending} />
      </MenuContent>
    </Menu>
  );
}

/**
 * Filas de la campana o su estado vacío.
 * @param items Avisos a mostrar.
 * @param loading Si todavía no llegó la primera respuesta.
 */
function NotificationList({ items, loading }: { items: NotificationItem[]; loading: boolean }) {
  const t = useTranslations("notifications");
  if (loading) return <p className="px-3 py-6 text-center text-sm text-muted-foreground">{t("loading")}</p>;
  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-1 px-6 py-8 text-center">
        <Bell size={20} aria-hidden className="text-muted-foreground" />
        <p className="text-sm font-medium">{t("emptyTitle")}</p>
        <p className="text-xs text-muted-foreground">{t("emptyBody")}</p>
      </div>
    );
  }
  return items.map((item) => <NotificationRow key={item.id} item={item} />);
}

/**
 * Un aviso: ícono por resultado, texto, etiqueta y hace cuánto. Abre la vista
 * de la marca correspondiente.
 * @param item Aviso.
 */
function NotificationRow({ item }: { item: NotificationItem }) {
  const t = useTranslations("notifications");
  const tIntegrations = useTranslations("integrations");
  const format = useFormatter();
  const now = useNow({ updateInterval: POLL_MS });
  const { brands } = useWorkspace();
  const brandName = brands.find((brand) => brand.id === item.payload.brandId)?.name;
  const provider = item.payload.provider ?? "";
  const providerName =
    provider === "meta_ads"
      ? tIntegrations("metaAds")
      : tIntegrations.has(`platforms.${provider}`)
        ? tIntegrations(`platforms.${provider}`)
        : provider;
  return (
    <MenuItem asChild className="items-start gap-3 py-2.5">
      <Link href={`/workspace/${item.payload.brandId}/${KIND_VIEW[item.kind]}`}>
        <KindIcon kind={item.kind} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm leading-snug">{t(`kinds.${item.kind}`, { provider: providerName })}</span>
          {item.payload.label ? <span className="truncate text-xs text-muted-foreground">{item.payload.label}</span> : null}
          <span className="text-xs text-muted-foreground">
            {brandName ? `${brandName} · ` : ""}
            {format.relativeTime(new Date(item.createdAt), now)}
          </span>
        </span>
        {item.seen ? null : <span aria-label={t("new")} className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />}
      </Link>
    </MenuItem>
  );
}

/**
 * Ícono según el resultado del aviso.
 * @param kind Tipo de aviso.
 */
function KindIcon({ kind }: { kind: NotificationKind }) {
  const failed = kind.endsWith("_failed");
  const Icon = kind === "integration_expired" ? Unplug : failed ? CircleAlert : CircleCheck;
  return (
    <Icon
      size={16}
      aria-hidden
      className={cn("mt-0.5 shrink-0", failed || kind === "integration_expired" ? "text-destructive" : "text-success")}
    />
  );
}
