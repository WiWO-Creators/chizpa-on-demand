"use client";
import { useLocale, useTranslations } from "next-intl";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { PublicSeoConnection, SeoArticleView } from "./use-seo";

const WORDS_PER_MINUTE = 200;

/**
 * Quita el primer `# Título` del cuerpo: la vista previa ya lo muestra arriba.
 * @param bodyMd Markdown del artículo.
 */
function withoutLeadingTitle(bodyMd: string): string {
  return bodyMd.replace(/^\s*#\s+[^\n]*\n+/, "");
}

/**
 * URL con la que se verá el artículo, según la conexión del blog.
 * @param connection Conexión del blog, si hay.
 * @param article Artículo.
 */
function previewUrl(
  connection: PublicSeoConnection | null,
  article: SeoArticleView,
): string {
  if (article.liveUrl) return article.liveUrl;
  const slug = article.slug ?? "";
  if (!connection || connection.provider === "webhook") return `/${slug}`;
  const base =
    connection.provider === "shopify"
      ? `https://${connection.target}/blogs/news`
      : connection.target;
  return `${base.replace(/^https?:\/\//, "")}/${slug}`;
}

/**
 * Vista previa del artículo como página del blog, en un marco de navegador.
 * @param props Artículo, conexión, marca y zona.
 */
export function ArticlePreview({
  article,
  connection,
  brandName,
  timeZone,
}: {
  article: SeoArticleView;
  connection: PublicSeoConnection | null;
  brandName: string;
  timeZone: string;
}) {
  const t = useTranslations("seo.preview");
  const locale = useLocale();
  const body = withoutLeadingTitle(article.bodyMd);
  const minutes = Math.max(
    1,
    Math.ceil(body.split(/\s+/).filter(Boolean).length / WORDS_PER_MINUTE),
  );
  const at = article.publishedAt ?? article.scheduledAt;
  const date = at
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone }).format(
        new Date(at),
      )
    : null;
  return (
    <figure
      aria-label={t("label")}
      className="mx-auto max-w-3xl overflow-hidden rounded-card border border-border bg-card shadow-sm"
    >
      <div className="flex items-center gap-3 border-b border-border bg-muted/70 px-3 py-2">
        <span aria-hidden className="flex gap-1">
          {[0, 1, 2].map((dot) => (
            <span key={dot} className="size-2 rounded-full bg-border" />
          ))}
        </span>
        <span className="min-w-0 flex-1 truncate rounded-pill bg-card px-3 py-1 text-center text-xs text-muted-foreground">
          {t("url", { url: previewUrl(connection, article) })}
        </span>
      </div>
      <article className="flex flex-col gap-4 px-6 py-8 sm:px-10">
        <p className="text-xs font-semibold tracking-wider text-success uppercase">
          {t("kicker")}
        </p>
        <h2 className="font-display text-3xl leading-tight font-semibold text-balance">
          {article.title}
        </h2>
        <p className="text-sm text-muted-foreground">
          {[date, t("readTime", { minutes }), brandName]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {article.coverUrl ? (
          <img
            src={article.coverUrl}
            alt=""
            className="aspect-[16/9] w-full rounded-xl object-cover"
          />
        ) : null}
        <div className="prose-chat leading-relaxed text-pretty">
          <Markdown remarkPlugins={[remarkGfm]}>{body}</Markdown>
        </div>
      </article>
    </figure>
  );
}
