"use client";
import { brandFontsSchema, MAX_BRAND_COLORS } from "@chizpa/shared";
import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Field, Input } from "@/components/ui/input";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { SUGGESTED_FONTS } from "@/lib/fonts";
import { LogoField } from "./logo-field";
import { SectionAction, type SectionActionProps } from "./section-action";
import { type BrandDnaView, useBrandDnaMutations } from "./use-brand-dna";

/** Color con el que arranca un swatch nuevo: `purple` de packages/ui/tokens.css (el selector nativo exige hex). */
const NEW_COLOR = "#5a16c8";

/**
 * Paleta editable: cada swatch abre el selector nativo y se puede quitar.
 * @param props Colores y receptor de cambios.
 */
function ColorPalette({
  colors,
  onChange,
}: {
  colors: string[];
  onChange: (colors: string[]) => void;
}) {
  const t = useTranslations("brandDna.visual");
  const update = (index: number, hex: string) =>
    onChange(
      colors.map((color, i) => (i === index ? hex.toUpperCase() : color)),
    );

  return (
    <ul className="flex flex-wrap items-center gap-3" aria-label={t("colors")}>
      {colors.map((color, index) => (
        <li key={index} className="group relative">
          <label
            className="block size-11 cursor-pointer rounded-full border-4 border-card shadow-[0_0_0_1px_var(--color-border)]"
            style={{ background: color }}
          >
            <span className="sr-only">{t("editColor", { color })}</span>
            <input
              type="color"
              value={color}
              onChange={(event) => update(index, event.target.value)}
              className="sr-only"
            />
          </label>
          <button
            type="button"
            onClick={() => onChange(colors.filter((_, i) => i !== index))}
            aria-label={t("removeColor", { color })}
            className="absolute -top-1 -right-1 hidden size-5 cursor-pointer items-center justify-center rounded-full bg-ink text-white group-focus-within:flex group-hover:flex"
          >
            <X size={12} aria-hidden />
          </button>
        </li>
      ))}
      {colors.length < MAX_BRAND_COLORS ? (
        <li>
          <button
            type="button"
            onClick={() => onChange([...colors, NEW_COLOR])}
            aria-label={t("addColor")}
            className="flex size-11 cursor-pointer items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors hover:bg-border hover:text-foreground"
          >
            <Plus size={18} aria-hidden />
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/**
 * Identidad visual: colores, logo y fuente.
 * @param props Vista del Brand DNA y acción de guardar/confirmar.
 */
export function VisualSection({
  view,
  action,
}: {
  view: BrandDnaView;
  action: SectionActionProps;
}) {
  const t = useTranslations("brandDna.visual");
  const errorMessage = useErrorMessage();
  const fontListId = useId();
  const { saveColors, saveFonts } = useBrandDnaMutations(view.brand.id);
  const [colors, setColors] = useState(
    view.colors.map((color) => color.hex.toUpperCase()),
  );
  const [font, setFont] = useState(view.fonts.heading ?? view.fonts.body ?? "");
  const [fontError, setFontError] = useState<string>();

  async function submit() {
    const fonts = brandFontsSchema.safeParse({ heading: font.trim() || null });
    if (!fonts.success) {
      setFontError(t("invalidFont"));
      return;
    }
    setFontError(undefined);
    try {
      await saveColors.mutateAsync({ colors: colors.map((hex) => ({ hex })) });
      await saveFonts.mutateAsync(fonts.data);
      await action.onDone();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <>
      <div className="flex flex-col gap-2">
        <p className="text-sm font-semibold">{t("colors")}</p>
        <ColorPalette colors={colors} onChange={setColors} />
      </div>
      <LogoField brandId={view.brand.id} logoUrl={view.brand.logoUrl} />
      <Field
        id="dna-font"
        label={t("font")}
        error={fontError}
        hint={t("fontHint")}
      >
        <Input
          id="dna-font"
          list={fontListId}
          value={font}
          onChange={(event) => setFont(event.target.value)}
          maxLength={80}
          placeholder={t("fontPlaceholder")}
        />
        <datalist id={fontListId}>
          {SUGGESTED_FONTS.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </Field>
      <SectionAction
        {...action}
        pending={saveColors.isPending || saveFonts.isPending}
        onClick={submit}
      />
    </>
  );
}
