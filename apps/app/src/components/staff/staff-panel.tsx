"use client";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import type { TeamSearchResult } from "@/lib/staff-types";
import { TeamDetail } from "./team-detail";

const MIN_QUERY = 2;

/** Búsqueda de equipos y ficha del seleccionado. */
export function StaffPanel() {
  const t = useTranslations("staff");
  const errorMessage = useErrorMessage();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [teamId, setTeamId] = useState<string | null>(null);
  const results = useQuery({
    queryKey: ["staff", "teams", query],
    queryFn: () => apiFetch<{ teams: TeamSearchResult[] }>(`/api/staff/teams?q=${encodeURIComponent(query)}`),
    enabled: query.length >= MIN_QUERY,
  });

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setQuery(draft.trim());
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
      <section aria-label={t("search.label")} className="flex flex-col gap-3">
        <form onSubmit={submit} role="search" className="relative">
          <Search size={16} aria-hidden className="absolute top-1/2 left-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label={t("search.label")}
            placeholder={t("search.placeholder")}
            value={draft}
            minLength={MIN_QUERY}
            onChange={(event) => setDraft(event.target.value)}
            className="pl-10"
          />
        </form>
        {results.isError ? <p role="alert" className="text-sm text-destructive">{errorMessage(results.error)}</p> : null}
        {results.data?.teams.length === 0 ? <p className="text-sm text-muted-foreground">{t("search.empty")}</p> : null}
        <ul className="flex flex-col gap-1">
          {results.data?.teams.map((team) => (
            <li key={team.id}>
              <button
                type="button"
                onClick={() => setTeamId(team.id)}
                aria-current={team.id === teamId ? "true" : undefined}
                className={cn(
                  "w-full rounded-xl px-3 py-2 text-left hover:bg-muted",
                  team.id === teamId && "bg-lavender text-purple-deep hover:bg-lavender",
                )}
              >
                <span className="block truncate text-sm font-semibold">{team.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{team.ownerEmail ?? team.slug}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {teamId ? (
        <TeamDetail key={teamId} teamId={teamId} />
      ) : (
        <p className="self-start rounded-card border border-dashed border-border p-8 text-center text-muted-foreground">
          {t("search.hint")}
        </p>
      )}
    </div>
  );
}
