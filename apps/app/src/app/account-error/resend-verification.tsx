"use client";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";

type Status = "idle" | "sending" | "sent" | "error";

/** Pide un nuevo enlace de verificación; el email llega prellenado si hay sesión. */
export function ResendVerification({ initialEmail }: { initialEmail: string }) {
  const t = useTranslations("accountError.resend");
  const inputId = useId();
  const [email, setEmail] = useState(initialEmail);
  const [status, setStatus] = useState<Status>("idle");

  async function resend(event: React.FormEvent) {
    event.preventDefault();
    setStatus("sending");
    const { error } = await authClient.sendVerificationEmail({ email, callbackURL: "/" }).catch(() => ({ error: true }));
    setStatus(error ? "error" : "sent");
  }

  return (
    <form onSubmit={resend} className="grid w-full max-w-md gap-2">
      <label htmlFor={inputId} className="text-sm font-semibold text-purple-deep">
        {t("label")}
      </label>
      <div className="flex flex-wrap gap-2">
        <Input id={inputId} type="email" required autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="h-12 min-w-0 flex-1 basis-56" />
        <Button type="submit" size="lg" className="shadow-solid" disabled={status === "sending"}>
          {t("cta")}
        </Button>
      </div>
      <p role="status" className={status === "error" ? "text-sm font-semibold text-[#b3261e]" : "text-sm font-semibold text-purple-deep"}>
        {status === "sent" ? t("sent") : status === "error" ? t("error") : null}
      </p>
    </form>
  );
}
