"use client";
import { FileText } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { useChat } from "../chat/chat-context";
import {
  MonthCalendar,
  useCalendarMonth,
  useOpenItem,
} from "../calendar/month-calendar";
import { useWorkspace } from "../context";
import { ArticlePanel } from "./article-panel";
import {
  type SeoArticleView,
  useSeoArticle,
  useSeoArticles,
  useSeoConnection,
} from "./use-seo";

/** Color del rótulo de estado de cada artículo. */
const STATUS_TONE: Record<string, string> = {
  idea: "text-muted-foreground",
  outline: "text-muted-foreground",
  draft: "text-rose",
  approved: "text-primary",
  scheduled: "text-success",
  publishing: "text-primary",
  published: "text-success",
  failed: "text-destructive",
};

const articleDate = (article: SeoArticleView) =>
  article.publishedAt ?? article.scheduledAt;
const articleKey = (article: SeoArticleView) => article.id;

/**
 * Chip de un artículo: estado, portada, título y hora.
 * @param props Artículo, zona y acción de abrir.
 */
function ArticleChip({
  article,
  timeZone,
  onOpen,
}: {
  article: SeoArticleView;
  timeZone: string;
  onOpen: () => void;
}) {
  const t = useTranslations("seo");
  const locale = useLocale();
  const at = articleDate(article);
  const time = at
    ? new Intl.DateTimeFormat(locale, {
        hour: "numeric",
        minute: "2-digit",
        timeZone,
      }).format(new Date(at))
    : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("openArticle", {
        title: article.title,
        status: t(`status.${article.status}`),
      })}
      className="flex w-full cursor-pointer flex-col gap-1 rounded-xl bg-success/10 p-1.5 text-left transition-colors hover:bg-success/15"
    >
      <span
        className={cn(
          "text-center text-[11px] font-semibold",
          STATUS_TONE[article.status],
        )}
      >
        {t(`status.${article.status}`)}
      </span>
      <span className="relative flex aspect-[4/3] flex-col items-center justify-center gap-1.5 overflow-hidden rounded-lg bg-muted p-1.5">
        {article.coverUrl ? (
          <img
            src={article.coverUrl}
            alt=""
            className="absolute inset-0 size-full object-cover"
          />
        ) : (
          <FileText
            size={18}
            aria-hidden
            className="absolute top-2 text-muted-foreground"
          />
        )}
        <span className="relative line-clamp-2 rounded-md bg-card/90 px-1.5 py-0.5 text-center text-[11px] leading-tight font-semibold">
          {article.title}
        </span>
        {time ? (
          <span className="relative rounded-pill bg-card/90 px-1.5 text-[10px]">
            {time}
          </span>
        ) : null}
      </span>
    </button>
  );
}

/**
 * Calendario SEO de la marca: artículos de blog programados, alta vía chat y
 * panel de revisión con vista previa (`?article=`).
 */
export function SeoView() {
  const t = useTranslations("seo");
  const { brand } = useWorkspace();
  const chat = useChat();
  const timeZone = brand.timezone;
  const { today, month, setMonth } = useCalendarMonth(timeZone);
  const articles = useSeoArticles(brand.id, month, timeZone);
  const connection = useSeoConnection(brand.id);
  const { openId, setOpenId } = useOpenItem("article");
  const openArticle = useSeoArticle(
    brand.id,
    openId,
    articles.data?.find((article) => article.id === openId),
  );

  return (
    <>
      <MonthCalendar
        title={t("title")}
        createLabel={t("create")}
        loadingLabel={t("loading")}
        timeZone={timeZone}
        today={today}
        month={month}
        onMonthChange={setMonth}
        items={articles.data}
        dateOf={articleDate}
        keyOf={articleKey}
        renderItem={(article) => (
          <ArticleChip
            article={article}
            timeZone={timeZone}
            onOpen={() => setOpenId(article.id)}
          />
        )}
        isFetching={articles.isFetching}
        isError={articles.isError}
        onRetry={() => void articles.refetch()}
        onCreate={() => chat.send(t("createRequest"))}
        onAdd={(date) => chat.send(t("addRequest", { date }))}
      />
      <ArticlePanel
        open={openId !== null}
        article={openArticle.data ?? null}
        connection={connection.data ?? null}
        failed={openArticle.isError}
        timeZone={timeZone}
        today={today}
        onClose={() => setOpenId(null)}
      />
    </>
  );
}
