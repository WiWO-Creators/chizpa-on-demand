"use client";
import type {
  ApprovalDecision,
  ApprovalWidget,
  AssetRequestType,
  AssetSnapshot,
  CompositeWidget,
  StructuredInput,
  StructuredInputPayload,
} from "@chizpa/shared";
import {
  AlertCircle,
  Check,
  Clapperboard,
  Coins,
  FileText,
  GalleryHorizontal,
  Link2,
  Mail,
  Paperclip,
  Play,
  ShieldAlert,
  X,
} from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { useWorkspace } from "../context";
import { requestAttachments } from "./attachments";

/** Miniatura de un asset según su tipo y estado. */
function AssetThumb({ asset }: { asset: AssetSnapshot }) {
  const pending = asset.status === "pending" || asset.status === "processing";
  const base = "size-16 shrink-0 overflow-hidden rounded-xl bg-muted";
  if (pending)
    return (
      <span
        aria-hidden
        className={cn(
          base,
          "animate-pulse bg-gradient-to-br from-lavender to-muted",
        )}
      />
    );
  if (asset.status === "failed") {
    return (
      <span
        className={cn(
          base,
          "flex items-center justify-center text-destructive",
        )}
      >
        <AlertCircle size={20} aria-hidden />
      </span>
    );
  }
  if (asset.type === "image" && (asset.thumbUrl ?? asset.url)) {
    return (
      <img
        src={asset.thumbUrl ?? asset.url}
        alt=""
        className={cn(base, "object-cover")}
      />
    );
  }
  if (asset.type === "carousel" && asset.thumbUrl) {
    return (
      <span className={cn(base, "relative")}>
        <img src={asset.thumbUrl} alt="" className="size-full object-cover" />
        <GalleryHorizontal
          size={14}
          aria-hidden
          className="absolute top-1 right-1 rounded bg-ink/50 p-0.5 text-white"
        />
      </span>
    );
  }
  if (asset.type === "video" && asset.thumbUrl) {
    return (
      <span className={cn(base, "relative")}>
        <img src={asset.thumbUrl} alt="" className="size-full object-cover" />
        <span className="absolute inset-0 flex items-center justify-center bg-ink/25 text-white">
          <Play size={18} aria-hidden className="fill-current" />
        </span>
      </span>
    );
  }
  const Icon =
    asset.type === "email"
      ? Mail
      : asset.type === "video"
        ? Clapperboard
        : FileText;
  return (
    <span
      className={cn(
        base,
        "flex items-center justify-center bg-lavender text-purple-deep",
      )}
    >
      <Icon size={22} aria-hidden />
    </span>
  );
}

