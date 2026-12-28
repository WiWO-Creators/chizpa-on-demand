"use client";
import { type AdAccountView, type AdCopy, type AdDraftState, type AdDraftView, type AdLaunchProblem, adLaunchProblems, lastDaysRange } from "@chizpa/shared";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CircleAlert, CircleCheck, Loader2, Replace } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { SidePanel } from "@/components/ui/side-panel";
import { useWorkspace } from "../context";
import { useErrorMessage } from "../settings/use-error-message";
import { AdPreview } from "./ad-preview";
import { RANGE_PRESETS } from "./ads-format";
import { adsKey, useAdAccountOptions, useAdDraft, useAdDraftActions, useCampaigns } from "./use-ads";
import { AdjustStep, CopyStep, CreativesStep, ReviewStep, StructureStep, useAdAssets } from "./wizard-steps";

/** Paso al que vuelve "Atrás" desde cada paso (el 1 pregunta si descartar). */
const PREVIOUS_STEP: Record<number, number> = { 2: 1, 3: 2, 4: 3, 5: 4 };

/**
 * Problemas que impiden lanzar, incluida la facturación de la cuenta.
 * @param state Estado del asistente.
 * @param account Cuenta publicitaria.
 */
function launchProblems(state: AdDraftState, account: AdAccountView): AdLaunchProblem[] {
  const problems = adLaunchProblems(state, { minimumDailyBudget: account.minimumDailyBudget, hasPixel: Boolean(account.pixelId) });
  return account.billingVerified ? problems : ["billing", ...problems];
}

/**
 * Confirmación antes de descartar el progreso del asistente.
 * @param props Apertura, estado y acciones.
 */
