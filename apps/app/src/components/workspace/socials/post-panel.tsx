"use client";
import {
  CAPTION_MAX_CHARS,
  EDITABLE_POST_STATUSES,
  type SocialPostStatusValue,
} from "@chizpa/shared";
import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  Pencil,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SidePanel } from "@/components/ui/side-panel";
import { useChat } from "../chat/chat-context";
import { useWorkspace } from "../context";
import { useErrorMessage } from "../settings/use-error-message";
import { PlatformIcon } from "./platform-icon";
import { RescheduleForm } from "./reschedule-form";
import { type SocialPostView, usePostActions } from "./use-socials";

type Mode = "review" | "reschedule";

const isEditable = (post: SocialPostView) =>
  EDITABLE_POST_STATUSES.includes(post.status as SocialPostStatusValue);

/**
 * Vista previa del post como se verá en la red.
 * @param props Post.
 */
function PostPreview({ post }: { post: SocialPostView }) {
  const media = post.media[0];
  const name = post.account?.displayName ?? post.account?.username;
  return (
    <figure className="overflow-hidden rounded-card border border-border bg-card shadow-sm">
      <figcaption className="flex items-center gap-2 p-2.5 text-sm font-semibold">
        <PlatformIcon platform={post.platform} size={24} />
        {name ?? <span className="font-normal text-muted-foreground">—</span>}
      </figcaption>
      {media?.type === "video" && media.url ? (
        <video
          src={media.url}
          poster={media.thumbUrl ?? undefined}
          controls
          className="aspect-square w-full bg-ink object-cover"
        />
      ) : media?.url ? (
        <img
          src={media.url}
          alt=""
          className="aspect-square w-full object-cover"
        />
      ) : null}
    </figure>
  );
}

/**
 * Caption con edición en línea cuando el estado lo permite.
 * @param props Post, si se puede editar, estado de envío y guardado.
 */
function CaptionCard({
  post,
  editable,
  pending,
  onSave,
}: {
  post: SocialPostView;
  editable: boolean;
  pending: boolean;
  onSave: (caption: string, done: () => void) => void;
}) {
  const t = useTranslations("socials.panel");
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) {
    return (
      <section className="rounded-card bg-muted p-4">
        <h3 className="mb-1.5 text-sm font-semibold">{t("caption")}</h3>
        <p className="text-sm whitespace-pre-wrap">
          {post.caption || t("noCaption")}
        </p>
        {editable ? (
          <div className="flex justify-end">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("editCaption")}
              onClick={() => setDraft(post.caption)}
            >
              <Pencil size={14} aria-hidden />
            </Button>
          </div>
        ) : null}
      </section>
    );
  }
  return (
    <section className="flex flex-col gap-2 rounded-card bg-muted p-4">
      <label htmlFor="post-caption" className="text-sm font-semibold">
        {t("caption")}
      </label>
      <textarea
        id="post-caption"
        value={draft}
        maxLength={CAPTION_MAX_CHARS}
        rows={8}
        onChange={(event) => setDraft(event.target.value)}
        className="w-full resize-y rounded-lg border border-border bg-card p-2 text-sm outline-none focus-visible:border-primary"
      />
      <div className="flex items-center justify-end gap-2">
        <span className="mr-auto text-xs text-muted-foreground">
          {draft.length}/{CAPTION_MAX_CHARS}
        </span>
        <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
          {t("cancel")}
        </Button>
        <Button
          size="sm"
          disabled={pending}
          onClick={() => onSave(draft, () => setDraft(null))}
        >
          {t("save")}
        </Button>
      </div>
    </section>
  );
}

/**
 * Plataforma, tipo y fecha del post.
 * @param props Post, zona y acción de reprogramar (si se permite).
 */
function PostDetails({
  post,
  timeZone,
  onReschedule,
}: {
  post: SocialPostView;
  timeZone: string;
  onReschedule: (() => void) | null;
}) {
  const t = useTranslations("socials");
  const locale = useLocale();
  const at = post.publishedAt ?? post.scheduledAt;
  const when = at
    ? new Intl.DateTimeFormat(locale, {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone,
      }).format(new Date(at))
    : "—";
  return (
    <dl className="divide-y divide-border rounded-card bg-muted px-4 text-sm">
      <div className="flex items-center justify-between py-3">
        <dt>{t("panel.platform")}</dt>
        <dd className="text-muted-foreground">
          {t(`platforms.${post.platform}`)}
        </dd>
      </div>
      <div className="flex items-center justify-between py-3">
        <dt>{t("panel.type")}</dt>
        <dd className="text-muted-foreground">
          {t(`postTypes.${post.postType}`)}
        </dd>
      </div>
      <div className="flex items-center justify-between gap-2 py-3">
        <dt>{t("panel.schedule")}</dt>
        <dd className="flex items-center gap-1 text-muted-foreground">
          {when}
          {onReschedule ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("panel.editSchedule")}
              onClick={onReschedule}
            >
              <Pencil size={14} aria-hidden />
            </Button>
          ) : null}
        </dd>
      </div>
    </dl>
  );
}

/**
 * Avisos del post: cuenta sin conectar o error de publicación.
 * @param props Post.
 */
