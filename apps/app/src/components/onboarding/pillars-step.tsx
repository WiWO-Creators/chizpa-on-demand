"use client";
import { type Pillar, pillars } from "@chizpa/shared";
import {
  ArrowRight,
  Check,
  Loader2,
  Mail,
  Megaphone,
  Search,
  Share2,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import {
  useBrandDna,
  type BrandDnaView,
} from "@/components/brand-dna/use-brand-dna";
import { Button } from "@/components/ui/button";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { rememberFirstChat } from "@/lib/first-chat";
import { stepAfterPillars } from "@/lib/onboarding";
import { StepShell } from "./step-shell";
import { useOnboardingNav } from "./use-onboarding";

/** Ilustración de cada canal: icono y fondo. */
const PILLAR_ART: Record<Pillar, { icon: LucideIcon; background: string }> = {
  ads: {
    icon: Megaphone,
    background: "linear-gradient(135deg,#e8f0ff,#ffe9f3)",
  },
  socials: {
    icon: Share2,
    background: "linear-gradient(135deg,#ffe9f3,#fff1e6)",
  },
  emails: { icon: Mail, background: "linear-gradient(135deg,#fff6dc,#eaf7ff)" },
  seo: { icon: Search, background: "linear-gradient(135deg,#eef9ef,#eef0ff)" },
};

/**
 * Tarjeta seleccionable de un canal.
 * @param props Canal, selección y receptor.
 */
function PillarCard({
  pillar,
  selected,
  onToggle,
}: {
  pillar: Pillar;
  selected: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations("onboarding.pillars");
  const { icon: Icon, background } = PILLAR_ART[pillar];
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      onClick={onToggle}
      className={cn(
        "group relative flex cursor-pointer flex-col overflow-hidden rounded-card border bg-white text-left transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-ink/5 motion-reduce:transition-none motion-reduce:hover:translate-y-0",
        selected
          ? "border-success shadow-md shadow-success/10"
          : "border-transparent",
      )}
    >
      <span
        className="flex h-28 items-center justify-center"
        style={{ background }}
        aria-hidden
      >
        <Icon
          size={40}
          strokeWidth={1.5}
          className={cn(
            "transition-colors",
            selected ? "text-success" : "text-ink/70",
          )}
        />
      </span>
      {selected ? (
        <span
          className="absolute top-2 right-2 flex size-6 items-center justify-center rounded-full bg-success text-white"
          aria-hidden
        >
          <Check size={14} strokeWidth={3} />
        </span>
      ) : null}
      <span
        className={cn(
          "flex flex-col gap-1 p-3",
          selected && "bg-success/5 text-success",
        )}
      >
        <span className="font-display text-xl font-semibold">
          {t(`${pillar}.title`)}
        </span>
        <span
          className={cn(
            "text-sm leading-snug",
            selected ? "text-success" : "text-muted-foreground",
          )}
        >
          {t(`${pillar}.description`)}
        </span>
      </span>
    </button>
  );
}

/**
 * Elección de canales donde la marca quiere crecer.
 * @param props Vista del Brand DNA (pilares guardados y estado del research).
 */
export function PillarsStep({ view: initial }: { view: BrandDnaView }) {
  const t = useTranslations("onboarding.pillars");
  const errorMessage = useErrorMessage();
  const { advance } = useOnboardingNav();
  const brandId = initial.brand.id;
  const { data: view = initial } = useBrandDna(brandId, initial);
  const [selected, setSelected] = useState<Pillar[]>(view.pillars as Pillar[]);
  const [pending, setPending] = useState(false);
  const toggle = (pillar: Pillar) =>
    setSelected((current) =>
      current.includes(pillar)
        ? current.filter((item) => item !== pillar)
        : [...current, pillar],
    );

  async function save(choice: Pillar[]) {
    setPending(true);
    try {
      await apiFetch(`/api/brands/${brandId}/pillars`, {
        method: "PUT",
        json: { pillars: choice },
      });
      rememberFirstChat(brandId, choice);
      await advance(brandId, stepAfterPillars(view.brand.researchStatus));
    } catch (error) {
      toast.error(errorMessage(error));
      setPending(false);
    }
  }

  return (
    <StepShell title={t("title")} description={t("description")} width="lg">
      <div
        role="group"
        aria-label={t("title")}
        className="grid grid-cols-2 gap-3 md:grid-cols-4"
      >
        {pillars.map((pillar) => (
          <PillarCard
            key={pillar}
            pillar={pillar}
            selected={selected.includes(pillar)}
            onToggle={() => toggle(pillar)}
          />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
        <Button
          variant="ghost"
          className="bg-white"
          onClick={() => save([])}
          disabled={pending}
        >
          {t("notSure")}
        </Button>
        <Button
          variant="gradient"
          onClick={() => save(selected)}
          disabled={selected.length === 0 || pending}
          aria-busy={pending}
        >
          {t("continue")}
          {pending ? (
            <Loader2 size={16} aria-hidden className="animate-spin" />
          ) : (
            <ArrowRight size={16} aria-hidden />
          )}
        </Button>
      </div>
    </StepShell>
  );
}