function DiscardDialog({ open, pending, onConfirm, onCancel }: { open: boolean; pending: boolean; onConfirm: () => void; onCancel: () => void }) {
  const t = useTranslations("ads.wizard.discard");
  const tCommon = useTranslations("common");
  return (
    <Dialog open={open} onOpenChange={(value) => !value && onCancel()}>
      <DialogContent title={t("title")} closeLabel={tCommon("close")} className="w-[min(92vw,26rem)]">
        <p className="mt-2 text-muted-foreground">{t("body")}</p>
        <div className="mt-6 flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="outline">{t("keep")}</Button>
          </DialogClose>
          <Button variant="destructive" disabled={pending} onClick={onConfirm}>
            {pending && <Loader2 size={16} aria-hidden className="animate-spin" />}
            {t("confirm")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Resultado del lanzamiento (en curso, lanzado o fallido).
 * @param props Borrador y acciones de cierre o reintento.
 */
function LaunchStatus({ draft, onClose, onRetry }: { draft: AdDraftView; onClose: () => void; onRetry: () => void }) {
  const t = useTranslations("ads.wizard.launch");
  if (draft.status === "launching")
    return (
      <div role="status" className="flex flex-col items-center gap-3 py-16 text-center">
        <Loader2 size={28} aria-hidden className="animate-spin text-primary" />
        <p className="font-semibold">{t("launching")}</p>
        <p className="text-sm text-muted-foreground">{t("launchingBody")}</p>
      </div>
    );
  const launched = draft.status === "launched";
  const Icon = launched ? CircleCheck : CircleAlert;
  return (
    <div role={launched ? "status" : "alert"} className="flex flex-col items-center gap-3 py-16 text-center">
      <Icon size={32} aria-hidden className={launched ? "text-success" : "text-destructive"} />
      <p className="font-semibold">{t(launched ? "launched" : "failed")}</p>
      <p className="text-sm text-muted-foreground">{launched ? t("launchedBody") : (draft.error ?? t("failedBody"))}</p>
      {launched ? (
        <Button variant="gradient" onClick={onClose}>
          {t("viewCampaigns")}
        </Button>
      ) : (
        <Button variant="outline" onClick={onRetry}>
          {t("backToReview")}
        </Button>
      )}
    </div>
  );
}

/**
 * Cuerpo del asistente con el estado local del borrador ya cargado.
 * @param props Marca, cuenta, borrador y cierre.
 */
function WizardBody({ brandId, account, draft, onClose }: { brandId: string; account: AdAccountView; draft: AdDraftView; onClose: () => void }) {
  const t = useTranslations("ads.wizard");
  const errorMessage = useErrorMessage();
  const client = useQueryClient();
  const { brand, brands } = useWorkspace();
  const [state, setState] = useState<AdDraftState>(draft.state);
  const [step, setStep] = useState(draft.step);
  const [variant, setVariant] = useState(0);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const campaigns = useCampaigns(brandId, lastDaysRange(RANGE_PRESETS.lastWeek, account.timezone ?? "UTC")).data?.campaigns ?? [];
  const images = useAdAssets(brandId, "image").data?.assets ?? [];
  const videos = useAdAssets(brandId, "video").data?.assets ?? [];
  const options = useAdAccountOptions(brandId, false);
  const { save, discard, launch } = useAdDraftActions(brandId);
  const problems = launchProblems(state, account);
  const defaultUrl = brands.find((option) => option.id === brand.id)?.websiteUrl ?? "";
  const previewCopy: AdCopy | undefined = state.creatives[step === 3 ? variant : 0];
  const previewAsset = [...images, ...videos].find((asset) => asset.id === previewCopy?.assetId);
  const busy = save.isPending || launch.isPending;

  const patch = (value: Partial<AdDraftState>) => setState((current) => ({ ...current, ...value }));
  const fail = (error: unknown) => toast.error(errorMessage(error));
  const goTo = (next: number) =>
    save.mutate(
      { draftId: draft.id, input: { step: next, state } },
      {
        onSuccess: () => {
          setStep(next);
          if (next === 3) setVariant(0);
        },
        onError: fail,
      },
    );
  const recheck = () =>
    void options.refetch().then(() => client.invalidateQueries({ queryKey: [...adsKey(brandId), "status"] }));
  const startLaunch = () =>
    save.mutate(
      { draftId: draft.id, input: { step: 4, state } },
      { onSuccess: () => launch.mutate(draft.id, { onError: fail }), onError: fail },
    );
  const approve = () => (variant < state.creatives.length - 1 ? setVariant(variant + 1) : goTo(4));
  const back = () => {
    if (draft.status === "launching" || draft.status === "launched") return onClose();
    const previous = PREVIOUS_STEP[step];
    if (previous) return setStep(previous);
    setConfirmDiscard(true);
  };
  const confirmDiscardDraft = () => discard.mutate(draft.id, { onSuccess: onClose, onError: fail });

  const showStatus = draft.status === "launching" || draft.status === "launched" || draft.status === "failed";
  const footer: Record<number, React.ReactNode> = {
    1: (
      <Button variant="gradient" disabled={busy || (state.structure === "existing" && !state.existingCampaignId)} onClick={() => goTo(2)}>
        {t("continue")}
        <ArrowRight size={16} aria-hidden />
      </Button>
    ),
    2: (
      <Button variant="gradient" disabled={busy || state.creatives.length === 0} onClick={() => goTo(3)}>
        {t("continue")}
        <ArrowRight size={16} aria-hidden />
      </Button>
    ),
    3: (
      <>
        <Button variant="gradient" disabled={busy} onClick={approve}>
          {t("copy.approve")}
          <ArrowRight size={16} aria-hidden />
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => setStep(2)}>
          {t("copy.replace")}
          <Replace size={16} aria-hidden />
        </Button>
      </>
    ),
    4: (
      <>
        <Button variant="gradient" disabled={busy || problems.length > 0} onClick={startLaunch}>
          {busy ? <Loader2 size={16} aria-hidden className="animate-spin" /> : null}
          {t("review.launch")}
          <ArrowRight size={16} aria-hidden />
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => setStep(5)}>
          {t("review.adjust")}
        </Button>
      </>
    ),
    5: (
      <Button variant="gradient" disabled={busy} onClick={() => goTo(4)}>
        {t("adjust.confirm")}
        <ArrowRight size={16} aria-hidden />
      </Button>
    ),
  };

  return (
    <SidePanel
      open
      onOpenChange={(open) => !open && back()}
      title={showStatus ? t("launch.title") : t(`steps.${step}.title`)}
      description={showStatus ? undefined : t(`steps.${step}.description`)}
      backLabel={t("back")}
      aside={<AdPreview brandName={brand.name} asset={previewAsset} copy={previewCopy} />}
    >
      {showStatus ? (
        <LaunchStatus draft={draft} onClose={onClose} onRetry={() => goTo(4)} />
      ) : (
        <>
          <div className="flex-1">
            {step === 1 ? <StructureStep state={state} campaigns={campaigns} onChange={patch} /> : null}
            {step === 2 ? <CreativesStep brandId={brandId} state={state} defaultUrl={defaultUrl} onChange={patch} /> : null}
            {step === 3 ? (
              <CopyStep
                brandId={brandId}
                creatives={state.creatives}
                index={variant}
                onSelect={setVariant}
                onChange={(copy) => patch({ creatives: state.creatives.map((creative, index) => (index === variant ? copy : creative)) })}
              />
            ) : null}
            {step === 4 ? (
              <ReviewStep state={state} account={account} campaigns={campaigns} problems={problems} rechecking={options.isFetching} onRecheck={recheck} />
            ) : null}
            {step === 5 ? <AdjustStep state={state} account={account} refreshing={options.isFetching} onRefresh={recheck} onChange={patch} /> : null}
          </div>
          <div className="sticky bottom-0 flex flex-col gap-2 bg-card pt-2 [&>button]:w-full">{footer[step]}</div>
        </>
      )}
      <DiscardDialog open={confirmDiscard} pending={discard.isPending} onConfirm={confirmDiscardDraft} onCancel={() => setConfirmDiscard(false)} />
    </SidePanel>
  );
}

/**
 * Asistente de 5 pasos para crear una campaña (estructura, creativos, textos,
 * revisión y ajustes). El lanzamiento lo hace el usuario; el worker crea todo
 * en pausa y lo activa al final.
 * @param props Marca, cuenta, borrador abierto (o `null`) y cierre.
 */
export function CampaignWizard({ brandId, account, draftId, onClose }: { brandId: string; account: AdAccountView; draftId: string | null; onClose: () => void }) {
  const t = useTranslations("ads.wizard");
  const draft = useAdDraft(brandId, draftId);
  if (!draftId) return null;
  if (!draft.data)
    return (
      <SidePanel open onOpenChange={(open) => !open && onClose()} title={t("steps.1.title")} backLabel={t("back")}>
        {draft.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {t("loadError")}
          </p>
        ) : (
          <Loader2 size={20} aria-label={t("loading")} className="mx-auto my-12 animate-spin text-muted-foreground" />
        )}
      </SidePanel>
    );
  return <WizardBody key={draftId} brandId={brandId} account={account} draft={draft.data.draft} onClose={onClose} />;
}
