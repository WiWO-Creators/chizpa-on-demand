import {
  HELP_ARTICLES,
  HELP_SECTIONS,
  helpArticlePath,
  searchHelp,
} from "@chizpa/shared/help";
import { Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

type Props = { searchParams: Promise<{ q?: string | string[] }> };

const MAX_QUERY_LENGTH = 200;
const SEARCH_RESULTS_LIMIT = 10;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("help");
  return { title: `${t("title")} · Chizpa`, description: t("subtitle") };
}

/** Portada del centro de ayuda: buscador y artículos por sección. */
export default async function HelpIndexPage({ searchParams }: Props) {
  const raw = (await searchParams).q;
  const query =
    (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, MAX_QUERY_LENGTH) ??
    "";
  const t = await getTranslations("help");
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-3xl font-bold text-balance">
          {t("title")}
        </h1>
        <p className="text-muted-foreground">{t("subtitle")}</p>
      </div>
      <form action="/ayuda" role="search" className="flex gap-2">
        <label htmlFor="help-query" className="sr-only">
          {t("searchLabel")}
        </label>
        <input
          id="help-query"
          name="q"
          type="search"
          defaultValue={query}
          maxLength={MAX_QUERY_LENGTH}
          placeholder={t("searchPlaceholder")}
          className="h-11 min-w-0 flex-1 rounded-full border border-border bg-background px-4 text-sm outline-none focus-visible:ring-2 focus-visible:ring-purple-deep"
        />
        <button
          type="submit"
          className="inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-sm font-semibold text-white transition-opacity hover:opacity-90"
        >
          <Search className="size-4" aria-hidden />
          {t("search")}
        </button>
      </form>
      {query ? <SearchResults query={query} /> : <ArticleSections />}
    </>
  );
}

/** Resultados de búsqueda, o aviso si no hay coincidencias. */
async function SearchResults({ query }: { query: string }) {
  const t = await getTranslations("help");
  const results = searchHelp(query, SEARCH_RESULTS_LIMIT);
  return (
    <section aria-labelledby="help-results" className="flex flex-col gap-3">
      <h2 id="help-results" className="text-lg font-semibold">
        {results.length > 0
          ? t("results", { query })
          : t("noResults", { query })}
      </h2>
      <ul className="flex flex-col gap-2">
        {results.map((result) => (
          <li key={result.slug}>
            <Link
              href={result.url}
              className="block rounded-card bg-background p-4 transition-colors hover:bg-muted"
            >
              <span className="font-semibold">{result.title}</span>
              <span className="mt-1 block text-sm text-muted-foreground">
                {result.snippet}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <Link
        href="/ayuda"
        className="self-start text-sm font-semibold text-purple-deep underline-offset-4 hover:underline"
      >
        {t("clear")}
      </Link>
    </section>
  );
}

/** Todos los artículos agrupados por sección. */
async function ArticleSections() {
  const t = await getTranslations("help");
  return HELP_SECTIONS.map((section) => (
    <section
      key={section}
      aria-labelledby={`help-${section}`}
      className="flex flex-col gap-3"
    >
      <h2 id={`help-${section}`} className="text-lg font-semibold">
        {t(`section.${section}`)}
      </h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {HELP_ARTICLES.filter((article) => article.section === section).map(
          (article) => (
            <li key={article.slug}>
              <Link
                href={helpArticlePath(article.slug)}
                className="block h-full rounded-card bg-background p-4 transition-colors hover:bg-muted"
              >
                <span className="font-semibold">{article.title}</span>
                <span className="mt-1 block text-sm text-muted-foreground">
                  {article.summary}
                </span>
              </Link>
            </li>
          ),
        )}
      </ul>
    </section>
  ));
}