/** Lista de assets generados en el turno, con su avance en vivo. */
function AssetPreview({ assets }: { assets: AssetSnapshot[] }) {
  const t = useTranslations("chat.assets");
  const { brand } = useWorkspace();
  return (
    <section className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        {t("count", { count: assets.length })}
      </p>
      <ul className="flex flex-col gap-2">
        {assets.map((asset, index) => {
          const label =
            asset.title ?? t(`type.${asset.type}`, { index: index + 1 });
          const body = (
            <>
              <AssetThumb asset={asset} />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">
                  {label}
                </span>
                <span
                  className={cn(
                    "block text-xs",
                    asset.status === "failed"
                      ? "text-destructive"
                      : "text-muted-foreground",
                  )}
                >
                  {t(`status.${asset.status}`)}
                  {asset.aspectRatio &&
                  asset.type !== "email" &&
                  asset.type !== "blog"
                    ? ` · ${asset.aspectRatio}`
                    : ""}
                  {asset.durationMs
                    ? ` · ${Math.round(asset.durationMs / 1000)} s`
                    : ""}
                </span>
              </span>
            </>
          );
          return (
            <li key={asset.id}>
              {asset.status === "ready" ? (
                <Link
                  href={`/workspace/${brand.id}/library?asset=${asset.id}`}
                  className="flex items-center gap-3 rounded-2xl p-1 pr-3 transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
                >
                  {body}
                </Link>
              ) : (
                <div
                  className="flex items-center gap-3 p-1 pr-3"
                  aria-busy={asset.status !== "failed"}
                >
                  {body}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Aviso de saldo insuficiente con acceso a recargar. */
function TopupCard({
  required,
  available,
}: {
  required: number;
  available: number;
}) {
  const t = useTranslations("chat.topup");
  const format = useFormatter();
  const { team } = useWorkspace();
  const n = (value: number) =>
    format.number(value, { maximumFractionDigits: 2 });
  return (
    <div className="flex max-w-sm flex-col gap-3 rounded-card border border-border bg-card p-4">
      <p className="flex items-center gap-2 font-semibold">
        <Coins size={18} aria-hidden className="text-orange" />
        {t("title")}
      </p>
      <p className="text-sm text-muted-foreground">
        {t("body", { required: n(required), available: n(available) })}
      </p>
      <Button asChild variant="gradient" size="sm" className="self-start">
        <Link href={`/billing/credits?team=${team.id}`}>{t("cta")}</Link>
      </Button>
    </div>
  );
}

/** Invitación a conectar una cuenta externa. */
function ConnectCard({ platform }: { platform: string }) {
  const t = useTranslations("chat.connect");
  const { brand } = useWorkspace();
  const name = t.has(`platforms.${platform}`)
    ? t(`platforms.${platform}`)
    : platform;
  return (
    <div className="flex max-w-sm items-center gap-3 rounded-card border border-border bg-card p-4">
      <Link2 size={20} aria-hidden className="shrink-0 text-primary" />
      <p className="flex-1 text-sm">{t("body", { platform: name })}</p>
      <Button asChild variant="dark" size="sm">
        <Link href={`/workspace/${brand.id}/integrations`}>{t("cta")}</Link>
      </Button>
    </div>
  );
}

/**
 * Pedido de adjuntos del agente: abre el selector del composer.
 * @param props Mensaje del agente y qué adjuntar.
 */
function AssetsRequestCard({
  message,
  assetType,
  max,
}: {
  message: string;
  assetType: AssetRequestType;
  max: number;
}) {
  const t = useTranslations("chat.attach");
  return (
    <div className="flex max-w-sm items-center gap-3 rounded-card border border-border bg-card p-4">
      <Paperclip size={20} aria-hidden className="shrink-0 text-primary" />
      <p className="flex-1 text-sm">{message}</p>
      <Button
        variant="dark"
        size="sm"
        onClick={() => requestAttachments({ assetType, max })}
      >
        {t("cta")}
      </Button>
    </div>
  );
}

interface ApprovalProps {
  widget: ApprovalWidget;
  disabled: boolean;
  onDecide(decision: ApprovalDecision): void;
}

/**
 * Pedido de aprobación del agente: gasto alto o acción irreversible. Una vez
 * decidido queda como registro con el resultado.
 * @param props Widget, si los botones están bloqueados y la acción al decidir.
 */
export function ApprovalCard({ widget, disabled, onDecide }: ApprovalProps) {
  const t = useTranslations("chat.approval");
  const format = useFormatter();
  const Icon = widget.action === "spend_credits" ? Coins : ShieldAlert;
  return (
    <div className="flex max-w-sm flex-col gap-3 rounded-card border border-border bg-card p-4">
      <p className="flex items-center gap-2 font-semibold">
        <Icon size={18} aria-hidden className="text-orange" />
        {t(`title.${widget.action}`)}
      </p>
      <p className="text-sm">{widget.summary}</p>
      {widget.credits !== undefined && (
        <p className="text-sm text-muted-foreground">
          {t("credits", {
            credits: format.number(widget.credits, {
              maximumFractionDigits: 2,
            }),
          })}
        </p>
      )}
      {widget.decision ? (
        <p
          className={cn(
            "flex items-center gap-1.5 text-sm font-medium",
            widget.decision === "approved"
              ? "text-success"
              : "text-muted-foreground",
          )}
        >
          {widget.decision === "approved" ? (
            <Check size={16} aria-hidden />
          ) : (
            <X size={16} aria-hidden />
          )}
          {t(`decided.${widget.decision}`)}
        </p>
      ) : (
        <div className="flex gap-2">
          <Button
            variant="dark"
            size="sm"
            disabled={disabled}
            onClick={() => onDecide("approved")}
          >
            {t("approve")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => onDecide("rejected")}
          >
            {t("reject")}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * Widget compuesto que envía el agente (salvo aprobaciones, que necesitan el chat).
 * @param widget Definición del widget.
 */
export function CompositeWidgetView({
  widget,
}: {
  widget: Exclude<CompositeWidget, ApprovalWidget>;
}) {
  switch (widget.kind) {
    case "asset.preview":
      return <AssetPreview assets={widget.assets} />;
    case "topup":
      return (
        <TopupCard required={widget.required} available={widget.available} />
      );
    case "connect":
      return <ConnectCard platform={widget.platform} />;
    case "assets.request":
      return (
        <AssetsRequestCard
          message={widget.message}
          assetType={widget.assetType}
          max={widget.max}
        />
      );
  }
}

interface QuestionProps {
  payload: StructuredInputPayload;
  open: boolean;
  disabled: boolean;
  onAnswer(answers: StructuredInput["answers"]): void;
}

/** Pregunta del agente con opciones; una vez respondida queda como registro. */
export function StructuredQuestion({
  payload,
  open,
  disabled,
  onAnswer,
}: QuestionProps) {
  const t = useTranslations("chat.question");
  const [selected, setSelected] = useState<string[]>([]);

  function choose(option: string) {
    if (!payload.multiple)
      return onAnswer({ values: [option], skipped: false });
    setSelected((current) =>
      current.includes(option)
        ? current.filter((value) => value !== option)
        : [...current, option],
    );
  }

  const answered = payload.answers;
  return (
    <fieldset
      className="flex flex-col gap-3 rounded-card border border-border bg-card p-4"
      disabled={!open || disabled}
    >
      <legend className="sr-only">{payload.question}</legend>
      <p className="font-medium">{payload.question}</p>
      <div className="flex flex-wrap gap-2">
        {payload.options.map((option) => {
          const active = answered
            ? answered.values.includes(option)
            : selected.includes(option);
          return (
            <button
              key={option}
              type="button"
              aria-pressed={active}
              onClick={() => choose(option)}
              className={cn(
                "cursor-pointer rounded-pill border px-3 py-1.5 text-sm transition-colors disabled:cursor-default",
                active
                  ? "border-primary bg-lavender text-purple-deep"
                  : "border-border hover:bg-muted",
              )}
            >
              {option}
            </button>
          );
        })}
      </div>
      {open ? (
        <div className="flex gap-2">
          {payload.multiple ? (
            <Button
              size="sm"
              disabled={selected.length === 0}
              onClick={() => onAnswer({ values: selected, skipped: false })}
            >
              {t("send")}
            </Button>
          ) : null}
          {payload.allowSkip ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onAnswer({ values: [], skipped: true })}
            >
              {t("skip")}
            </Button>
          ) : null}
        </div>
      ) : answered?.skipped ? (
        <p className="text-xs text-muted-foreground">{t("skipped")}</p>
      ) : null}
    </fieldset>
  );
}
