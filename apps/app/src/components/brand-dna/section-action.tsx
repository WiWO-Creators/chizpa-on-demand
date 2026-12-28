"use client";
import { ArrowRight, Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Clases del `<select>` nativo, alineadas con `Input`. */
export const SELECT_CLASS =
  "h-11 w-full cursor-pointer rounded-xl border border-border bg-card px-3 text-base outline-none focus-visible:border-primary";

export interface SectionActionProps {
  /** Texto del botón («Guardar» en el workspace, «Confirmar …» en el onboarding). */
  label: string;
  /** Tras guardar con éxito (avanzar de sección, avisar, etc.). */
  onDone: () => void | Promise<void>;
  /** `next` muestra una flecha (onboarding); `save`, un check. */
  kind?: "next" | "save";
  disabled?: boolean;
}

/**
 * Botón que guarda una sección del Brand DNA.
 * @param props Etiqueta, tipo, estado y acción.
 */
export function SectionAction({
  label,
  kind = "save",
  disabled,
  pending,
  onClick,
}: SectionActionProps & { pending: boolean; onClick: () => void }) {
  const Icon = pending ? Loader2 : kind === "next" ? ArrowRight : Check;
  return (
    <div className="flex justify-end">
      <Button
        variant="gradient"
        onClick={onClick}
        disabled={pending || disabled}
        aria-busy={pending}
      >
        {label}
        <Icon
          size={16}
          aria-hidden
          className={pending ? "animate-spin" : undefined}
        />
      </Button>
    </div>
  );
}
