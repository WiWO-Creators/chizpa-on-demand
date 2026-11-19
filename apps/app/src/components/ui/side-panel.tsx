"use client";
import { ArrowLeft } from "lucide-react";
import { Dialog as RadixDialog } from "radix-ui";

interface SidePanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  backLabel: string;
  children: React.ReactNode;
}

/**
 * Panel lateral derecho (alta y edición en las vistas del workspace).
 * @param props Apertura, textos y contenido.
 */
export function SidePanel({
  open,
  onOpenChange,
  title,
  description,
  backLabel,
  children,
}: SidePanelProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/5" />
        <RadixDialog.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 right-0 z-50 flex w-[min(100vw,28rem)] flex-col gap-4 overflow-y-auto border-l border-border bg-card p-5 shadow-2xl shadow-ink/10 outline-none animate-panel-in motion-reduce:animate-none"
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
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
