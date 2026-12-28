"use client";
import { ArrowLeft } from "lucide-react";
import { Dialog as RadixDialog } from "radix-ui";
import { cn } from "@/lib/cn";

interface SidePanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  backLabel: string;
  /** Vista previa amplia a la izquierda del panel (debajo en pantallas chicas). */
  aside?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Panel lateral derecho (alta y edición en las vistas del workspace).
 * @param props Apertura, textos, vista previa opcional y contenido.
 */
export function SidePanel({
  open,
  onOpenChange,
  title,
  description,
  backLabel,
  aside,
  children,
}: SidePanelProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/5" />
        <RadixDialog.Content
          aria-describedby={undefined}
          className={cn(
            "fixed inset-y-0 right-0 z-50 flex flex-col overflow-y-auto border-l border-border bg-card shadow-2xl shadow-ink/10 outline-none animate-panel-in motion-reduce:animate-none",
            aside
              ? "w-[min(100vw,76rem)] lg:flex-row lg:overflow-hidden xl:w-[min(calc(100vw-520px),76rem)]"
              : "w-[min(100vw,28rem)]",
          )}
        >
          <div
            className={cn(
              "flex min-h-full shrink-0 flex-col gap-4 p-5",
              aside && "lg:order-2 lg:w-[28rem] lg:overflow-y-auto",
            )}
          >
            <RadixDialog.Close className="flex w-fit cursor-pointer items-center gap-1.5 rounded-pill bg-muted px-3 py-1.5 text-sm font-semibold transition-colors hover:bg-border">
              <ArrowLeft size={14} aria-hidden />
              {backLabel}
            </RadixDialog.Close>
            <div>
              <RadixDialog.Title className="font-display text-2xl font-semibold">
                {title}
              </RadixDialog.Title>
              {description ? (
                <p className="mt-1 text-sm text-muted-foreground">
                  {description}
                </p>
              ) : null}
            </div>
            {children}
          </div>
          {aside ? (
            <div className="bg-muted/60 p-4 lg:order-1 lg:min-w-0 lg:flex-1 lg:overflow-y-auto lg:p-8">
              {aside}
            </div>
          ) : null}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
