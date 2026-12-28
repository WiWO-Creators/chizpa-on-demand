"use client";
import type { SocialDestinationKind } from "@chizpa/shared";
import { Check, Loader2, RotateCw, User } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SidePanel } from "@/components/ui/side-panel";
import { cn } from "@/lib/cn";
import { useErrorMessage } from "../settings/use-error-message";
import { PlatformIcon } from "../socials/platform-icon";
import {
  type SocialAccountView,
  useChooseDestination,
  useDestinations,
} from "../socials/use-socials";

/** Clave de traducción de cada tipo de destino. */
export const DESTINATION_COPY = {
  "facebook-page": "facebookPage",
  "linkedin-organization": "linkedinOrganization",
  "pinterest-board": "pinterestBoard",
} as const satisfies Record<SocialDestinationKind, string>;

/** Valor de la opción «perfil personal» de LinkedIn. */
const PERSONAL = "";

/**
 * Opción del selector de destino (también la usa el selector de blog).
 * @param props Nombre, detalle, ícono, si está marcada y receptor.
 */
export function DestinationOption({
  name,
  detail,
  icon,
  checked,
  onSelect,
}: {
  name: string;
  detail: string | null;
  icon: React.ReactNode;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        role="radio"
        aria-checked={checked}
        onClick={onSelect}
        className={cn(
          "flex w-full cursor-pointer items-center gap-3 rounded-xl border p-3 text-left transition-colors",
          checked
            ? "border-primary bg-primary/5"
            : "border-border hover:bg-muted",
        )}
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card">
          {icon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold">{name}</span>
          {detail ? (
            <span className="truncate text-xs text-muted-foreground">
              {detail}
            </span>
          ) : null}
        </span>
        <span
          aria-hidden
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-full border",
            checked
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border",
          )}
        >
          {checked ? <Check size={12} /> : null}
        </span>
      </button>
    </li>
  );
}

/**
 * Panel para elegir dónde publica una cuenta: página de Facebook,
 * organización de LinkedIn (o perfil personal) o tablero de Pinterest.
 * @param props Marca, cuenta abierta (o `null`) y cierre.
 */
export function DestinationPanel({
  brandId,
  account,
  onClose,
}: {
  brandId: string;
  account: SocialAccountView | null;
  onClose: () => void;
}) {
  const t = useTranslations("integrations.destination");
  const errorMessage = useErrorMessage();
  const destinations = useDestinations(brandId, account?.id ?? null);
  const choose = useChooseDestination(brandId);
  const [picked, setPicked] = useState<string | null>(null);
  const data = destinations.data;
  const copy = data ? DESTINATION_COPY[data.kind] : null;
  const allowsPersonal = data?.kind === "linkedin-organization";
  const current = data?.selectedId ?? (allowsPersonal ? PERSONAL : null);
  const value = picked ?? current;

  const close = () => {
    setPicked(null);
    onClose();
  };
  const save = () => {
    if (!account || value === null) return;
    choose.mutate(
      { accountId: account.id, destinationId: value || null },
      {
        onSuccess: ({ account: saved }) => {
          toast.success(
            saved.destination
              ? t("saved", { name: saved.destination.name })
              : t("savedPersonal"),
          );
          close();
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  };

  const icon = account ? (
    <PlatformIcon platform={account.platform} size={18} />
  ) : null;

  return (
    <SidePanel
      open={account !== null}
      onOpenChange={(open) => (open ? undefined : close())}
      title={copy ? t(`${copy}.title`) : t("loadingTitle")}
      description={copy ? t(`${copy}.subtitle`) : undefined}
      backLabel={t("back")}
    >
      {destinations.isPending ? (
        <Loader2
          size={20}
          aria-label={t("loading")}
          className="mx-auto my-10 animate-spin text-muted-foreground"
        />
      ) : destinations.isError || !data || !copy ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 text-sm text-destructive"
        >
          {t("loadError")}
          <Button
            variant="outline"
            size="sm"
            onClick={() => void destinations.refetch()}
          >
            <RotateCw size={14} aria-hidden />
            {t("retry")}
          </Button>
        </div>
      ) : (
        <>
          {data.options.length === 0 && !allowsPersonal ? (
            <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
              {t(`${copy}.empty`)}
            </p>
          ) : (
            <ul
              role="radiogroup"
              aria-label={t(`${copy}.title`)}
              className="flex flex-col gap-2"
            >
              {allowsPersonal ? (
                <DestinationOption
                  name={t("personal")}
                  detail={account?.username ? `@${account.username}` : null}
                  icon={<User size={18} aria-hidden />}
                  checked={value === PERSONAL}
                  onSelect={() => setPicked(PERSONAL)}
                />
              ) : null}
              {data.options.map((option) => (
                <DestinationOption
                  key={option.id}
                  name={option.name}
                  detail={option.detail}
                  icon={icon}
                  checked={value === option.id}
                  onSelect={() => setPicked(option.id)}
                />
              ))}
            </ul>
          )}
          {allowsPersonal && data.options.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t(`${copy}.empty`)}
            </p>
          ) : null}
          <Button
            variant="gradient"
            disabled={value === null || value === current || choose.isPending}
            onClick={save}
          >
            {choose.isPending ? (
              <Loader2 size={16} aria-hidden className="animate-spin" />
            ) : null}
            {t("save")}
          </Button>
        </>
      )}
    </SidePanel>
  );
}
