"use client";
import { updateBrandSchema } from "@chizpa/shared";
import { ArrowRight, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { apiFetch } from "@/lib/api-client";
import { StepShell } from "./step-shell";
import { NEW_BRAND, useOnboardingNav } from "./use-onboarding";

const profileSchema = updateBrandSchema.pick({ name: true, description: true });

/**
 * Paso para marcas sin web: nombre y descripción cargados a mano.
 * @param props Marca (o `new`) y valores ya guardados.
 */
export function ManualProfileStep({
  brandId,
  initial,
}: {
  brandId: string;
  initial: { name: string; description: string | null } | null;
}) {
  const t = useTranslations("onboarding.manual");
  const errorMessage = useErrorMessage();
  const { advance } = useOnboardingNav();
  const [form, setForm] = useState({
    name: initial?.name ?? "",
    description: initial?.description ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [createdId, setCreatedId] = useState(brandId);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsed = profileSchema.safeParse({
      name: form.name,
      description: form.description.trim() || null,
    });
    if (!parsed.success) return setError(t("invalid"));
    setError(null);
    setPending(true);
    try {
      let id = createdId;
      if (id === NEW_BRAND) {
        id = (
          await apiFetch<{ id: string }>("/api/brands", {
            method: "POST",
            json: { name: parsed.data.name },
          })
        ).id;
        setCreatedId(id);
      }
      await apiFetch(`/api/brands/${id}`, {
        method: "PATCH",
        json: parsed.data,
      });
      await advance(id, "select-pillars");
    } catch (failure) {
      setError(errorMessage(failure));
      setPending(false);
    }
  }

  return (
    <StepShell title={t("title")} description={t("description")}>
      <form
        onSubmit={submit}
        noValidate
        className="flex flex-col gap-4 rounded-card bg-white p-5 shadow-sm"
      >
        <Field id="manual-name" label={t("name")}>
          <Input
            id="manual-name"
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
            maxLength={80}
            autoFocus
            required
            placeholder={t("namePlaceholder")}
          />
        </Field>
        <Field
          id="manual-description"
          label={t("descriptionLabel")}
          hint={t("descriptionHint")}
        >
          <Textarea
            id="manual-description"
            value={form.description}
            onChange={(event) =>
              setForm({ ...form, description: event.target.value })
            }
            rows={5}
            maxLength={2000}
            placeholder={t("descriptionPlaceholder")}
          />
        </Field>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end">
          <Button
            type="submit"
            variant="gradient"
            disabled={!form.name.trim() || pending}
            aria-busy={pending}
          >
            {t("continue")}
            {pending ? (
              <Loader2 size={16} aria-hidden className="animate-spin" />
            ) : (
              <ArrowRight size={16} aria-hidden />
            )}
          </Button>
        </div>
      </form>
    </StepShell>
  );
}
