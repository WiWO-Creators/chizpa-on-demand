"use client";
import { ArrowUp, Paperclip } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * Panel del agente. La conversación real (SSE contra `apps/agent`) llega en la
 * fase 3; aquí quedan el estado vacío y el compositor.
 */
export function ChatPanel() {
  const t = useTranslations("shell");
  const [draft, setDraft] = useState("");

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-1 items-center justify-center px-8 text-center">
        <p className="max-w-sm text-balance text-muted-foreground">{t("chatEmpty")}</p>
      </div>
      <form
        className="m-3 rounded-card border border-border bg-card p-2 shadow-sm focus-within:border-primary"
        onSubmit={(event) => event.preventDefault()}
      >
        <label htmlFor="chat-composer" className="sr-only">
          {t("chatPlaceholder")}
        </label>
        <textarea
          id="chat-composer"
          rows={2}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={t("chatPlaceholder")}
          className="block w-full resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground"
        />
        <div className="flex items-center justify-between">
          <Button variant="ghost" size="icon" aria-label={t("attach")} title={t("attach")}>
            <Paperclip size={16} aria-hidden />
          </Button>
          <Button type="submit" size="icon" aria-label={t("send")} disabled={!draft.trim()}>
            <ArrowUp size={16} aria-hidden />
          </Button>
        </div>
      </form>
    </div>
  );
}
