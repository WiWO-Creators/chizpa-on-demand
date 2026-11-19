"use client";
import { ChevronLeft, ChevronRight, Loader2, Plus } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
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
import { useChat } from "../chat/chat-context";
import { useWorkspace } from "../context";
import { PlatformIcon } from "./platform-icon";
import { PostPanel } from "./post-panel";
import {
  type SocialPostView,
  useSocialPost,
  useSocialPosts,
} from "./use-socials";

/** Color del rótulo de estado de cada post. */
const STATUS_TONE: Record<string, string> = {
  draft: "text-muted-foreground",
  needs_review: "text-rose",
  scheduled: "text-primary",
  publishing: "text-primary",
  published: "text-success",
  failed: "text-destructive",
  partial: "text-destructive",
};

/**
 * Agrupa los posts por día de la marca.
 * @param posts Posts del rango.
 * @param timeZone Zona de la marca.
 */
function groupByDay(
  posts: SocialPostView[],
  timeZone: string,
): Map<DayKey, SocialPostView[]> {
  const days = new Map<DayKey, SocialPostView[]>();
  for (const post of posts) {
    const at = post.scheduledAt ?? post.publishedAt;
    if (!at) continue;
    const key = dayKeyInZone(at, timeZone);
    days.set(key, [...(days.get(key) ?? []), post]);
  }
  return days;
}

/**
 * Chip de un post en la grilla: estado, miniatura y red.
 * @param props Post y acción de abrir.
 */
function PostChip({
  post,
  onOpen,
}: {
  post: SocialPostView;
  onOpen: () => void;
}) {
  const t = useTranslations("socials");
  const thumb = post.media[0]?.thumbUrl ?? post.media[0]?.url;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("openPost", { status: t(`status.${post.status}`) })}
      className="flex w-full cursor-pointer flex-col gap-1 rounded-xl bg-blush/60 p-1.5 text-left transition-colors hover:bg-blush"
    >
      <span
        className={cn(
          "text-center text-[11px] font-semibold",
          STATUS_TONE[post.status],
        )}
      >
        {t(`status.${post.status}`)}
      </span>
      <span className="relative block aspect-square overflow-hidden rounded-lg bg-muted">
        {thumb ? (
          <img src={thumb} alt="" className="size-full object-cover" />
        ) : null}
        <PlatformIcon
          platform={post.platform}
          size={20}
          className="absolute right-1 bottom-1 ring-2 ring-card"
        />
      </span>
    </button>
  );
}

/**
 * Celda de un día del calendario.
 * @param props Día, posts, si es hoy o pasado y acciones.
 */
function DayCell({
  day,
  posts,
  isToday,
  isPast,
  onOpen,
  onAdd,
}: {
  day: CalendarDay;
  posts: SocialPostView[];
  isToday: boolean;
  isPast: boolean;
  onOpen: (id: string) => void;
  onAdd: () => void;
}) {
  const t = useTranslations("socials");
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
      {posts.map((post) => (
        <PostChip key={post.id} post={post} onOpen={() => onOpen(post.id)} />
      ))}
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

/**
 * Calendario social de la marca: grilla mensual en su zona horaria, alta de
 * posts vía chat y panel de revisión (`?post=`).
 */
export function SocialsView() {
  const t = useTranslations("socials");
  const locale = useLocale();
  const { brand } = useWorkspace();
  const chat = useChat();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const timeZone = brand.timezone;
  const [today] = useState(() => dayKeyInZone(new Date(), timeZone));
  const [month, setMonth] = useState<CalendarMonth>(() => monthOf(today));
  const posts = useSocialPosts(brand.id, month, timeZone);
  const byDay = useMemo(
    () => groupByDay(posts.data ?? [], timeZone),
    [posts.data, timeZone],
  );
  const openPostId = searchParams.get("post");
  const openPost = useSocialPost(
    brand.id,
    openPostId,
    posts.data?.find((post) => post.id === openPostId),
  );

  /** Abre o cierra el panel de un post conservando el resto de la URL. */
  function setOpenPost(id: string | null) {
    const params = new URLSearchParams(searchParams.toString());
    if (id) params.set("post", id);
    else params.delete("post");
    const qs = params.toString();
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  }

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
      <h1 className="font-display text-3xl font-semibold">{t("title")}</h1>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setMonth(monthOf(today))}
        >
          {t("today")}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("previous")}
          onClick={() => setMonth(shiftMonth(month, -1))}
        >
          <ChevronLeft size={16} aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("next")}
          onClick={() => setMonth(shiftMonth(month, 1))}
        >
          <ChevronRight size={16} aria-hidden />
        </Button>
        <h2
          aria-live="polite"
          className="ml-2 font-semibold first-letter:uppercase"
        >
          {monthLabel}
        </h2>
        {posts.isFetching ? (
          <Loader2
            size={14}
            aria-label={t("loading")}
            className="animate-spin text-muted-foreground"
          />
        ) : null}
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={() => chat.send(t("createRequest"))}
        >
          {t("create")}
        </Button>
      </div>
      {posts.isError ? (
        <div className="flex items-center gap-3 text-sm text-destructive">
          {t("loadError")}
          <Button
            variant="outline"
            size="sm"
            onClick={() => void posts.refetch()}
          >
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
                posts={byDay.get(day.key) ?? []}
                isToday={day.key === today}
                isPast={day.key < today}
                onOpen={setOpenPost}
                onAdd={() => chat.send(t("addRequest", { date: day.key }))}
              />
            ))}
          </ol>
        </div>
      </div>
      <PostPanel
        open={openPostId !== null}
        post={openPost.data ?? null}
        failed={openPost.isError}
        timeZone={timeZone}
        today={today}
        onClose={() => setOpenPost(null)}
      />
    </div>
  );
}
