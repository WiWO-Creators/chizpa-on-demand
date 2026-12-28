"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";

type Mode = "login" | "signup";
type Status = { kind: "idle" } | { kind: "loading" } | { kind: "error"; message: string } | { kind: "sent" } | { kind: "verify" };

interface AuthFormProps {
  mode: Mode;
  googleEnabled: boolean;
  next: string;
}

/**
 * Restringe el destino post-login a rutas internas (evita open redirect).
 * @param value Valor de `?next=`.
 */
function safeNext(value: string): string {
  return value.startsWith("/") && !value.startsWith("//") ? value : "/";
}

/** Formulario de acceso y registro: email y contraseña, enlace mágico y Google. */
export function AuthForm({ mode, googleEnabled, next }: AuthFormProps) {
  const t = useTranslations("auth");
  const router = useRouter();
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const callbackURL = safeNext(next);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    setStatus({ kind: "loading" });
    const result =
      mode === "signup"
        ? await authClient.signUp.email({ email, password, name: String(form.get("name") ?? "") })
        : await authClient.signIn.email({ email, password });
    if (result.error) {
      setStatus({ kind: "error", message: result.error.message ?? t("genericError") });
      return;
    }
    // Con verificación de email obligatoria el registro no abre sesión.
    if (mode === "signup" && !result.data?.token) {
      setStatus({ kind: "verify" });
      return;
    }
    router.replace(callbackURL);
    router.refresh();
  }

  async function onMagicLink(event: React.MouseEvent<HTMLButtonElement>) {
    const email = (event.currentTarget.form?.elements.namedItem("email") as HTMLInputElement | null)?.value ?? "";
    if (!email) {
      setStatus({ kind: "error", message: t("emailRequired") });
      return;
    }
    setStatus({ kind: "loading" });
    const result = await authClient.signIn.magicLink({ email, callbackURL });
    setStatus(result.error ? { kind: "error", message: result.error.message ?? t("genericError") } : { kind: "sent" });
  }

  async function onGoogle() {
    setStatus({ kind: "loading" });
    await authClient.signIn.social({ provider: "google", callbackURL });
  }

  const loading = status.kind === "loading";

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-display text-4xl font-bold text-purple">{t(`${mode}.title`)}</h1>
        <p className="mt-2 text-muted-foreground">{t(`${mode}.subtitle`)}</p>
      </div>

      {googleEnabled ? (
        <>
          <Button variant="outline" size="lg" onClick={onGoogle} disabled={loading}>
            {t("google")}
          </Button>
          <p className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
            {t("or")}
          </p>
        </>
      ) : null}

      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {mode === "signup" ? (
          <Field id="name" label={t("name")}>
            <Input id="name" name="name" autoComplete="name" required maxLength={80} />
          </Field>
        ) : null}
        <Field id="email" label={t("email")}>
          <Input id="email" name="email" type="email" autoComplete="email" required />
        </Field>
        <Field id="password" label={t("password")} hint={mode === "signup" ? t("passwordHint") : undefined}>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            minLength={8}
            required
          />
        </Field>

        <div aria-live="polite" className="min-h-5 text-sm">
          {status.kind === "error" ? <p className="text-destructive">{status.message}</p> : null}
          {status.kind === "sent" ? <p className="text-purple">{t("magicLinkSent")}</p> : null}
          {status.kind === "verify" ? <p className="text-purple">{t("verifySent")}</p> : null}
        </div>

        <Button type="submit" size="lg" disabled={loading}>
          {loading ? t("loading") : t(`${mode}.submit`)}
        </Button>
        {mode === "login" ? (
          <Button variant="ghost" onClick={onMagicLink} disabled={loading}>
            {t("magicLink")}
          </Button>
        ) : null}
      </form>

      <p className="text-center text-sm text-muted-foreground">
        {t(`${mode}.switchPrompt`)}{" "}
        <Link
          href={`${mode === "login" ? "/signup" : "/login"}${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`}
          className="font-semibold text-purple underline-offset-4 hover:underline"
        >
          {t(`${mode}.switchLink`)}
        </Link>
      </p>
    </div>
  );
}
