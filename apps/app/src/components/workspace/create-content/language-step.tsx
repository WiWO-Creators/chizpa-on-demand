"use client";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import {
  TRANSLATE_LANGUAGES,
  type TranslateLanguage,
} from "@/lib/create-content";

/**
 * Idioma al que se traduce el contenido, o el hablado en el video.
 * @param props Idioma elegido, receptor y si se pide el idioma hablado.
 */
export function LanguageStep({
  language,
  onLanguage,
  spoken = false,
}: {
  language: TranslateLanguage | null;
  onLanguage: (language: TranslateLanguage) => void;
  spoken?: boolean;
}) {
  const t = useTranslations("createContent.languages");
  return (
    <fieldset>
      <legend className="mb-3 text-sm font-medium">
        {t(spoken ? "spokenLabel" : "label")}
      </legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {TRANSLATE_LANGUAGES.map((code) => (
          <button
            key={code}
            type="button"
            aria-pressed={language === code}
            onClick={() => onLanguage(code)}
            className={cn(
              "flex cursor-pointer items-center justify-between gap-2 rounded-card border border-border px-4 py-3 text-sm transition-colors hover:bg-muted",
              language === code &&
                "border-primary bg-lavender text-purple-deep hover:bg-lavender",
            )}
          >
            <span className="font-medium">{t(code)}</span>
            <span className="text-xs uppercase text-muted-foreground">
              {code}
            </span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}
