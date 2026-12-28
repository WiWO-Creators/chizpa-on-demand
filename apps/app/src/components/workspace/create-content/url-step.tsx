"use client";
import { Link2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { isHttpUrl, MAX_URL_CHARS } from "@/lib/create-content";

/**
 * Enlace de origen (producto, artículo o landing) que el agente lee.
 * @param props URL actual y receptor.
 */
export function UrlStep({
  url,
  onUrl,
}: {
  url: string;
  onUrl: (url: string) => void;
}) {
  const t = useTranslations("createContent.url");
  const invalid = url.trim().length > 0 && !isHttpUrl(url);
  return (
    <label className="flex flex-col gap-2">
      <span className="text-sm font-medium">{t("label")}</span>
      <span className="flex items-center gap-2 rounded-card border border-border bg-card px-3 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20">
        <Link2 size={16} className="text-muted-foreground" aria-hidden />
        <input
          type="url"
          inputMode="url"
          value={url}
          onChange={(event) => onUrl(event.target.value)}
          maxLength={MAX_URL_CHARS}
          placeholder={t("placeholder")}
          aria-invalid={invalid}
          className="h-11 w-full bg-transparent text-sm outline-none"
        />
      </span>
      <span
        className={
          invalid ? "text-sm text-destructive" : "text-sm text-muted-foreground"
        }
      >
        {invalid ? t("invalid") : t("hint")}
      </span>
    </label>
  );
}
