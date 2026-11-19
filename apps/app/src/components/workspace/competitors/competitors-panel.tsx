"use client";
import type { AdvertiserInput } from "@chizpa/shared";
import {
  Check,
  Facebook,
  Instagram,
  Loader2,
  Search,
  Trash2,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SidePanel } from "@/components/ui/side-panel";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { cn } from "@/lib/cn";
import type { CompetitorView } from "@/lib/competitors";
import { useAdvertiserSearch, useCompetitorActions } from "./use-competitors";

/** Espera tras la última tecla antes de buscar. */
const SEARCH_DEBOUNCE_MS = 350;

/**
 * Valor que solo cambia cuando deja de cambiar durante `delay` ms.
 * @param value Valor en vivo.
 * @param delay Espera en ms.
 */
function useDebounced<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/**
 * Avatar redondo con la foto de la página o la inicial.
 * @param props Nombre e imagen.
 */
export function CompetitorAvatar({
  name,
  imageUrl,
  size = 32,
}: {
  name: string;
  imageUrl: string | null;
  size?: number;
}) {
  return imageUrl ? (
    // eslint-disable-next-line @next/next/no-img-element -- imagen externa de Meta, sin optimizar.
    <img
      src={imageUrl}
      alt=""
      width={size}
      height={size}
      className="shrink-0 rounded-full object-cover"
    />
  ) : (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold uppercase"
    >
      {name.charAt(0)}
    </span>
  );
}

/**
 * Seguidores en Instagram y Facebook de un anunciante.
 * @param props Datos de la página.
 */
