"use client";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Gift, Mail, MessageCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";
import { useWorkspace } from "../context";
import { PlatformIcon } from "../socials/platform-icon";

interface ReferralResponse {
  code: string;
  url: string;
  rewardCredits: number;
  pending: number;
  rewarded: number;
}

/** Cuánto se muestra el check de "copiado" antes de volver al ícono normal. */
const COPIED_MS = 2_000;

/** Enlace de referido del equipo, cómo funciona el premio y atajos para compartirlo. */
export function ReferralsSection() {
  const t = useTranslations("settings.referrals");
  const { team } = useWorkspace();
  const referral = useQuery({
    queryKey: ["referral", team.id],
    queryFn: () => apiFetch<ReferralResponse>(`/api/teams/${team.id}/referral`),
  });
  const data = referral.data;
  if (referral.isError) return <p className="text-sm text-destructive">{t("loadError")}</p>;
  if (!data) return <div className="h-80 animate-pulse rounded-2xl bg-muted" aria-busy />;
  const credits = data.rewardCredits;

  return (
    <div className="grid gap-5">
      <div className="relative overflow-hidden rounded-2xl p-5 text-white [background:var(--credits-gradient)]">
        <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-ink">{t("badge", { credits })}</span>
        <p className="mt-2 font-display text-xl font-bold">{t("title")}</p>
        <p className="text-sm text-white/85">{t("subtitle")}</p>
        <Gift aria-hidden size={72} strokeWidth={1.4} className="absolute bottom-3 right-6 rotate-12 text-white/35" />
      </div>
      <ol className="grid gap-4 rounded-2xl bg-muted p-5">
        {(["share", "subscribe", "earn"] as const).map((step, index) => (
          <li key={step} className="flex gap-3">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white [background:var(--credits-gradient)]">
              {index + 1}
            </span>
            <div>
              <p className="text-sm font-medium">{t(`steps.${step}.title`)}</p>
              <p className="text-sm text-muted-foreground">{t(`steps.${step}.body`, { credits })}</p>
            </div>
          </li>
        ))}
      </ol>
      <CopyLink url={data.url} />
      <ShareLinks url={data.url} credits={credits} />
      <p className="text-sm text-muted-foreground">{t("stats", { pending: data.pending, rewarded: data.rewarded })}</p>
    </div>
  );
}

/**
 * Campo de solo lectura con el enlace y el botón para copiarlo.
 * @param props Enlace de referido.
 */
function CopyLink({ url }: { url: string }) {
  const t = useTranslations("settings.referrals");
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success(t("copied"));
      window.setTimeout(() => setCopied(false), COPIED_MS);
    } catch {
      toast.error(t("copyError"));
    }
  }

  return (
    <div className="flex items-center gap-2">
      <input
        readOnly
        value={url}
        aria-label={t("linkLabel")}
        onFocus={(event) => event.currentTarget.select()}
        className="h-10 min-w-0 flex-1 rounded-full bg-muted px-4 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <Button variant="gradient" size="sm" onClick={copy}>
        {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
        {t("copy")}
      </Button>
    </div>
  );
}

/**
 * Atajos para compartir el enlace en redes, WhatsApp o email.
 * @param props Enlace y créditos del premio (para el texto sugerido).
 */
function ShareLinks({ url, credits }: { url: string; credits: number }) {
  const t = useTranslations("settings.referrals");
  const text = t("shareText", { credits });
  const encodedUrl = encodeURIComponent(url);
  const encodedText = encodeURIComponent(text);
  const targets: { key: string; href: string; icon: ReactNode }[] = [
    { key: "x", href: `https://x.com/intent/post?text=${encodedText}&url=${encodedUrl}`, icon: <PlatformIcon platform="x" size={36} /> },
    { key: "facebook", href: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`, icon: <PlatformIcon platform="facebook" size={36} /> },
    { key: "linkedin", href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`, icon: <PlatformIcon platform="linkedin" size={36} /> },
    { key: "whatsapp", href: `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`, icon: <RoundIcon className="bg-[#25d366]"><MessageCircle size={20} /></RoundIcon> },
    { key: "email", href: `mailto:?subject=${encodeURIComponent(t("emailSubject"))}&body=${encodeURIComponent(`${text}\n${url}`)}`, icon: <RoundIcon className="bg-[#2f80ed]"><Mail size={20} /></RoundIcon> },
  ];

  return (
    <div>
      <p className="mb-2 text-sm text-muted-foreground">{t("shareVia")}</p>
      <ul className="flex flex-wrap gap-6">
        {targets.map((target) => (
          <li key={target.key}>
            <a
              href={target.href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t(`share.${target.key}`)}
              className="block rounded-full transition hover:scale-105 focus-visible:outline-2"
            >
              {target.icon}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Círculo de color con un ícono blanco, del mismo tamaño que `PlatformIcon`.
 * @param props Clase de fondo e ícono.
 */
function RoundIcon({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span aria-hidden className={`inline-flex size-9 items-center justify-center rounded-full text-white ${className}`}>
      {children}
    </span>
  );
}
