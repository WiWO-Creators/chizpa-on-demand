"use client";
import { ChevronDown, Sparkles } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import type { WorkspaceView } from "@chizpa/shared";
import { Button } from "@/components/ui/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { cn } from "@/lib/cn";
import { CREATE_CONTENT_EVENT } from "@/lib/create-content";
import { useWorkspace } from "./context";

const PRIMARY_VIEWS = ["socials", "ads", "seo", "library"] as const satisfies readonly WorkspaceView[];
const MORE_VIEWS = [
  "scheduled-tasks",
  "competitors",
  "integrations",
  "products-and-services",
  "brand-dna",
] as const satisfies readonly WorkspaceView[];

/** Navegación del workspace: pills principales, menú «Más» y botón de crear contenido. */
export function WorkspaceNav() {
  const t = useTranslations("shell");
  const { brand } = useWorkspace();
  const params = useParams<{ view?: string }>();
  const current = params.view ?? "socials";
  const moreActive = (MORE_VIEWS as readonly string[]).includes(current);

  const pill = (active: boolean) =>
    cn(
      "inline-flex h-9 cursor-pointer items-center gap-1 rounded-pill px-4 text-sm font-semibold transition-colors",
      active ? "bg-ink text-white" : "text-muted-foreground hover:bg-muted hover:text-foreground",
    );

  return (
    <nav aria-label={t("workspaceNav")} className="flex min-w-0 items-center gap-1">
      {PRIMARY_VIEWS.map((view) => (
        <Link
          key={view}
          href={`/workspace/${brand.id}/${view}`}
          aria-current={current === view ? "page" : undefined}
          className={pill(current === view)}
        >
          {t(`nav.${view}`)}
        </Link>
      ))}
      <Menu>
        <MenuTrigger className={pill(moreActive)}>
          {moreActive ? t(`nav.${current as (typeof MORE_VIEWS)[number]}`) : t("nav.more")}
          <ChevronDown size={14} aria-hidden />
        </MenuTrigger>
        <MenuContent>
          {MORE_VIEWS.map((view) => (
            <MenuItem key={view} asChild>
              <Link href={`/workspace/${brand.id}/${view}`} aria-current={current === view ? "page" : undefined}>
                {t(`nav.${view}`)}
              </Link>
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
      <Button
        variant="gradient"
        size="sm"
        className="ml-2"
        onClick={() => window.dispatchEvent(new CustomEvent(CREATE_CONTENT_EVENT))}
      >
        <Sparkles size={14} aria-hidden />
        {t("createContent")}
      </Button>
    </nav>
  );
}
