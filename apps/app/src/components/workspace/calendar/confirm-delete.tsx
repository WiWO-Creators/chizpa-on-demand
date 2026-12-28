"use client";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * Botón de borrar con confirmación en línea.
 * @param props Textos, estado de envío y confirmación.
 */
export function ConfirmDelete({
  labels,
  pending,
  onConfirm,
}: {
  labels: { delete: string; confirm: string; yes: string; cancel: string };
  pending: boolean;
  onConfirm: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <Button
        variant="ghost"
        size="icon"
        aria-label={labels.delete}
        className="text-destructive"
        onClick={() => setConfirming(true)}
      >
        <Trash2 size={16} aria-hidden />
      </Button>
    );
  }
  return (
    <span className="flex items-center gap-2 text-sm">
      {labels.confirm}
      <Button
        variant="destructive"
        size="sm"
        disabled={pending}
        onClick={onConfirm}
      >
        {labels.yes}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
        {labels.cancel}
      </Button>
    </span>
  );
}
