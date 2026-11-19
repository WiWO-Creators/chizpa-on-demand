"use client";
import { Coins, Gift, LifeBuoy, LogOut, Menu as MenuIcon, MessageCircleQuestion, Settings, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { authClient } from "@/lib/auth-client";
import { useWorkspace } from "./context";
import { useSettingsHref } from "./settings/use-settings";

const HELP_URL = process.env.NEXT_PUBLIC_HELP_URL ?? "https://chizpa.com/ayuda";
const SUPPORT_EMAIL = process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? "soporte@chizpa.com";

/** Menú hamburguesa con créditos, configuración, ayuda y cierre de sesión. */
export function AccountMenu() {
  const t = useTranslations("account");
  const tShell = useTranslations("shell");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const router = useRouter();
  const settingsHref = useSettingsHref();
  const { credits, team, user } = useWorkspace();

  async function signOut() {
    await authClient.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <Menu>
      <MenuTrigger
        aria-label={t("menu")}
        className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <MenuIcon size={18} aria-hidden />
      </MenuTrigger>
      <MenuContent className="w-64">
        <div className="px-3 pt-2 pb-3">
          <p className="truncate text-sm font-semibold">{user.name}</p>
          <p className="truncate text-xs text-muted-foreground">{user.email}</p>
          <p className="mt-3 inline-flex items-center gap-1.5 rounded-pill bg-lavender px-3 py-1 text-xs font-semibold text-purple-deep">
            <Coins size={14} aria-hidden />
            {tShell("credits", { count: format.number(credits.available, { maximumFractionDigits: 2 }) })}
          </p>
        </div>
        <MenuSeparator />
        <MenuItem asChild>
          <Link href={`/billing/credits?team=${team.id}`}>
            <Coins size={16} aria-hidden />
            {t("buyCredits")}
          </Link>
        </MenuItem>
        <MenuItem asChild>
          <Link href={settingsHref("account")} scroll={false}>
            <Settings size={16} aria-hidden />
            {t("settings")}
          </Link>
        </MenuItem>
        <MenuItem asChild>
          <Link href={settingsHref("referrals")} scroll={false}>
            <Gift size={16} aria-hidden />
            {t("earnCredits")}
          </Link>
        </MenuItem>
        {user.isStaff ? (
          <MenuItem asChild>
            <Link href="/staff">
              <ShieldCheck size={16} aria-hidden />
              {t("staff")}
            </Link>
          </MenuItem>
        ) : null}
        <MenuSeparator />
        <MenuItem asChild>
          <a href={HELP_URL} target="_blank" rel="noreferrer">
            <LifeBuoy size={16} aria-hidden />
            {t("help")}
          </a>
        </MenuItem>
        <MenuItem asChild>
          <a href={`mailto:${SUPPORT_EMAIL}`}>
            <MessageCircleQuestion size={16} aria-hidden />
            {t("support")}
          </a>
        </MenuItem>
        <MenuSeparator />
        <MenuItem onSelect={signOut}>
          <LogOut size={16} aria-hidden />
          {tCommon("signOut")}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
