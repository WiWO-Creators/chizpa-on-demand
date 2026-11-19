"use client";
import { Building2, Coins, Gift, Tag, User, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/cn";
import { AccountSection } from "./account-section";
import { BrandsSection } from "./brands-section";
import { CreditsSection } from "./credits-section";
import { TeamSection } from "./team-section";
import { SETTINGS_SECTIONS, type SettingsSection, useSettingsHref, useSettingsSection } from "./use-settings";
import { WorkspaceSection } from "./workspace-section";

const ICONS: Record<SettingsSection, typeof User> = {
  account: User,
  workspace: Building2,
  brands: Tag,
  team: Users,
  credits: Coins,
  referrals: Gift,
};

/** Modal de configuración controlado por `?settings=<sección>`. */
export function SettingsDialog() {
  const t = useTranslations("settings");
  const tCommon = useTranslations("common");
  const tShell = useTranslations("shell");
  const router = useRouter();
  const section = useSettingsSection();
  const href = useSettingsHref();

  return (
    <Dialog open={section !== null} onOpenChange={(open) => (open ? undefined : router.replace(href(null), { scroll: false }))}>
      <DialogContent title={t("title")} closeLabel={tCommon("close")} className="w-[min(94vw,56rem)] p-0 [&>h2]:border-b [&>h2]:border-border [&>h2]:px-6 [&>h2]:py-5">
        <div className="grid min-h-[32rem] md:grid-cols-[13rem_1fr]">
          <nav aria-label={t("title")} className="flex gap-1 overflow-x-auto border-border p-3 max-md:border-b md:flex-col md:border-r">
            {SETTINGS_SECTIONS.map((key) => {
              const Icon = ICONS[key];
              return (
                <Link
                  key={key}
                  href={href(key)}
                  replace
                  scroll={false}
                  aria-current={section === key ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm whitespace-nowrap",
                    section === key ? "bg-lavender font-semibold text-purple-deep" : "text-muted-foreground hover:bg-muted",
                  )}
                >
                  <Icon size={16} aria-hidden />
                  {t(`sections.${key}`)}
                </Link>
              );
            })}
          </nav>
          <div className="min-w-0 p-6">
            <h3 className="mb-6 font-display text-xl font-bold">{section ? t(`sections.${section}`) : null}</h3>
            {section === "account" ? <AccountSection /> : null}
            {section === "workspace" ? <WorkspaceSection /> : null}
            {section === "brands" ? <BrandsSection /> : null}
            {section === "team" ? <TeamSection /> : null}
            {section === "credits" ? <CreditsSection /> : null}
            {section === "referrals" ? (
              <p className="text-muted-foreground">{tShell("workspaceSoon")}</p>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
