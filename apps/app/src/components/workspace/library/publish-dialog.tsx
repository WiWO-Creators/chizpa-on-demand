"use client";
import {
  AD_MAX_CREATIVES,
  commonPostTypes,
  type PublishMediaKind,
  postTypesFor,
  SOCIAL_PLATFORM_LIMITS,
  SOCIAL_PLATFORMS,
  type SocialPlatform,
  type SocialPostType,
} from "@chizpa/shared";
import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Megaphone, Share2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { SELECT_CLASS } from "@/components/brand-dna/section-action";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { useWorkspace } from "../context";
import { PlatformIcon } from "../socials/platform-icon";
import { useSocialAccounts } from "../socials/use-socials";
import {
  defaultPlatforms,
  type PublishAsset,
  type PublishPlan,
  publishPlan,
} from "./publish-plan";

interface PublishDialogProps {
  /** Selección a publicar; `null` cierra el diálogo. */
  assets: PublishAsset[] | null;
  onClose: () => void;
}

/**
 * Publicar desde la Library: elegir redes (post en revisión) o ads (borrador
 * del asistente de campaña). Nada se publica sin la aprobación posterior.
 * @param props Selección y cierre.
 */
export function PublishDialog({ assets, onClose }: PublishDialogProps) {
  const t = useTranslations("library.publish");
  const tCommon = useTranslations("common");
  return (
    <Dialog open={assets !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent title={t("title")} closeLabel={tCommon("close")}>
        {assets && (
          <PublishBody
            key={assets.map((asset) => asset.id).join()}
            plan={publishPlan(assets)}
            count={assets.length}
            onDone={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Pasos del diálogo: elegir el destino y, para redes, canales y formato.
 * @param props Plan de la selección, cantidad elegida y cierre.
 */
function PublishBody({
  plan,
  count,
  onDone,
}: {
  plan: PublishPlan;
  count: number;
  onDone: () => void;
}) {
  const [step, setStep] = useState<"choose" | "channels">("choose");
  if (step === "channels" && plan.kind)
    return (
      <ChannelsStep
        plan={plan}
        kind={plan.kind}
        onBack={() => setStep("choose")}
        onDone={onDone}
      />
    );
  return (
    <ChooseStep
      plan={plan}
      count={count}
      onSocial={() => setStep("channels")}
      onDone={onDone}
    />
  );
}

/** Opción grande del primer paso. */
function OptionButton({
  icon,
  title,
  description,
  hint,
  disabled,
  busy,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  hint?: string | null;
  disabled: boolean;
  busy?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      onClick={onClick}
      className="flex cursor-pointer items-start gap-3 rounded-card border border-border bg-card p-4 text-left transition-colors hover:border-primary hover:bg-lavender/40 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-border disabled:hover:bg-card"
    >
      <span
        aria-hidden
        className="flex size-10 shrink-0 items-center justify-center rounded-full bg-blush text-rose"
      >
        {busy ? <Loader2 size={18} className="animate-spin" /> : icon}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="font-semibold">{title}</span>
        <span className="text-sm text-muted-foreground">{description}</span>
        {hint ? <span className="text-xs text-destructive">{hint}</span> : null}
      </span>
    </button>
  );
}

/**
 * Primer paso: redes o ads. Ads abre un borrador del asistente con una
 * variante por pieza.
 * @param props Plan, cantidad elegida y acciones.
 */
function ChooseStep({
  plan,
  count,
  onSocial,
  onDone,
}: {
  plan: PublishPlan;
  count: number;
  onSocial: () => void;
  onDone: () => void;
}) {
  const t = useTranslations("library.publish");
  const startAds = useStartAds(onDone);
  const multi = count > 1;
  const adsHint =
    plan.adsBlocker === "limit"
      ? t("ads.selectionLimit", { max: AD_MAX_CREATIVES })
      : plan.adsBlocker === "unsupported"
        ? t("ads.unsupported")
        : null;
  return (
    <div className="mt-2 flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      {plan.kind ? null : (
        <p role="alert" className="text-sm text-destructive">
          {multi ? t("carousel.noneEligible", { count }) : t("unavailable")}
        </p>
      )}
      <div className="flex flex-col gap-3">
        <OptionButton
          icon={<Share2 size={18} />}
          title={t("social.title")}
          description={
            plan.kind === "carousel"
              ? t("social.multiDescription", { count: plan.socialIds.length })
              : t("social.description")
          }
          hint={
            plan.skipped > 0 && plan.kind
              ? t("carousel.someSkipped", {
                  skipped: plan.skipped,
                  total: count,
                })
              : null
          }
          disabled={!plan.kind}
          onClick={onSocial}
        />
        <OptionButton
          icon={<Megaphone size={18} />}
          title={t("ads.title")}
          description={
            plan.adIds.length > 1
              ? t("ads.multiDescription", { count: plan.adIds.length })
              : t("ads.description")
          }
          hint={adsHint}
          disabled={plan.adsBlocker !== null}
          busy={startAds.isPending}
          onClick={() => startAds.mutate(plan.adIds)}
        />
      </div>
    </div>
  );
}

/**
 * Abre un borrador de campaña con las piezas y lleva al asistente de Ads.
 * @param onDone Cierre del diálogo.
 */
function useStartAds(onDone: () => void) {
  const { brand } = useWorkspace();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  return useMutation({
    mutationFn: (assetIds: string[]) =>
      apiFetch<{ draft: { id: string } }>(
        `/api/brands/${brand.id}/ads/drafts`,
        {
          method: "POST",
          json: { creatives: assetIds.map((assetId) => ({ assetId })) },
        },
      ),
    onSuccess: ({ draft }) => {
      onDone();
      router.push(`/workspace/${brand.id}/ads?draft=${draft.id}`);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}

/**
 * Segundo paso: redes y formato común. Crea un post en revisión por red y
 * abre el primero en el calendario.
 * @param props Plan, media y navegación.
 */
function ChannelsStep({
  plan,
  kind,
  onBack,
  onDone,
}: {
  plan: PublishPlan;
  kind: PublishMediaKind;
  onBack: () => void;
  onDone: () => void;
}) {
  const t = useTranslations("library.publish");
  const tSocials = useTranslations("socials");
  const { brand } = useWorkspace();
  const accounts = useSocialAccounts(brand.id);
  const connected = (accounts.data ?? [])
    .filter((account) => account.status === "connected")
    .map((account) => account.platform);
  const [picked, setPicked] = useState<SocialPlatform[] | null>(null);
  const mediaCount = plan.socialIds.length;
  const platforms = picked ?? defaultPlatforms(kind, connected, mediaCount);
  const options = commonPostTypes(platforms, kind);
  const [postType, setPostType] = useState<SocialPostType | null>(null);
  const effectiveType =
    postType && options.includes(postType) ? postType : (options[0] ?? null);
  const create = useCreatePosts(onDone);

  const toggle = (platform: SocialPlatform) =>
    setPicked(
      platforms.includes(platform)
        ? platforms.filter((value) => value !== platform)
        : [...platforms, platform],
    );

  return (
    <div className="mt-2 flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        {kind === "carousel"
          ? t("channels.subtitleCarousel", { count: plan.socialIds.length })
          : t("channels.subtitle")}
      </p>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold">
          {t("channels.platforms")}
        </legend>
        <ul className="grid gap-2 sm:grid-cols-2">
          {SOCIAL_PLATFORMS.map((platform) => (
            <PlatformOption
              key={platform}
              platform={platform}
              supported={postTypesFor(platform, kind).length > 0}
              tooManyMedia={
                mediaCount > SOCIAL_PLATFORM_LIMITS[platform].maxMedia
              }
              connected={connected.includes(platform)}
              checked={platforms.includes(platform)}
              onToggle={() => toggle(platform)}
            />
          ))}
        </ul>
        <Link
          href={`/workspace/${brand.id}/integrations`}
          className="w-fit text-sm text-primary underline-offset-2 hover:underline"
        >
          {t("channels.connect")}
        </Link>
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="publish-post-type" className="text-sm font-semibold">
          {t("channels.postType")}
        </label>
        <select
          id="publish-post-type"
          value={effectiveType ?? ""}
          disabled={options.length === 0}
          onChange={(event) =>
            setPostType(event.target.value as SocialPostType)
          }
          className={cn(SELECT_CLASS, "h-10 text-sm")}
        >
          {options.map((value) => (
            <option key={value} value={value}>
              {tSocials(`postTypes.${value}`)}
            </option>
          ))}
        </select>
        {platforms.length > 0 && options.length === 0 ? (
          <p role="alert" className="text-sm text-destructive">
            {t("channels.noCommonFormat")}
          </p>
        ) : null}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden />
          {t("back")}
        </Button>
        <Button
          variant="dark"
          disabled={!effectiveType || create.isPending}
          onClick={() =>
            effectiveType &&
            create.mutate({
              platforms,
              postType: effectiveType,
              assetIds: plan.socialIds,
            })
          }
        >
          {create.isPending ? (
            <Loader2 size={14} className="animate-spin" aria-hidden />
          ) : null}
          {t("create")}
        </Button>
      </div>
    </div>
  );
}

/** Red elegible con su estado de conexión. */
function PlatformOption({
  platform,
  supported,
  tooManyMedia,
  connected,
  checked,
  onToggle,
}: {
  platform: SocialPlatform;
  supported: boolean;
  tooManyMedia: boolean;
  connected: boolean;
  checked: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations("library.publish.channels");
  const tSocials = useTranslations("socials");
  const name = tSocials(`platforms.${platform}`);
  const hint = !supported
    ? t("noFormat", { name })
    : tooManyMedia
      ? t("tooManyMedia", {
          name,
          max: SOCIAL_PLATFORM_LIMITS[platform].maxMedia,
        })
      : t(connected ? "connected" : "notConnected");
  return (
    <li>
      <button
        type="button"
        aria-pressed={checked}
        disabled={!supported || tooManyMedia}
        onClick={onToggle}
        className={cn(
          "flex w-full cursor-pointer items-center gap-3 rounded-xl border border-border p-2 text-left text-sm transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
          checked && "border-primary bg-lavender/50",
        )}
      >
        <PlatformIcon platform={platform} size={24} />
        <span className="flex flex-col">
          <span className="font-semibold">{name}</span>
          <span className="text-xs text-muted-foreground">{hint}</span>
        </span>
      </button>
    </li>
  );
}

/**
 * Crea los posts en revisión y abre el primero en el calendario social.
 * @param onDone Cierre del diálogo.
 */
function useCreatePosts(onDone: () => void) {
  const t = useTranslations("library.publish");
  const { brand } = useWorkspace();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  return useMutation({
    mutationFn: (input: {
      platforms: SocialPlatform[];
      postType: SocialPostType;
      assetIds: string[];
    }) =>
      apiFetch<{ postIds: string[] }>(`/api/brands/${brand.id}/social/posts`, {
        method: "POST",
        json: input,
      }),
    onSuccess: ({ postIds }) => {
      toast.success(t("created", { count: postIds.length }), {
        description: t("review"),
      });
      onDone();
      router.push(`/workspace/${brand.id}/socials?post=${postIds[0]}`);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}
