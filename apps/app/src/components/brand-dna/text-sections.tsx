"use client";
import { brandDnaSchema, type BrandDnaInput } from "@chizpa/shared";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Field, Textarea } from "@/components/ui/input";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { SectionAction, type SectionActionProps } from "./section-action";
import { type BrandDnaView, useBrandDnaMutations } from "./use-brand-dna";

type TextField =
  | "toneOfVoice"
  | "idealCustomer"
  | "whatYouSell"
  | "slogan"
  | "mission"
  | "differentiator";
type ListField =
  "uniqueSellingPoints" | "painPoints" | "keywords" | "keywordsToAvoid";
type DnaField = TextField | ListField;

const LIST_FIELDS: readonly DnaField[] = [
  "uniqueSellingPoints",
  "painPoints",
  "keywords",
  "keywordsToAvoid",
];
/** Campos de cada sección de texto, en orden de aparición. */
const SECTION_FIELDS = {
  voice: ["toneOfVoice", "idealCustomer"],
  strategy: [
    "whatYouSell",
    "uniqueSellingPoints",
    "painPoints",
    "keywords",
    "slogan",
    "mission",
    "differentiator",
    "keywordsToAvoid",
  ],
} as const satisfies Record<string, readonly DnaField[]>;

/** Las listas se editan como una línea por elemento. */
const toText = (value: string | string[] | null) =>
  Array.isArray(value) ? value.join("\n") : (value ?? "");
const toList = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/**
 * Sección de campos de texto del Brand DNA (voz o estrategia).
 * @param props Sección, vista y acción de guardar/confirmar.
 */
export function TextSection({
  section,
  view,
  action,
}: {
  section: keyof typeof SECTION_FIELDS;
  view: BrandDnaView;
  action: SectionActionProps;
}) {
  const t = useTranslations(`brandDna.${section}`);
  const errorMessage = useErrorMessage();
  const { saveDna } = useBrandDnaMutations(view.brand.id);
  const fields = SECTION_FIELDS[section];
  const [form, setForm] = useState(
    () =>
      Object.fromEntries(
        fields.map((key) => [key, toText(view.dna[key])]),
      ) as Record<DnaField, string>,
  );
  const [invalid, setInvalid] = useState(false);

  async function submit() {
    const input = Object.fromEntries(
      fields.map((key) => [
        key,
        LIST_FIELDS.includes(key)
          ? toList(form[key])
          : form[key].trim() || null,
      ]),
    ) as BrandDnaInput;
    const parsed = brandDnaSchema.safeParse(input);
    setInvalid(!parsed.success);
    if (!parsed.success) return;
    try {
      await saveDna.mutateAsync(parsed.data);
      await action.onDone();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <>
      {fields.map((key) => (
        <Field
          key={key}
          id={`dna-${key}`}
          label={t(`${key}.label`)}
          hint={t(`${key}.hint`)}
        >
          <Textarea
            id={`dna-${key}`}
            value={form[key]}
            onChange={(event) =>
              setForm((current) => ({ ...current, [key]: event.target.value }))
            }
            rows={LIST_FIELDS.includes(key) ? 4 : 5}
            placeholder={t(`${key}.placeholder`)}
            aria-invalid={invalid}
          />
        </Field>
      ))}
      {invalid ? (
        <p role="alert" className="text-sm text-destructive">
          {t("invalid")}
        </p>
      ) : null}
      <SectionAction {...action} pending={saveDna.isPending} onClick={submit} />
    </>
  );
}
