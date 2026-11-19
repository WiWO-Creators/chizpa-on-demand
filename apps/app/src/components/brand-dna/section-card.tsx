"use client";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { cn } from "@/lib/cn";

interface SectionCardProps {
  title: string;
  /** Estado que se muestra como etiqueta; sin valor no se muestra. */
  status?: "completed" | "incomplete";
  /** Si se pasa `onToggle`, la tarjeta es plegable. */
  open?: boolean;
  onToggle?: () => void;
  children: React.ReactNode;
}

/**
 * Tarjeta de una sección del Brand DNA, plegable en la revisión del onboarding.
 * @param props Título, estado, apertura y contenido.
 */
export function SectionCard({
  title,
  status,
  open = true,
  onToggle,
  children,
}: SectionCardProps) {
  const t = useTranslations("brandDna");
  const bodyId = useId();
  const collapsible = Boolean(onToggle);

  return (
    <section className="rounded-card border border-border bg-card">
      <header
        className={cn(
          "flex items-center gap-3 px-5 py-4",
          open && "border-b border-border",
        )}
      >
        <h2 className="flex-1 font-semibold">{title}</h2>
        {status ? (
          <span
            className={cn(
              "rounded-pill px-2.5 py-0.5 text-xs font-semibold",
              status === "completed"
                ? "bg-success/10 text-success"
                : "bg-destructive/10 text-destructive",
            )}
          >
            {t(`status.${status}`)}
          </span>
        ) : null}
        {collapsible ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            aria-controls={bodyId}
            aria-label={
              open
                ? t("collapse", { section: title })
                : t("expand", { section: title })
            }
            className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-muted transition-colors hover:bg-border"
          >
            <ChevronDown
              size={16}
              aria-hidden
              className={cn("transition-transform", open && "rotate-180")}
            />
          </button>
        ) : null}
      </header>
      {open ? (
        <div id={bodyId} className="flex flex-col gap-5 p-5">
          {children}
        </div>
      ) : null}
    </section>
  );
}
