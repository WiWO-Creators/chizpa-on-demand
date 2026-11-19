"use client";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { IdentitySection } from "@/components/brand-dna/identity-section";
import { MemorySection } from "@/components/brand-dna/memory-section";
import { ScoreCard } from "@/components/brand-dna/score-card";
import { SectionCard } from "@/components/brand-dna/section-card";
import { TextSection } from "@/components/brand-dna/text-sections";
import {
  useBrandDna,
  type BrandDnaView,
} from "@/components/brand-dna/use-brand-dna";
import { VisualSection } from "@/components/brand-dna/visual-section";

const SECTIONS = ["identity", "visual", "voice", "strategy"] as const;

/**
 * Vista Brand DNA del workspace: score y secciones editables con guardado
 * independiente.
 * @param props Vista inicial cargada en el servidor.
 */
export function BrandDnaPage({ initial }: { initial: BrandDnaView }) {
  const t = useTranslations("brandDna");
  const { data: view = initial } = useBrandDna(initial.brand.id, initial);
  const action = {
    label: t("save"),
    kind: "save" as const,
    onDone: () => void toast.success(t("saved")),
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 sm:p-6">
      <header>
        <h1 className="font-display text-3xl font-semibold">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </header>
      <ScoreCard
        score={view.brand.dnaScore}
        hint={view.brand.dnaScore < 100 ? t("workspaceHint") : undefined}
      />
      {view.brand.researchStatus === "running" ? (
        <p
          role="status"
          className="rounded-xl bg-lavender/60 px-3 py-2 text-sm font-medium"
        >
          {t("researchRunning")}
        </p>
      ) : null}
      {SECTIONS.map((section) => (
        // Al terminar el research se remontan los formularios con los datos nuevos.
        <SectionCard
          key={`${section}-${view.brand.researchStatus}`}
          title={t(`sections.${section}`)}
        >
          {section === "identity" ? (
            <IdentitySection view={view} action={action} />
          ) : null}
          {section === "visual" ? (
            <VisualSection view={view} action={action} />
          ) : null}
          {section === "voice" || section === "strategy" ? (
            <TextSection section={section} view={view} action={action} />
          ) : null}
        </SectionCard>
      ))}
      <SectionCard title={t("sections.memory")}>
        <MemorySection brandId={view.brand.id} />
      </SectionCard>
    </div>
  );
}