function Audience({
  instagramUsername,
  instagramFollowers,
  facebookFollowers,
}: Pick<
  AdvertiserInput,
  "instagramUsername" | "instagramFollowers" | "facebookFollowers"
>) {
  const t = useTranslations("competitors.panel");
  const format = useFormatter();
  const count = (value: number) =>
    format.number(value, { notation: "compact" });
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
      {instagramUsername ? (
        <span className="flex items-center gap-1">
          <Instagram size={12} aria-hidden />@{instagramUsername}
          {instagramFollowers !== null
            ? ` · ${t("followers", { count: count(instagramFollowers) })}`
            : null}
        </span>
      ) : null}
      {facebookFollowers !== null ? (
        <span className="flex items-center gap-1">
          <Facebook size={12} aria-hidden />
          {t("followers", { count: count(facebookFollowers) })}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Resultados de la búsqueda, seleccionables, con el botón para guardarlos.
 * @param props Marca, búsqueda, páginas ya seguidas y aviso al guardar.
 */
function SearchResults({
  brandId,
  term,
  followed,
  onSaved,
}: {
  brandId: string;
  term: string;
  followed: Set<string>;
  onSaved: () => void;
}) {
  const t = useTranslations("competitors.panel");
  const errorMessage = useErrorMessage();
  const search = useAdvertiserSearch(brandId, term);
  const { save } = useCompetitorActions(brandId);
  const [picked, setPicked] = useState<Map<string, AdvertiserInput>>(new Map());

  function toggle(advertiser: AdvertiserInput) {
    const next = new Map(picked);
    if (next.has(advertiser.pageId)) next.delete(advertiser.pageId);
    else next.set(advertiser.pageId, advertiser);
    setPicked(next);
  }

  async function submit() {
    try {
      await save.mutateAsync([...picked.values()]);
      toast.success(t("savedTitle"), { description: t("savedBody") });
      setPicked(new Map());
      onSaved();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  if (search.isFetching && !search.data) {
    return (
      <Loader2
        size={18}
        aria-label={t("searching")}
        className="mx-auto my-4 animate-spin text-muted-foreground"
      />
    );
  }
  if (search.isError) {
    return (
      <Notice title={t("searchFailedTitle")} body={t("searchFailedBody")} />
    );
  }
  if (!search.data) return null;
  if (search.data.length === 0) {
    return <Notice title={t("noResultsTitle")} body={t("noResultsBody")} />;
  }
  return (
    <div className="flex flex-col gap-1 rounded-card border border-border p-1.5">
      <ul className="flex flex-col">
        {search.data.map((advertiser) => {
          const isFollowed = followed.has(advertiser.pageId);
          const selected = isFollowed || picked.has(advertiser.pageId);
          return (
            <li key={advertiser.pageId}>
              <button
                type="button"
                role="checkbox"
                aria-checked={selected}
                disabled={isFollowed}
                onClick={() => toggle(advertiser)}
                className="flex w-full cursor-pointer items-center gap-3 rounded-xl p-2 text-left transition-colors hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent"
              >
                <CompetitorAvatar
                  name={advertiser.name}
                  imageUrl={advertiser.imageUrl}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className="font-semibold">{advertiser.name}</span>
                    {advertiser.category ? (
                      <span className="text-xs text-muted-foreground">
                        {advertiser.category}
                      </span>
                    ) : null}
                  </span>
                  <Audience {...advertiser} />
                </span>
                <span
                  aria-hidden
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-full border border-border",
                    selected &&
                      "border-primary bg-primary text-primary-foreground",
                  )}
                >
                  {selected ? <Check size={12} /> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <Button
        variant={picked.size ? "gradient" : "outline"}
        disabled={!picked.size || save.isPending}
        aria-busy={save.isPending}
        onClick={submit}
      >
        {save.isPending ? (
          <Loader2 size={16} aria-hidden className="animate-spin" />
        ) : null}
        {t("save", { count: picked.size })}
      </Button>
    </div>
  );
}

/**
 * Aviso breve dentro del panel.
 * @param props Título y texto.
 */
function Notice({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-card border border-dashed border-border p-5 text-center">
      <p className="font-semibold">{title}</p>
      <p className="text-sm text-muted-foreground">{body}</p>
    </div>
  );
}

/**
 * Competidores ya guardados, con la opción de quitarlos.
 * @param props Marca y lista.
 */
function SavedList({
  brandId,
  competitors,
}: {
  brandId: string;
  competitors: CompetitorView[];
}) {
  const t = useTranslations("competitors.panel");
  const errorMessage = useErrorMessage();
  const { remove } = useCompetitorActions(brandId);
  if (competitors.length === 0)
    return <Notice title={t("emptyTitle")} body={t("emptyBody")} />;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-muted-foreground">
        {t("savedCount", { count: competitors.length })}
      </h3>
      <ul className="flex flex-col gap-1">
        {competitors.map((competitor) => {
          const removing =
            remove.isPending && remove.variables === competitor.id;
          return (
            <li
              key={competitor.id}
              className="flex items-center gap-3 rounded-xl p-2"
            >
              <CompetitorAvatar
                name={competitor.name}
                imageUrl={competitor.facebookPageImageUrl}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">
                  {competitor.name}
                </span>
                {removing ? (
                  <span className="text-xs text-muted-foreground">
                    {t("removing")}
                  </span>
                ) : (
                  <Audience {...competitor} />
                )}
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("remove", { name: competitor.name })}
                disabled={removing}
                onClick={() =>
                  remove.mutate(competitor.id, {
                    onError: (error) => toast.error(errorMessage(error)),
                  })
                }
              >
                <Trash2 size={16} aria-hidden />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Panel lateral para buscar anunciantes y administrar los competidores.
 * @param props Marca, competidores guardados y apertura.
 */
export function CompetitorsPanel({
  brandId,
  competitors,
  open,
  onOpenChange,
}: {
  brandId: string;
  competitors: CompetitorView[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("competitors.panel");
  const [query, setQuery] = useState("");
  const term = useDebounced(query, SEARCH_DEBOUNCE_MS);
  const followed = new Set(
    competitors.flatMap((row) =>
      row.facebookPageId ? [row.facebookPageId] : [],
    ),
  );

  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("subtitle")}
      backLabel={t("back")}
    >
      <label className="flex h-11 items-center gap-2 rounded-pill border border-border bg-card px-4 focus-within:border-primary">
        <Search size={16} aria-hidden className="text-muted-foreground" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("searchPlaceholder")}
          aria-label={t("searchLabel")}
          maxLength={80}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
      </label>
      {term.trim().length >= 2 ? (
        <SearchResults
          key={term}
          brandId={brandId}
          term={term}
          followed={followed}
          onSaved={() => setQuery("")}
        />
      ) : null}
      <SavedList brandId={brandId} competitors={competitors} />
    </SidePanel>
  );
}
