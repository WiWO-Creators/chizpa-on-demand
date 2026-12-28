"use client";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { redirectToStripe } from "@/lib/stripe-redirect";

interface ReactivateButtonProps {
  teamId: string;
  /** Acción de cobro: `checkout` contrata de nuevo; `portal` abre el Customer Portal. */
  action: "checkout" | "portal";
  /** Plan y cadencia a contratar (solo `checkout`). */
  checkout?: { plan: string; cadence: string };
  label: string;
}

/** Lleva al dueño a Stripe para reactivar, reanudar o corregir el pago del plan. */
export function ReactivateButton({ teamId, action, checkout, label }: ReactivateButtonProps) {
  const errorMessage = useErrorMessage();
  const [busy, setBusy] = useState(false);

  async function go() {
    setBusy(true);
    try {
      await redirectToStripe(`/api/teams/${teamId}/billing/${action}`, action === "checkout" ? checkout : {});
    } catch (error) {
      toast.error(errorMessage(error));
      setBusy(false);
    }
  }

  return (
    <Button size="lg" className="shadow-solid" disabled={busy} onClick={go}>
      {label}
    </Button>
  );
}
