"use client";
import {
  MEMORY_MAX_CHARS,
  MEMORY_SCOPES,
  type MemoryInput,
  type MemoryScope,
  type MemoryView,
} from "@chizpa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { SELECT_CLASS } from "./section-action";

const memoriesKey = (brandId: string) => ["brand-memories", brandId] as const;

/**
 * Memorias de la marca con alta, corrección y baja.
 * @param brandId Marca.
 */
function useMemories(brandId: string) {
  const queryClient = useQueryClient();
  const errorMessage = useErrorMessage();
  const base = `/api/brands/${brandId}/memories`;
  const onSuccess = () =>
    queryClient.invalidateQueries({ queryKey: memoriesKey(brandId) });
  const onError = (error: unknown) => void toast.error(errorMessage(error));
  return {
    list: useQuery({
      queryKey: memoriesKey(brandId),
      queryFn: () =>
        apiFetch<{ memories: MemoryView[] }>(base).then(
          (body) => body.memories,
        ),
    }),
    save: useMutation({
      mutationFn: ({ id, input }: { id?: string; input: MemoryInput }) =>
        id
          ? apiFetch(`${base}/${id}`, { method: "PATCH", json: input })
          : apiFetch(base, { method: "POST", json: input }),
      onSuccess,
      onError,
    }),
    remove: useMutation({
      mutationFn: (id: string) =>
        apiFetch(`${base}/${id}`, { method: "DELETE" }),
      onSuccess,
      onError,
    }),
  };
}

type Memories = ReturnType<typeof useMemories>;

/**
 * Sección «Memoria» del Brand DNA: preferencias duraderas que el agente usa
 * como referencia y que también guarda desde el chat.
 * @param props Marca.
 */
export function MemorySection({ brandId }: { brandId: string }) {
  const t = useTranslations("brandDna.memory");
  const memories = useMemories(brandId);
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <>
      <p className="text-sm text-muted-foreground">{t("hint")}</p>
      <MemoryForm
        idPrefix="memory-new"
        pending={memories.save.isPending && editing === null}
        submitLabel={t("add")}
        onSubmit={(input, reset) =>
          memories.save.mutate({ input }, { onSuccess: reset })
        }
      />
      <MemoryList memories={memories} editing={editing} onEdit={setEditing} />
    </>
  );
}

/**
 * Lista de memorias con su estado de carga, error o vacío.
 * @param props Datos y acciones, y la memoria en edición.
 */
function MemoryList({
  memories,
  editing,
  onEdit,
}: {
  memories: Memories;
  editing: string | null;
  onEdit: (id: string | null) => void;
}) {
  const t = useTranslations("brandDna.memory");
  const { list, save, remove } = memories;
  if (list.isPending)
    return (
      <Loader2
        className="mx-auto animate-spin text-muted-foreground"
        aria-label={t("loading")}
      />
    );
  if (list.isError)
    return <p className="text-sm text-destructive">{t("error")}</p>;
  if (list.data.length === 0)
    return <p className="text-sm text-muted-foreground">{t("empty")}</p>;

  return (
    <ul className="flex flex-col divide-y divide-border" aria-label={t("list")}>
      {list.data.map((memory) =>
        editing === memory.id ? (
          <li key={memory.id} className="py-3">
            <MemoryForm
              idPrefix={`memory-${memory.id}`}
              initial={memory}
              pending={save.isPending}
              submitLabel={t("save")}
              onCancel={() => onEdit(null)}
              onSubmit={(input) =>
                save.mutate(
                  { id: memory.id, input },
                  { onSuccess: () => onEdit(null) },
                )
              }
            />
          </li>
        ) : (
          <MemoryRow
            key={memory.id}
            memory={memory}
            removing={remove.isPending && remove.variables === memory.id}
            onEdit={() => onEdit(memory.id)}
            onRemove={() => remove.mutate(memory.id)}
          />
        ),
      )}
    </ul>
  );
}

/** Una memoria con su ámbito y acciones. */
function MemoryRow({
  memory,
  removing,
  onEdit,
  onRemove,
}: {
  memory: MemoryView;
  removing: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = useTranslations("brandDna.memory");
  return (
    <li className="flex items-start gap-3 py-3">
      <span className="mt-0.5 shrink-0 rounded-pill bg-lavender px-2.5 py-0.5 text-xs font-semibold text-purple-deep">
        {t(`scopes.${memory.scope}`)}
      </span>
      <p className="flex-1 text-sm whitespace-pre-wrap">{memory.memory}</p>
      <Button
        size="icon"
        variant="ghost"
        aria-label={t("edit")}
        title={t("edit")}
        onClick={onEdit}
      >
        <Pencil size={14} aria-hidden />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        aria-label={t("delete")}
        title={t("delete")}
        disabled={removing}
        onClick={onRemove}
      >
        {removing ? (
          <Loader2 size={14} className="animate-spin" aria-hidden />
        ) : (
          <Trash2 size={14} aria-hidden />
        )}
      </Button>
    </li>
  );
}

interface MemoryFormProps {
  idPrefix: string;
  initial?: MemoryView;
  pending: boolean;
  submitLabel: string;
  onSubmit: (input: MemoryInput, reset: () => void) => void;
  onCancel?: () => void;
}

/**
 * Formulario de una memoria: ámbito y texto.
 * @param props Valores iniciales, estado y acciones.
 */
function MemoryForm({
  idPrefix,
  initial,
  pending,
  submitLabel,
  onSubmit,
  onCancel,
}: MemoryFormProps) {
  const t = useTranslations("brandDna.memory");
  const tCommon = useTranslations("common");
  const [scope, setScope] = useState<MemoryScope>(initial?.scope ?? "general");
  const [text, setText] = useState(initial?.memory ?? "");
  const reset = () => {
    setText("");
    setScope("general");
  };
  const valid = text.trim().length > 0;

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onSubmit({ memory: text.trim(), scope }, reset);
      }}
    >
      <label htmlFor={`${idPrefix}-text`} className="sr-only">
        {t("label")}
      </label>
      <Textarea
        id={`${idPrefix}-text`}
        value={text}
        maxLength={MEMORY_MAX_CHARS}
        placeholder={t("placeholder")}
        onChange={(event) => setText(event.target.value)}
        className="min-h-20"
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <label htmlFor={`${idPrefix}-scope`} className="sr-only">
          {t("scope")}
        </label>
        <select
          id={`${idPrefix}-scope`}
          value={scope}
          onChange={(event) => setScope(event.target.value as MemoryScope)}
          className={cn(SELECT_CLASS, "h-9 w-auto text-sm")}
        >
          {MEMORY_SCOPES.map((value) => (
            <option key={value} value={value}>
              {t(`scopes.${value}`)}
            </option>
          ))}
        </select>
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {tCommon("cancel")}
          </Button>
        )}
        <Button
          type="submit"
          size="sm"
          variant="dark"
          disabled={!valid || pending}
        >
          {pending ? (
            <Loader2 size={14} className="animate-spin" aria-hidden />
          ) : (
            !initial && <Plus size={14} aria-hidden />
          )}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
