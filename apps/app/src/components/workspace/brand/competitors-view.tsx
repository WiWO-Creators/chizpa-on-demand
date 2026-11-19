"use client";
import { competitorSchema, type CompetitorInput } from "@chizpa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe, Instagram, Loader2, Plus, Trash2, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { SidePanel } from "@/components/ui/side-panel";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { apiFetch } from "@/lib/api-client";
import type { CompetitorView } from "@/lib/competitors";

const competitorsKey = (brandId: string) => ["competitors", brandId] as const;
const FIELDS = [
  "name",
  "domain",
  "instagramUsername",
  "facebookPageUrl",
  "description",
] as const;
type FormState = Record<(typeof FIELDS)[number], string>;

const toForm = (competitor?: CompetitorView): FormState => ({
  name: competitor?.name ?? "",
  domain: competitor?.domain ?? "",
  instagramUsername: competitor?.instagramUsername ?? "",
  facebookPageUrl: competitor?.facebookPageUrl ?? "",
  description: competitor?.description ?? "",
});

/**
 * Competidores de la marca con alta, edición y baja.
 * @param brandId Marca.
 */
function useCompetitors(brandId: string) {
  const queryClient = useQueryClient();
  const base = `/api/brands/${brandId}/competitors`;
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: competitorsKey(brandId) });
  return {
    list: useQuery({
      queryKey: competitorsKey(brandId),
      queryFn: () =>
        apiFetch<{ competitors: CompetitorView[] }>(base).then(
          (body) => body.competitors,
        ),
    }),
    save: useMutation({
      mutationFn: ({ id, input }: { id?: string; input: CompetitorInput }) =>
        id
          ? apiFetch(`${base}/${id}`, { method: "PATCH", json: input })
          : apiFetch(base, { method: "POST", json: input }),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) =>
        apiFetch(`${base}/${id}`, { method: "DELETE" }),
      onSuccess: refresh,
    }),
  };
}

/**
 * Formulario de alta/edición de un competidor.
 * @param props Marca, competidor (si se edita) y cierre.
 */
function CompetitorForm({
  brandId,
  competitor,
  onClose,
}: {
  brandId: string;
  competitor?: CompetitorView;
  onClose: () => void;
}) {
  const t = useTranslations("competitors");
  const errorMessage = useErrorMessage();
  const { save, remove } = useCompetitors(brandId);
  const [form, setForm] = useState(() => toForm(competitor));
  const [invalid, setInvalid] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const blankToNull = (value: string) => value.trim() || null;
    const parsed = competitorSchema.safeParse({
      name: form.name,
      domain: blankToNull(
        form.domain.replace(/^https?:\/\//, "").replace(/\/.*$/, ""),
      ),
      instagramUsername: blankToNull(form.instagramUsername.replace(/^@/, "")),
      facebookPageUrl: blankToNull(form.facebookPageUrl),
      description: blankToNull(form.description),
    });
    setInvalid(!parsed.success);
    if (!parsed.success) return;
    try {
      await save.mutateAsync({ id: competitor?.id, input: parsed.data });
      toast.success(t("saved"));
      onClose();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  async function removeCompetitor() {
    if (!competitor) return;
    try {
      await remove.mutateAsync(competitor.id);
      onClose();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {FIELDS.map((key) => (
        <Field key={key} id={`competitor-${key}`} label={t(`fields.${key}`)}>
          {key === "description" ? (
            <Textarea
              id={`competitor-${key}`}
              value={form[key]}
              onChange={(event) =>
                setForm({ ...form, [key]: event.target.value })
              }
              rows={3}
              maxLength={2000}
            />
          ) : (
            <Input
              id={`competitor-${key}`}
              value={form[key]}
              onChange={(event) =>
                setForm({ ...form, [key]: event.target.value })
              }
              placeholder={t(`placeholders.${key}`)}
            />
          )}
        </Field>
      ))}
      {invalid ? (
        <p role="alert" className="text-sm text-destructive">
          {t("invalid")}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        {competitor ? (
          <Button
            variant="ghost"
            size="icon"
            onClick={removeCompetitor}
            disabled={remove.isPending}
            aria-label={t("remove")}
            className="text-destructive"
          >
            <Trash2 size={16} aria-hidden />
          </Button>
        ) : (
          <span />
        )}
        <Button
          type="submit"
          variant="dark"
          disabled={!form.name.trim() || save.isPending}
          aria-busy={save.isPending}
        >
          {save.isPending ? (
            <Loader2 size={16} aria-hidden className="animate-spin" />
          ) : null}
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

/**
 * Vista Competidores: marcas seguidas y su alta manual. La búsqueda de
 * anunciantes y sus anuncios llegan con la integración de Meta Ads.
 * @param props Marca.
 */
export function CompetitorsPage({ brandId }: { brandId: string }) {
  const t = useTranslations("competitors");
  const { list } = useCompetitors(brandId);
  const [editing, setEditing] = useState<CompetitorView | "new" | null>(null);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Button variant="dark" onClick={() => setEditing("new")}>
          <Plus size={16} aria-hidden />
          {t("add")}
        </Button>
      </header>
      {list.isPending ? (
        <Loader2
          size={20}
          aria-label={t("loading")}
          className="mx-auto animate-spin text-muted-foreground"
        />
      ) : null}
      {list.isSuccess && list.data.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-card border border-dashed border-border p-10 text-center">
          <Users size={26} aria-hidden className="text-muted-foreground" />
          <p className="font-semibold">{t("emptyTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("emptyBody")}</p>
        </div>
      ) : null}
      <ul className="flex flex-col gap-2">
        {list.data?.map((competitor) => (
          <li key={competitor.id}>
            <button
              type="button"
              onClick={() => setEditing(competitor)}
              className="flex w-full cursor-pointer items-center gap-3 rounded-card border border-border bg-card p-3 text-left transition-colors hover:border-primary"
            >
              <span
                className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted font-semibold uppercase"
                aria-hidden
              >
                {competitor.name.charAt(0)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">
                  {competitor.name}
                </span>
                <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  {competitor.domain ? (
                    <span className="flex items-center gap-1">
                      <Globe size={12} aria-hidden />
                      {competitor.domain}
                    </span>
                  ) : null}
                  {competitor.instagramUsername ? (
                    <span className="flex items-center gap-1">
                      <Instagram size={12} aria-hidden />@
                      {competitor.instagramUsername}
                    </span>
                  ) : null}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <SidePanel
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={editing === "new" ? t("newTitle") : t("editTitle")}
        description={t("panelHint")}
        backLabel={t("back")}
      >
        {editing ? (
          <CompetitorForm
            key={editing === "new" ? "new" : editing.id}
            brandId={brandId}
            competitor={editing === "new" ? undefined : editing}
            onClose={() => setEditing(null)}
          />
        ) : null}
      </SidePanel>
    </div>
  );
}
