"use client";
import { X } from "lucide-react";
import { Dialog as RadixDialog } from "radix-ui";
import { cn } from "@/lib/cn";

export const Dialog = RadixDialog.Root;
export const DialogTrigger = RadixDialog.Trigger;
export const DialogClose = RadixDialog.Close;

interface DialogContentProps extends RadixDialog.DialogContentProps {
  title: string;
  /** Oculta el título visualmente pero lo mantiene para lectores de pantalla. */
  hideTitle?: boolean;
  closeLabel: string;
}

/** Modal centrado con fondo desenfocado. */
export function DialogContent({ className, children, title, hideTitle, closeLabel, ...props }: DialogContentProps) {
  return (
    <RadixDialog.Portal>
      <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/10 backdrop-blur-sm" />
      <RadixDialog.Content
        aria-describedby={undefined}
        className={cn(
          "fixed top-1/2 left-1/2 z-50 max-h-[90dvh] w-[min(92vw,42rem)] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-card border border-border bg-card p-6 shadow-2xl shadow-ink/10 outline-none",
          className,
        )}
        {...props}
      >
        <RadixDialog.Title className={cn("font-display text-2xl font-bold", hideTitle && "sr-only")}>{title}</RadixDialog.Title>
        {children}
        <RadixDialog.Close
          aria-label={closeLabel}
          className="absolute top-4 right-4 rounded-full p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X size={18} aria-hidden />
        </RadixDialog.Close>
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}
