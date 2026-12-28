"use client";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { CalendarAutomationBanner } from "../calendar/automation-banner";
import { useChat } from "../chat/chat-context";
import {
  MonthCalendar,
  useCalendarMonth,
  useOpenItem,
} from "../calendar/month-calendar";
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

const postDate = (post: SocialPostView) => post.scheduledAt ?? post.publishedAt;
const postKey = (post: SocialPostView) => post.id;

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
 * Calendario social de la marca: grilla mensual en su zona horaria, alta de
 * posts vía chat y panel de revisión (`?post=`).
 */
export function SocialsView() {
  const t = useTranslations("socials");
  const { brand } = useWorkspace();
  const chat = useChat();
  const timeZone = brand.timezone;
  const { today, month, setMonth } = useCalendarMonth(timeZone);
  const posts = useSocialPosts(brand.id, month, timeZone);
  const { openId, setOpenId } = useOpenItem("post");
  const openPost = useSocialPost(
    brand.id,
    openId,
    posts.data?.find((post) => post.id === openId),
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
        items={posts.data}
        dateOf={postDate}
        keyOf={postKey}
        renderItem={(post) => (
          <PostChip post={post} onOpen={() => setOpenId(post.id)} />
        )}
        isFetching={posts.isFetching}
        isError={posts.isError}
        onRetry={() => void posts.refetch()}
        onCreate={() => chat.send(t("createRequest"))}
        onAdd={(date) => chat.send(t("addRequest", { date }))}
        banner={<CalendarAutomationBanner pillar="social" />}
      />
      <PostPanel
        open={openId !== null}
        post={openPost.data ?? null}
        failed={openPost.isError}
        timeZone={timeZone}
        today={today}
        onClose={() => setOpenId(null)}
      />
    </>
  );
}
