"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link2, Link2Off } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";

/**
 * Copia el texto al portapapeles y avisa el resultado.
 * @param text URL a copiar.
 * @param messages Textos de éxito y error.
 */
async function copyLink(text: string, messages: { ok: string; error: string }) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(messages.ok);
  } catch {
    toast.error(messages.error);
  }
}

/**
 * Enlace público de solo lectura del asset: lo crea y copia, o lo copia y
 * permite revocarlo si ya existe.
 * @param props Asset y su enlace activo.
 */
export function ShareControl({
  assetId,
  shareUrl,
}: {
  assetId: string;
  shareUrl: string | null;
}) {
  const t = useTranslations("library.share");
  const queryClient = useQueryClient();
  const messages = { ok: t("copied"), error: t("copyError") };
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["asset-detail", assetId] });
  const share = useMutation({
    mutationFn: () =>
      apiFetch<{ url: string }>(`/api/assets/${assetId}/share`, {
        method: "POST",
      }),
    onSuccess: async ({ url }) => {
      await copyLink(url, messages);
      await refresh();
    },
    onError: () => toast.error(t("error")),
  });
  const revoke = useMutation({
    mutationFn: () =>
      apiFetch(`/api/assets/${assetId}/share`, { method: "DELETE" }),
    onSuccess: async () => {
      toast.success(t("revoked"));
      await refresh();
    },
    onError: () => toast.error(t("error")),
  });

  if (!shareUrl) {
    return (
      <Button
        variant="outline"
        size="sm"
        disabled={share.isPending}
        onClick={() => share.mutate()}
      >
        <Link2 size={14} aria-hidden />
        {t("create")}
      </Button>
    );
  }
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => void copyLink(shareUrl, messages)}
      >
        <Link2 size={14} aria-hidden />
        {t("copy")}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={revoke.isPending}
        onClick={() => revoke.mutate()}
      >
        <Link2Off size={14} aria-hidden />
        {t("revoke")}
      </Button>
    </>
  );
}
