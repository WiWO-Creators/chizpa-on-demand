"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { locales } from "@/i18n/config";
import { apiFetch } from "@/lib/api-client";
import { useWorkspace } from "../context";
import { useErrorMessage } from "./use-error-message";

const SELECT_CLASS = "h-10 w-full rounded-xl border border-border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-lime";

/** Perfil del usuario: nombre, idioma y zona horaria. */
export function AccountSection() {
  const t = useTranslations("settings");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const { user } = useWorkspace();
  const [name, setName] = useState(user.name);
  const [locale, setLocale] = useState(user.locale);
  const [timezone, setTimezone] = useState(user.timezone);
  const [saving, setSaving] = useState(false);
  const timezones = useMemo(() => Intl.supportedValuesOf("timeZone"), []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      await apiFetch("/api/me", { method: "PATCH", json: { name, locale, timezone } });
      toast.success(tCommon("saved"));
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="grid max-w-md gap-5">
      <Field id="settings-name" label={t("account.name")}>
        <Input id="settings-name" value={name} maxLength={80} required onChange={(event) => setName(event.target.value)} />
      </Field>
      <Field id="settings-email" label={t("account.email")}>
        <Input id="settings-email" value={user.email} readOnly disabled />
      </Field>
      <Field id="settings-locale" label={t("account.language")}>
        <select id="settings-locale" value={locale} onChange={(event) => setLocale(event.target.value)} className={SELECT_CLASS}>
          {locales.map((value) => (
            <option key={value} value={value}>
              {t(`languages.${value}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field id="settings-timezone" label={t("account.timezone")}>
        <select id="settings-timezone" value={timezone} onChange={(event) => setTimezone(event.target.value)} className={SELECT_CLASS}>
          {timezones.map((value) => (
            <option key={value} value={value}>
              {value.replaceAll("_", " ")}
            </option>
          ))}
        </select>
      </Field>
      <Button type="submit" disabled={saving || !name.trim()} className="justify-self-start">
        {saving ? tCommon("saving") : tCommon("save")}
      </Button>
    </form>
  );
}
