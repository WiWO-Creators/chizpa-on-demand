"use client";
import { contentLanguages, updateBrandSchema } from "@chizpa/shared";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Field, Input, Textarea } from "@/components/ui/input";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import {
  SELECT_CLASS,
  SectionAction,
  type SectionActionProps,
} from "./section-action";
import { type BrandDnaView, useBrandDnaMutations } from "./use-brand-dna";

/**
 * Identidad: nombre, descripción, web e idioma del contenido.
 * @param props Vista del Brand DNA y acción de guardar/confirmar.
 */
export function IdentitySection({
  view,
  action,
}: {
  view: BrandDnaView;
  action: SectionActionProps;
}) {
  const t = useTranslations("brandDna.identity");
  const tLang = useTranslations("brandDna.contentLanguages");
  const errorMessage = useErrorMessage();
  const { saveBrand } = useBrandDnaMutations(view.brand.id);
  const [form, setForm] = useState({
    name: view.brand.name,
    description: view.brand.description ?? "",
    websiteUrl: view.brand.websiteUrl ?? "",
    contentLanguage: view.brand.contentLanguage,
  });
  const [errors, setErrors] = useState<
    Partial<Record<keyof typeof form, string>>
  >({});
  const set =
    (key: keyof typeof form) =>
    (
      event: React.ChangeEvent<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >,
    ) =>
      setForm((current) => ({ ...current, [key]: event.target.value }));

  async function submit() {
    const parsed = updateBrandSchema.safeParse({
      name: form.name,
      description: form.description.trim() || null,
      websiteUrl: form.websiteUrl.trim() || null,
      contentLanguage: form.contentLanguage,
    });
    if (!parsed.success) {
      setErrors(
        Object.fromEntries(
          parsed.error.issues.map((issue) => [
            issue.path[0],
            t(`invalid.${String(issue.path[0])}`),
          ]),
        ),
      );
      return;
    }
    setErrors({});
    try {
      await saveBrand.mutateAsync(parsed.data);
      await action.onDone();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <>
      <Field id="dna-name" label={t("name")} error={errors.name}>
        <Input
          id="dna-name"
          value={form.name}
          onChange={set("name")}
          maxLength={80}
          aria-invalid={Boolean(errors.name)}
        />
      </Field>
      <Field
        id="dna-description"
        label={t("description")}
        error={errors.description}
      >
        <Textarea
          id="dna-description"
          value={form.description}
          onChange={set("description")}
          rows={5}
          maxLength={2000}
          placeholder={t("descriptionPlaceholder")}
        />
      </Field>
      <Field id="dna-website" label={t("websiteUrl")} error={errors.websiteUrl}>
        <Input
          id="dna-website"
          value={form.websiteUrl}
          onChange={set("websiteUrl")}
          inputMode="url"
          placeholder="https://"
          aria-invalid={Boolean(errors.websiteUrl)}
        />
      </Field>
      <Field id="dna-language" label={t("contentLanguage")}>
        <select
          id="dna-language"
          value={form.contentLanguage}
          onChange={set("contentLanguage")}
          className={SELECT_CLASS}
        >
          {contentLanguages.map((code) => (
            <option key={code} value={code}>
              {tLang(code)}
            </option>
          ))}
        </select>
      </Field>
      <SectionAction
        {...action}
        pending={saveBrand.isPending}
        onClick={submit}
      />
    </>
  );
}