function PostNotices({ post }: { post: SocialPostView }) {
  const t = useTranslations("socials.panel");
  const { brand } = useWorkspace();
  const needsAccount = !post.account || post.account.status !== "connected";
  return (
    <>
      {post.error ? (
        <p
          role="alert"
          className="flex gap-2 rounded-card bg-destructive/10 p-3 text-sm text-destructive"
        >
          <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0" />
          {post.error}
        </p>
      ) : null}
      {needsAccount && post.status !== "published" ? (
        <p className="flex flex-wrap items-center gap-2 rounded-card bg-blush/60 p-3 text-sm">
          {t("accountMissing", {
            platform: t(`platformName.${post.platform}`),
          })}
          <Link
            href={`/workspace/${brand.id}/integrations`}
            className="font-semibold text-primary underline-offset-2 hover:underline"
          >
            {t("connect")}
          </Link>
        </p>
      ) : null}
      {post.externalUrl ? (
        <a
          href={post.externalUrl}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1.5 text-sm font-semibold text-primary underline-offset-2 hover:underline"
        >
          <ExternalLink size={14} aria-hidden />
          {t("viewPublished")}
        </a>
      ) : null}
    </>
  );
}

/**
 * Botón de borrar con confirmación en línea.
 * @param props Estado de envío y confirmación.
 */
function DeleteButton({
  pending,
  onConfirm,
}: {
  pending: boolean;
  onConfirm: () => void;
}) {
  const t = useTranslations("socials.panel");
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <Button
        variant="ghost"
        size="icon"
        aria-label={t("delete")}
        className="text-destructive"
        onClick={() => setConfirming(true)}
      >
        <Trash2 size={16} aria-hidden />
      </Button>
    );
  }
  return (
    <span className="flex items-center gap-2 text-sm">
      {t("deleteConfirm")}
      <Button
        variant="destructive"
        size="sm"
        disabled={pending}
        onClick={onConfirm}
      >
        {t("deleteYes")}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
        {t("cancel")}
      </Button>
    </span>
  );
}

/**
 * Panel lateral de un post: revisión (caption, detalles, aprobar, editar con el
 * agente, borrar) y reprogramación.
 * @param props Apertura, post cargado, error de carga, zona, hoy y cierre.
 */
export function PostPanel({
  open,
  post,
  failed,
  timeZone,
  today,
  onClose,
}: {
  open: boolean;
  post: SocialPostView | null;
  failed: boolean;
  timeZone: string;
  today: string;
  onClose: () => void;
}) {
  const t = useTranslations("socials.panel");
  const { brand } = useWorkspace();
  const chat = useChat();
  const errorMessage = useErrorMessage();
  const actions = usePostActions(brand.id);
  const [mode, setMode] = useState<Mode>("review");
  const close = () => {
    setMode("review");
    onClose();
  };
  const onError = (error: unknown) => toast.error(errorMessage(error));
  const editable = post ? isEditable(post) : false;
  const canReschedule = post ? editable || post.status === "scheduled" : false;
  const title =
    mode === "reschedule"
      ? t("rescheduleTitle")
      : t(`title.${post?.status ?? "needs_review"}`);

  function reschedule(iso: string) {
    if (!post) return;
    actions.update.mutate(
      { id: post.id, input: { scheduledAt: iso } },
      {
        onSuccess: () => {
          setMode("review");
          toast.success(t("rescheduled"));
        },
        onError,
      },
    );
  }

  return (
    <SidePanel
      open={open}
      onOpenChange={(next) => !next && close()}
      title={title}
      description={mode === "reschedule" ? t("rescheduleBody") : undefined}
      backLabel={t("back")}
    >
      {!post ? (
        failed ? (
          <p className="text-sm text-destructive">{t("loadError")}</p>
        ) : (
          <Loader2
            size={20}
            aria-label={t("loading")}
            className="mx-auto animate-spin text-muted-foreground"
          />
        )
      ) : mode === "reschedule" ? (
        <RescheduleForm
          scheduledAt={post.scheduledAt}
          timeZone={timeZone}
          today={today}
          pending={actions.update.isPending}
          onConfirm={reschedule}
        />
      ) : (
        <div className="flex flex-1 flex-col gap-4">
          {post.status === "publishing" ? null : (
            <div className="-mt-12 flex justify-end">
              <DeleteButton
                pending={actions.remove.isPending}
                onConfirm={() =>
                  actions.remove.mutate(post.id, {
                    onSuccess: () => {
                      close();
                      toast.success(t("deleted"));
                    },
                    onError,
                  })
                }
              />
            </div>
          )}
          <PostPreview post={post} />
          <CaptionCard
            key={post.id}
            post={post}
            editable={editable}
            pending={actions.update.isPending}
            onSave={(caption, done) =>
              actions.update.mutate(
                { id: post.id, input: { caption } },
                {
                  onSuccess: () => {
                    done();
                    toast.success(t("saved"));
                  },
                  onError,
                },
              )
            }
          />
          <PostDetails
            post={post}
            timeZone={timeZone}
            onReschedule={canReschedule ? () => setMode("reschedule") : null}
          />
          <PostNotices post={post} />
          <div className="mt-auto flex flex-col gap-2">
            {editable ? (
              <>
                <Button
                  variant="gradient"
                  disabled={actions.act.isPending}
                  onClick={() =>
                    actions.act.mutate(
                      { id: post.id, action: "approve" },
                      {
                        onSuccess: () => toast.success(t("approved")),
                        onError,
                      },
                    )
                  }
                >
                  {t("approve")}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    chat.send(t("editRequest", { id: post.id }));
                    close();
                  }}
                >
                  <Pencil size={14} aria-hidden />
                  {t("edit")}
                </Button>
              </>
            ) : null}
            {post.status === "scheduled" ? (
              <>
                <Button variant="dark" onClick={() => setMode("reschedule")}>
                  {t("reschedule")}
                </Button>
                <Button
                  variant="outline"
                  disabled={actions.act.isPending}
                  onClick={() =>
                    actions.act.mutate(
                      { id: post.id, action: "cancel" },
                      {
                        onSuccess: () => toast.success(t("cancelled")),
                        onError,
                      },
                    )
                  }
                >
                  {t("cancelSchedule")}
                </Button>
              </>
            ) : null}
          </div>
        </div>
      )}
    </SidePanel>
  );
}
