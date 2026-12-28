"use client";
import type { UpdateSeoArticleInput } from "@chizpa/shared";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import type { SeoArticleView } from "./use-seo";

/**
 * Tarjeta de un dato del artículo.
 * @param props Título y valor.
 */
export function InfoCard({
  label,
  value,
}: {
  label: string;
  value: string | null;
}) {
  return (
    <div className="rounded-card bg-muted p-4 text-sm">
      <p className="font-semibold">{label}</p>
      <p className="mt-1.5 break-words text-muted-foreground">{value || "—"}</p>
    </div>
  );
}

/**
 * Datos de una idea propuesta: tema, enfoque y keyword objetivo.
 * @param props Artículo en estado idea.
 */
export function IdeaDetails({ article }: { article: SeoArticleView }) {
  const t = useTranslations("seo");
  return (
    <>
      <InfoCard label={t("panel.topic")} value={article.topic} />
      <InfoCard
        label={t("panel.type")}
        value={
          article.format
            ? t(`formats.${article.format}` as "formats.listicle")
            : null
        }
      />
      <InfoCard label={t("panel.targetKeyword")} value={article.keyword} />
    </>
  );
}

/**
 * Aviso mientras el worker escribe el artículo; el panel se refresca solo.
 * @param props Artículo en estado writing.
 */
export function WritingState({ article }: { article: SeoArticleView }) {
  const t = useTranslations("seo.panel");
  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-card bg-muted p-4 text-sm"
    >
      <Loader2
        size={18}
        aria-hidden
        className="shrink-0 animate-spin text-primary"
      />
      <div>
        <p className="font-semibold">
          {t("writingArticle", { title: article.topic })}
        </p>
        <p className="text-xs text-muted-foreground">{t("writingHint")}</p>
      </div>
    </div>
  );
}

type DraftFields = Required<
  Pick<
    UpdateSeoArticleInput,
    "title" | "metaTitle" | "metaDescription" | "slug" | "bodyMd"
  >
>;

/** Largo máximo de los metadatos, igual que la validación del servidor. */
const META_TITLE_MAX = 70;
const META_DESCRIPTION_MAX = 170;

/**
 * Edición del borrador: título, metadatos, slug y cuerpo en Markdown.
 * Solo envía los campos que cambiaron.
 * @param props Artículo, envío pendiente, guardar y cancelar.
 */
export function DraftForm({
  article,
  pending,
  onSave,
  onCancel,
}: {
  article: SeoArticleView;
  pending: boolean;
  onSave: (changes: Partial<DraftFields>) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("seo.panel.draft");
  const id = useId();
  const initial: DraftFields = {
    title: article.title,
    metaTitle: article.metaTitle ?? "",
    metaDescription: article.metaDescription ?? "",
    slug: article.slug ?? "",
    bodyMd: article.bodyMd,
  };
  const [values, setValues] = useState(initial);
  const set =
    (key: keyof DraftFields) => (event: { target: { value: string } }) =>
      setValues((current) => ({ ...current, [key]: event.target.value }));
  const changes = Object.fromEntries(
    (Object.keys(values) as (keyof DraftFields)[])
      .filter((key) => values[key] !== initial[key])
      .map((key) => [key, values[key]]),
  ) as Partial<DraftFields>;
  const dirty = Object.keys(changes).length > 0;

  return (
    <form
      className="flex flex-1 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty) onSave(changes);
      }}
    >
      <Field id={`${id}-title`} label={t("title")}>
        <Input
          id={`${id}-title`}
          required
          maxLength={200}
          value={values.title}
          onChange={set("title")}
        />
      </Field>
      <Field
        id={`${id}-meta-title`}
        label={t("metaTitle")}
        hint={t("chars", {
          count: values.metaTitle.length,
          max: META_TITLE_MAX,
        })}
      >
        <Input
          id={`${id}-meta-title`}
          required
          maxLength={META_TITLE_MAX}
          value={values.metaTitle}
          onChange={set("metaTitle")}
        />
      </Field>
      <Field
        id={`${id}-meta-description`}
        label={t("metaDescription")}
        hint={t("chars", {
          count: values.metaDescription.length,
          max: META_DESCRIPTION_MAX,
        })}
      >
        <Textarea
          id={`${id}-meta-description`}
          maxLength={META_DESCRIPTION_MAX}
          className="min-h-20"
          value={values.metaDescription}
          onChange={set("metaDescription")}
        />
      </Field>
      <Field id={`${id}-slug`} label={t("slug")} hint={t("slugHint")}>
        <Input
          id={`${id}-slug`}
          required
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          value={values.slug}
          onChange={set("slug")}
        />
      </Field>
      <Field id={`${id}-body`} label={t("body")}>
        <Textarea
          id={`${id}-body`}
          required
          className="min-h-72 font-mono text-sm"
          value={values.bodyMd}
          onChange={set("bodyMd")}
        />
      </Field>
      <div className="mt-auto flex flex-col gap-2 pt-2">
        <Button type="submit" variant="gradient" disabled={!dirty || pending}>
          {t("save")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

/**
 * Marca el artículo como publicado a mano (por ejemplo, si se pegó en el blog
 * sin conectar el sitio), con la URL en vivo opcional.
 * @param props Envío pendiente, confirmar y cancelar.
 */
export function MarkPublishedForm({
  pending,
  onConfirm,
  onCancel,
}: {
  pending: boolean;
  onConfirm: (liveUrl: string | undefined) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("seo.panel.markPublished");
  const id = useId();
  const [liveUrl, setLiveUrl] = useState("");
  return (
    <form
      className="flex flex-1 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        onConfirm(liveUrl.trim() || undefined);
      }}
    >
      <Field id={`${id}-url`} label={t("url")} hint={t("urlHint")}>
        <Input
          id={`${id}-url`}
          type="url"
          inputMode="url"
          placeholder="https://"
          value={liveUrl}
          onChange={(event) => setLiveUrl(event.target.value)}
        />
      </Field>
      <div className="mt-auto flex flex-col gap-2 pt-2">
        <Button type="submit" variant="gradient" disabled={pending}>
          {t("confirm")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
