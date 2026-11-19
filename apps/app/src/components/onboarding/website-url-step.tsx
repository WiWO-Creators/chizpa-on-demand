"use client";
import { defaultBrandName, websiteUrlSchema } from "@chizpa/shared";
import { ArrowRight, Loader2, Search } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { apiFetch } from "@/lib/api-client";
import { StepShell } from "./step-shell";
import {
  NEW_BRAND,
  startResearch,
  stepHref,
  useOnboardingNav,
} from "./use-onboarding";

/**
 * Guarda la web: crea la marca (si es nueva) o actualiza su URL.
 * @param brandId Marca existente o `new`.
 * @param url URL normalizada.
 * @returns ID de la marca.
 */
async function saveWebsite(brandId: string, url: string): Promise<string> {
  if (brandId !== NEW_BRAND) {
    await apiFetch(`/api/brands/${brandId}`, {
      method: "PATCH",
      json: { websiteUrl: url },
    });
    return brandId;
  }
  const brand = await apiFetch<{ id: string }>("/api/brands", {
    method: "POST",
    json: { name: defaultBrandName(url), websiteUrl: url },
  });
  return brand.id;
}

/**
 * Primer paso: la web de la marca. Crea la marca, lanza el research y pasa a
 * los pilares mientras el análisis corre en segundo plano.
 * @param props Marca (o `new`) y URL ya guardada.
 */
export function WebsiteUrlStep({
  brandId,
  initialUrl,
}: {
  brandId: string;
  initialUrl: string | null;
}) {
  const t = useTranslations("onboarding.websiteUrl");
  const errorMessage = useErrorMessage();
  const { advance } = useOnboardingNav();
  const [url, setUrl] = useState(initialUrl ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  /** Marca ya creada en un intento anterior (evita duplicarla al reintentar). */
  const [createdId, setCreatedId] = useState(brandId);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsed = websiteUrlSchema.safeParse(url);
    if (!parsed.success) return setError(t("invalidUrl"));
    setError(null);
    setPending(true);
    try {
      const id = await saveWebsite(createdId, parsed.data);
      setCreatedId(id);
      await startResearch(id);
      await advance(id, "select-pillars");
    } catch (failure) {
      setError(errorMessage(failure));
      setPending(false);
    }
  }

  return (
    <StepShell title={t("title")} description={t("description")}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="relative">
          <Search
            size={16}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            inputMode="url"
            autoComplete="url"
            autoFocus
            aria-label={t("label")}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "website-url-error" : undefined}
            placeholder={t("placeholder")}
            className="h-12 rounded-pill border-2 bg-white pl-10"
          />
        </div>
        {error ? (
          <p
            id="website-url-error"
            role="alert"
            className="-mt-2 text-sm text-destructive"
          >
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-3">
          <Button asChild variant="ghost" className="bg-white">
            <Link href={stepHref(createdId, "manual-brand-profile")}>
              {t("noWebsite")}
            </Link>
          </Button>
          <Button
            type="submit"
            variant="gradient"
            disabled={!url.trim() || pending}
            aria-busy={pending}
          >
            {pending ? t("analyzing") : t("analyze")}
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
