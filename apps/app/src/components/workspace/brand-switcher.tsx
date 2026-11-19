"use client";
import { Check, ChevronDown, LayoutGrid, Plus } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { BrandAvatar } from "@/components/brand-avatar";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { useWorkspace } from "./context";

/** Selector de marca: cambia de workspace conservando la vista actual. */
export function BrandSwitcher() {
  const t = useTranslations("shell");
  const tBrands = useTranslations("brands");
  const { brand, brands } = useWorkspace();
  const params = useParams<{ view?: string }>();
  const view = params.view ?? "socials";

  return (
    <Menu>
      <MenuTrigger
        aria-label={t("switchBrand")}
        className="inline-flex min-w-0 cursor-pointer items-center gap-2 rounded-pill py-1 pr-2 pl-1 hover:bg-muted"
      >
        <BrandAvatar name={brand.name} color={brand.iconColor} className="size-7 text-sm" />
        <span className="truncate font-display text-base font-semibold">{brand.name}</span>
        <ChevronDown size={16} aria-hidden className="shrink-0 text-muted-foreground" />
      </MenuTrigger>
      <MenuContent className="w-72">
        <MenuLabel>{t("switchBrand")}</MenuLabel>
        <div className="max-h-80 overflow-auto">
          {brands.map((option) => (
            <MenuItem key={option.id} asChild>
              <Link href={`/workspace/${option.id}/${view}`}>
                <BrandAvatar name={option.name} color={option.iconColor} className="size-7 text-sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{option.name}</span>
                  {option.websiteUrl ? (
                    <span className="block truncate text-xs text-muted-foreground">{option.websiteUrl.replace(/^https?:\/\//, "")}</span>
                  ) : null}
                </span>
                {option.id === brand.id ? <Check size={16} aria-hidden className="text-primary" /> : null}
              </Link>
            </MenuItem>
          ))}
        </div>
        <MenuSeparator />
        <MenuItem asChild>
          <Link href="/onboarding/new/website-url">
            <Plus size={16} aria-hidden />
            {tBrands("newBrand")}
          </Link>
        </MenuItem>
        <MenuItem asChild>
          <Link href="/brands">
            <LayoutGrid size={16} aria-hidden />
            {t("allBrands")}
          </Link>
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
