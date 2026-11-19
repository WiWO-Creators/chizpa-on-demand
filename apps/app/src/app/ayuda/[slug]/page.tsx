import { HELP_ARTICLES, getHelpArticle } from "@chizpa/shared/help";
import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

/** Los artículos son estáticos: se generan todos en el build. */
export function generateStaticParams(): { slug: string }[] {
  return HELP_ARTICLES.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const article = getHelpArticle((await params).slug);
  if (!article) return {};
  return { title: `${article.title} · Chizpa`, description: article.summary };
}

/** Artículo del centro de ayuda en Markdown. */
export default async function HelpArticlePage({ params }: Props) {
  const article = getHelpArticle((await params).slug);
  if (!article) notFound();
  const t = await getTranslations("help");
  return (
    <>
      <Link
        href="/ayuda"
        className="inline-flex items-center gap-1 self-start text-sm font-semibold text-purple-deep underline-offset-4 hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t("back")}
      </Link>
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-3xl font-bold text-balance">
          {article.title}
        </h1>
        <p className="text-muted-foreground">{article.summary}</p>
      </div>
      <article className="prose-chat rounded-card bg-background p-4 sm:p-6">
        <Markdown remarkPlugins={[remarkGfm]}>{article.body}</Markdown>
      </article>
    </>
  );
}
