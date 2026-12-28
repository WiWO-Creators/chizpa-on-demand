"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import type { ObservabilityApp, ObservabilityStatus, StaffErrorDetail, StaffErrorList } from "@/lib/staff-observability-types";

const PAGE_SIZE = 25;
const APPS: Array<ObservabilityApp | ""> = ["", "app", "site", "agent", "worker", "browser"];
const STATUSES: Array<ObservabilityStatus | ""> = ["", "open", "resolved", "ignored"];
const STATUS_LABEL: Record<ObservabilityStatus | "", string> = { "": "Todos", open: "Abiertos", resolved: "Resueltos", ignored: "Ignorados" };
const SELECT_CLASS = "h-11 rounded-xl border border-border bg-card px-3 text-base outline-none focus-visible:border-primary";

/** Fecha corta legible a partir de un ISO. */
function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("es", { dateStyle: "short", timeStyle: "short" });
}

/** Errores agrupados por huella, con filtros y detalle para resolver o ignorar. */
export function ErrorsTab() {
  const errorMessage = useErrorMessage();
  const [app, setApp] = useState<ObservabilityApp | "">("");
  const [status, setStatus] = useState<ObservabilityStatus | "">("open");
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);

  const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
  if (app) params.set("app", app);
  if (status) params.set("status", status);
  if (search) params.set("search", search);
  const list = useQuery({
    queryKey: ["staff", "observability", "errors", app, status, search, offset],
    queryFn: () => apiFetch<StaffErrorList>(`/api/staff/observability/errors?${params}`),
  });

  function resetPage<T>(setter: (value: T) => void) {
    return (value: T) => {
      setter(value);
      setOffset(0);
    };
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setSearch(draft.trim());
    setOffset(0);
  }

  const total = list.data?.total ?? 0;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
      <section aria-label="Errores" className="flex flex-col gap-3">
        <form onSubmit={submit} role="search" className="flex flex-wrap gap-2">
          <Input
            type="search"
            aria-label="Buscar en nombre o mensaje"
            placeholder="Buscar en nombre o mensaje"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="min-w-48 flex-1"
          />
          <select aria-label="App" value={app} onChange={(event) => resetPage(setApp)(event.target.value as ObservabilityApp | "")} className={SELECT_CLASS}>
            {APPS.map((value) => <option key={value} value={value}>{value || "Todas las apps"}</option>)}
          </select>
          <select aria-label="Estado" value={status} onChange={(event) => resetPage(setStatus)(event.target.value as ObservabilityStatus | "")} className={SELECT_CLASS}>
            {STATUSES.map((value) => <option key={value} value={value}>{STATUS_LABEL[value]}</option>)}
          </select>
        </form>
        {list.isError ? <p role="alert" className="text-sm text-destructive">{errorMessage(list.error)}</p> : null}
        {list.data && list.data.groups.length === 0 ? <p className="text-sm text-muted-foreground">Sin errores con estos filtros.</p> : null}
        <ul className="flex flex-col gap-1">
          {list.data?.groups.map((group) => (
            <li key={group.id}>
              <button
                type="button"
                onClick={() => setSelected(group.id)}
                aria-current={group.id === selected ? "true" : undefined}
                className={cn("w-full rounded-xl px-3 py-2 text-left hover:bg-muted", group.id === selected && "bg-lavender text-purple-deep hover:bg-lavender")}
              >
                <span className="block truncate text-sm font-semibold">{group.name}: {group.message}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {group.app} · {group.count} {group.count === 1 ? "vez" : "veces"} · {formatDate(group.lastSeen)} · {STATUS_LABEL[group.status]}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {total > PAGE_SIZE ? (
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <Button variant="outline" size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>Anterior</Button>
            <span>{offset + 1}-{Math.min(offset + PAGE_SIZE, total)} de {total}</span>
            <Button variant="outline" size="sm" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>Siguiente</Button>
          </div>
        ) : null}
      </section>
      {selected ? (
        <ErrorDetail key={selected} id={selected} />
      ) : (
        <p className="self-start rounded-card border border-dashed border-border p-8 text-center text-muted-foreground">Elige un error para ver el detalle.</p>
      )}
    </div>
  );
}

/** Detalle de un grupo: stack, contexto y botones de estado. */
function ErrorDetail({ id }: { id: string }) {
  const errorMessage = useErrorMessage();
  const queryClient = useQueryClient();
  const key = ["staff", "observability", "error", id];
  const detail = useQuery({ queryKey: key, queryFn: () => apiFetch<StaffErrorDetail>(`/api/staff/observability/errors/${id}`) });
  const change = useMutation({
    mutationFn: (status: ObservabilityStatus) => apiFetch<StaffErrorDetail>(`/api/staff/observability/errors/${id}`, { method: "PATCH", json: { status } }),
    onSuccess: (updated) => {
      queryClient.setQueryData(key, updated);
      void queryClient.invalidateQueries({ queryKey: ["staff", "observability", "errors"] });
      toast.success("Estado actualizado");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  if (detail.isError) return <p role="alert" className="text-sm text-destructive">{errorMessage(detail.error)}</p>;
  if (!detail.data) return <p className="text-sm text-muted-foreground">Cargando…</p>;
  const group = detail.data;
  return (
    <article aria-label="Detalle del error" className="grid min-w-0 gap-4 rounded-card border border-border bg-card p-5">
      <header>
        <h2 className="text-lg font-bold break-words">{group.name}</h2>
        <p className="mt-1 text-sm break-words">{group.message}</p>
        <p className="mt-2 text-xs text-muted-foreground">
          {group.app} · {group.environment} · release {group.release ?? "desconocido"} · {group.count} veces · primera {formatDate(group.firstSeen)} · última {formatDate(group.lastSeen)}
        </p>
      </header>
      <div className="flex flex-wrap gap-2">
        {group.status !== "open" ? <Button size="sm" variant="outline" disabled={change.isPending} onClick={() => change.mutate("open")}>Reabrir</Button> : null}
        {group.status !== "resolved" ? <Button size="sm" disabled={change.isPending} onClick={() => change.mutate("resolved")}>Resolver</Button> : null}
        {group.status !== "ignored" ? <Button size="sm" variant="ghost" disabled={change.isPending} onClick={() => change.mutate("ignored")}>Ignorar</Button> : null}
      </div>
      <section>
        <h3 className="text-sm font-semibold">Stack</h3>
        <pre className="mt-1 max-h-80 overflow-auto rounded-xl bg-muted p-3 text-xs whitespace-pre-wrap break-words">{group.stack ?? "Sin stack."}</pre>
      </section>
      <section>
        <h3 className="text-sm font-semibold">Contexto</h3>
        <pre className="mt-1 max-h-60 overflow-auto rounded-xl bg-muted p-3 text-xs whitespace-pre-wrap break-words">{JSON.stringify(group.context, null, 2)}</pre>
      </section>
    </article>
  );
}
