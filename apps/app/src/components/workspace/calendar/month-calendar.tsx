"use client";
import { ChevronLeft, ChevronRight, Loader2, Plus } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import {
  type CalendarDay,
  type CalendarMonth,
  type DayKey,
  dayKeyInZone,
  monthGrid,
  monthOf,
  shiftMonth,
} from "@/lib/social-calendar";

/**
 * Día de hoy y mes visible en la zona de la marca.
 * @param timeZone Zona de la marca.
 */
export function useCalendarMonth(timeZone: string) {
  const [today] = useState(() => dayKeyInZone(new Date(), timeZone));
  const [month, setMonth] = useState<CalendarMonth>(() => monthOf(today));
  return { today, month, setMonth };
}

/**
 * Ítem abierto en el panel, guardado en la query (`?{param}=id`) para que el
 * chat pueda enlazarlo y el panel sobreviva a recargas.
 * @param param Nombre del parámetro.
 * @returns Id abierto y función para abrir o cerrar.
 */
export function useOpenItem(param: string) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const openId = searchParams.get(param);
  function setOpenId(id: string | null) {
    const params = new URLSearchParams(searchParams.toString());
    if (id) params.set(param, id);
    else params.delete(param);
    const qs = params.toString();
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  }
  return { openId, setOpenId };
}

/**
 * Agrupa ítems por día de la marca.
 * @param items Ítems del rango.
 * @param dateOf Fecha de cada ítem.
 * @param timeZone Zona de la marca.
 */
function groupByDay<T>(
  items: T[],
  dateOf: (item: T) => string | null,
  timeZone: string,
): Map<DayKey, T[]> {
  const days = new Map<DayKey, T[]>();
  for (const item of items) {
    const at = dateOf(item);
    if (!at) continue;
    const key = dayKeyInZone(at, timeZone);
    days.set(key, [...(days.get(key) ?? []), item]);
  }
  return days;
}

/**
 * Celda de un día: número, ítems y alta rápida si no pasó.
 * @param props Día, contenido, si es hoy o pasado y alta.
 */
function DayCell({
  day,
  isToday,
  isPast,
  onAdd,
  children,
}: {
  day: CalendarDay;
  isToday: boolean;
  isPast: boolean;
  onAdd: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("calendar");
  return (
    <li
      aria-label={day.key}
      className={cn(
        "group flex min-h-28 flex-col gap-1.5 border-r border-b border-border p-2 [&:nth-child(7n)]:border-r-0",
        isPast && "bg-muted/40",
      )}
    >
      <span className="flex items-center gap-2 text-xs">
        <span
          className={cn(
            "inline-flex min-w-6 justify-center rounded-pill px-1.5 py-0.5 font-semibold",
            isToday && "bg-ink text-white",
            !day.inMonth && "text-muted-foreground/60",
            isPast && !isToday && "text-muted-foreground/60",
          )}
        >
          {day.day}
        </span>
        {isToday ? (
          <span className="text-muted-foreground">{t("today")}</span>
        ) : null}
      </span>
      {children}
      {isPast ? null : (
        <button
          type="button"
          onClick={onAdd}
          className="mx-auto mt-auto flex cursor-pointer items-center gap-1 rounded-pill px-2 py-0.5 text-xs text-muted-foreground opacity-70 transition hover:bg-muted hover:text-foreground hover:opacity-100 focus-visible:opacity-100"
        >
          <Plus size={12} aria-hidden />
          {t("add")}
        </button>
      )}
    </li>
  );
}

export interface MonthCalendarProps<T> {
  title: string;
  createLabel: string;
  loadingLabel: string;
  timeZone: string;
  today: DayKey;
  month: CalendarMonth;
  onMonthChange: (month: CalendarMonth) => void;
  items: T[] | undefined;
  dateOf: (item: T) => string | null;
  keyOf: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  isFetching: boolean;
  isError: boolean;
  onRetry: () => void;
  onCreate: () => void;
  onAdd: (day: DayKey) => void;
  /** Acciones extra junto al botón de crear (p. ej. automatizaciones). */
  actions?: ReactNode;
  /** Aviso bajo el título (p. ej. sugerir automatizar el calendario). */
  banner?: ReactNode;
}

/**
 * Calendario mensual (semana desde el lunes) en la zona de la marca, con
 * navegación, alta por día y estado de carga/error.
 * @param props Encabezado, mes, ítems y acciones.
 */
export function MonthCalendar<T>(props: MonthCalendarProps<T>) {
  const t = useTranslations("calendar");
  const locale = useLocale();
  const { month, today, timeZone, items, dateOf } = props;
  const byDay = useMemo(
    () => groupByDay(items ?? [], dateOf, timeZone),
    [items, dateOf, timeZone],
  );
  const monthLabel = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(month.year, month.month - 1, 1)));
  const weekdayFormat = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone: "UTC",
  });
  const grid = monthGrid(month);

  return (
    <div className="flex w-full flex-col gap-4 p-4 sm:p-6">
      <h1 className="font-display text-3xl font-semibold">{props.title}</h1>
      {props.banner}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => props.onMonthChange(monthOf(today))}
        >
          {t("today")}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("previous")}
          onClick={() => props.onMonthChange(shiftMonth(month, -1))}
        >
          <ChevronLeft size={16} aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("next")}
          onClick={() => props.onMonthChange(shiftMonth(month, 1))}
        >
          <ChevronRight size={16} aria-hidden />
        </Button>
        <h2
          aria-live="polite"
          className="ml-2 font-semibold first-letter:uppercase"
        >
          {monthLabel}
        </h2>
        {props.isFetching ? (
          <Loader2
            size={14}
            aria-label={props.loadingLabel}
            className="animate-spin text-muted-foreground"
          />
        ) : null}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {props.actions}
          <Button variant="outline" size="sm" onClick={props.onCreate}>
            {props.createLabel}
          </Button>
        </div>
      </div>
      {props.isError ? (
        <div className="flex items-center gap-3 text-sm text-destructive">
          {t("loadError")}
          <Button variant="outline" size="sm" onClick={props.onRetry}>
            {t("retry")}
          </Button>
        </div>
      ) : null}
      <div className="overflow-x-auto rounded-card border border-border bg-card">
        <div className="min-w-[44rem]">
          <ol className="grid grid-cols-7 border-b border-border text-[11px] tracking-wider text-muted-foreground uppercase">
            {grid.slice(0, 7).map((day) => (
              <li key={day.key} className="px-2 py-2">
                {weekdayFormat.format(new Date(`${day.key}T00:00:00Z`))}
              </li>
            ))}
          </ol>
          <ol className="grid grid-cols-7">
            {grid.map((day) => (
              <DayCell
                key={day.key}
                day={day}
                isToday={day.key === today}
                isPast={day.key < today}
                onAdd={() => props.onAdd(day.key)}
              >
                {(byDay.get(day.key) ?? []).map((item) => (
                  <div key={props.keyOf(item)}>{props.renderItem(item)}</div>
                ))}
              </DayCell>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
