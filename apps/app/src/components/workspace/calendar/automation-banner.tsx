"use client";
import {
  CALENDAR_AUTOMATION_TEMPLATES,
  type CalendarAutomationPillar,
  type CalendarAutomationStatus,
  shouldShowCalendarAutomationBanner,
} from "@chizpa/shared";
import { useQuery } from "@tanstack/react-query";
import { Sparkles, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";
import { useChat } from "../chat/chat-context";
import { useWorkspace } from "../context";

const DISMISS_EVENT = "chizpa:calendar-banner";
const STALE_MS = 30_000;
const REFETCH_MS = 60_000;

/**
 * Lee del almacenamiento local, tolerando navegadores que lo bloquean.
 * @param key Clave.
 * @returns Valor guardado, o `null`.
 */
function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Momento en que el usuario descartó el aviso (por marca y calendario), y la
 * función para descartarlo. Es `undefined` durante el render del servidor.
 * @param key Clave del descarte.
 */
function useDismissal(key: string) {
  const subscribe = useCallback((onChange: () => void) => {
    window.addEventListener("storage", onChange);
    window.addEventListener(DISMISS_EVENT, onChange);
    return () => {
      window.removeEventListener("storage", onChange);
      window.removeEventListener(DISMISS_EVENT, onChange);
    };
  }, []);
  const raw = useSyncExternalStore(
    subscribe,
    () => readStorage(key),
    () => undefined,
  );
  const value = Number(raw);
  const dismissedAt =
    raw === undefined
      ? undefined
      : Number.isFinite(value) && value > 0
        ? value
        : null;
  const dismiss = () => {
    try {
      window.localStorage.setItem(key, String(Date.now()));
    } catch {
      // Sin almacenamiento el aviso vuelve a aparecer al recargar.
    }
    window.dispatchEvent(new Event(DISMISS_EVENT));
  };
  return { dismissedAt, dismiss };
}

/**
 * Aviso «Chizpita llena tu calendario»: si la marca programa a mano y no tiene
 * la tarea semanal de su calendario, ofrece crearla desde el chat.
 * @param props Calendario (`social` o `seo`).
 */
export function CalendarAutomationBanner({
  pillar,
}: {
  pillar: CalendarAutomationPillar;
}) {
  const t = useTranslations("calendar.automationBanner");
  const tTasks = useTranslations("scheduledTasks");
  const { brand, user } = useWorkspace();
  const chat = useChat();
  const status = useQuery({
    queryKey: ["scheduled-tasks", brand.id, "calendar-automation", pillar],
    queryFn: () =>
      apiFetch<CalendarAutomationStatus>(
        `/api/brands/${brand.id}/scheduled-tasks/calendar-automation?pillar=${pillar}`,
      ),
    staleTime: STALE_MS,
    refetchInterval: REFETCH_MS,
  });
  const { dismissedAt, dismiss } = useDismissal(
    `calendar-automation-banner:${user.id}:${brand.id}:${pillar}`,
  );
  if (dismissedAt === undefined || status.isError) return null;
  if (
    !shouldShowCalendarAutomationBanner(
      status.data,
      dismissedAt,
      status.dataUpdatedAt,
    )
  )
    return null;
  const template = CALENDAR_AUTOMATION_TEMPLATES[pillar];

  return (
    <section
      aria-label={t("label")}
      className="flex flex-wrap items-center gap-3 rounded-card bg-blush/60 p-4"
    >
      <Sparkles size={18} aria-hidden className="shrink-0 text-purple-deep" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="font-semibold">
          {t.rich("title", {
            calendar: (chunks) => (
              <span className="text-purple-deep">{chunks}</span>
            ),
          })}
        </p>
        <p className="text-sm text-muted-foreground">
          {t(`description.${pillar}`)}
        </p>
      </div>
      <Button
        size="sm"
        disabled={chat.state.running}
        onClick={() => chat.send(tTasks(`templates.${template}.prompt`))}
      >
        {t(`setup.${pillar}`)}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={t("dismiss")}
        onClick={dismiss}
      >
        <X size={16} aria-hidden />
      </Button>
    </section>
  );
}
