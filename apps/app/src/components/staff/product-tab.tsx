"use client";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { apiFetch } from "@/lib/api-client";
import type { StaffEventsResponse, StaffFunnelResponse } from "@/lib/staff-observability-types";

const RANGES = [7, 30, 90] as const;
const SELECT_CLASS = "h-11 rounded-xl border border-border bg-card px-3 text-base outline-none focus-visible:border-primary";

/** Eventos de producto por día y funnel de alta, sobre `product_events`. */
export function ProductTab() {
  const errorMessage = useErrorMessage();
  const [days, setDays] = useState<number>(30);
  const events = useQuery({
    queryKey: ["staff", "observability", "events", days],
    queryFn: () => apiFetch<StaffEventsResponse>(`/api/staff/observability/events?days=${days}`),
  });
  const funnel = useQuery({
    queryKey: ["staff", "observability", "funnel", days],
    queryFn: () => apiFetch<StaffFunnelResponse>(`/api/staff/observability/funnel?days=${days}`),
  });
  const perDay = useMemo(() => totalsByDay(events.data?.daily ?? []), [events.data]);
  const maxDay = Math.max(1, ...perDay.map((entry) => entry.count));

  return (
    <div className="grid gap-8">
      <label className="flex items-center gap-2 text-sm font-semibold">
        Rango
        <select value={days} onChange={(event) => setDays(Number(event.target.value))} className={SELECT_CLASS}>
          {RANGES.map((value) => <option key={value} value={value}>Últimos {value} días</option>)}
        </select>
      </label>
      {events.isError ? <p role="alert" className="text-sm text-destructive">{errorMessage(events.error)}</p> : null}
      <section aria-label="Eventos por nombre" className="grid gap-2">
        <h2 className="text-lg font-bold">Eventos</h2>
        {events.data && events.data.names.length === 0 ? <p className="text-sm text-muted-foreground">Sin eventos en el rango.</p> : null}
        <ul className="grid gap-1 text-sm">
          {events.data?.names.map((entry) => (
            <li key={entry.name} className="flex justify-between rounded-xl bg-muted px-3 py-2">
              <span className="font-mono">{entry.name}</span>
              <span className="font-semibold">{entry.count}</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Eventos por día" className="grid gap-2">
        <h2 className="text-lg font-bold">Por día</h2>
        <ul className="grid gap-1 text-xs">
          {perDay.map((entry) => (
            <li key={entry.day} className="grid grid-cols-[6rem_1fr_3rem] items-center gap-2">
              <span className="text-muted-foreground">{entry.day}</span>
              <span className="h-3 rounded-pill bg-primary" style={{ width: `${(entry.count / maxDay) * 100}%` }} />
              <span className="text-right font-semibold">{entry.count}</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Funnel de alta" className="grid gap-2">
        <h2 className="text-lg font-bold">Funnel de alta</h2>
        {funnel.isError ? <p role="alert" className="text-sm text-destructive">{errorMessage(funnel.error)}</p> : null}
        <ol className="grid gap-2 text-sm">
          {funnel.data?.steps.map((step) => (
            <li key={step.name} className="grid gap-1">
              <div className="flex justify-between">
                <span className="font-mono">{step.name}</span>
                <span className="font-semibold">{step.actors} · {step.percentOfFirst}%</span>
              </div>
              <div className="h-2 rounded-pill bg-muted">
                <div className="h-2 rounded-pill bg-primary" style={{ width: `${Math.min(100, step.percentOfFirst)}%` }} />
              </div>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

/**
 * Suma los eventos de cada día, en orden cronológico.
 * @param daily Conteos por día y nombre.
 */
function totalsByDay(daily: StaffEventsResponse["daily"]): Array<{ day: string; count: number }> {
  const totals = new Map<string, number>();
  for (const entry of daily) totals.set(entry.day, (totals.get(entry.day) ?? 0) + entry.count);
  return [...totals].map(([day, count]) => ({ day, count })).sort((a, b) => a.day.localeCompare(b.day));
}
