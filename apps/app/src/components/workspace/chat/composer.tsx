"use client";
import { MAX_MESSAGE_CHARS } from "@chizpa/shared";
import { ArrowUp, Square } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useChat } from "./chat-context";

/** Alto máximo del textarea antes de hacer scroll (px). */
const MAX_TEXTAREA_HEIGHT = 200;

/** Ajusta el alto del textarea a su contenido. */
function autosize(node: HTMLTextAreaElement | null) {
  if (!node) return;
  node.style.height = "auto";
  node.style.height = `${Math.min(node.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
}

/** Caja para escribirle al agente; Enter envía y Mayús+Enter agrega una línea. */
export function Composer() {
  const t = useTranslations("shell");
  const tChat = useTranslations("chat");
  const { state, send, stop } = useChat();
  const [draft, setDraft] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const running = state.running;
  const canSend = draft.trim().length > 0 && !running;

  useEffect(() => autosize(ref.current), [draft]);

  function submit() {
    if (!canSend) return;
    send(draft.trim());
    setDraft("");
  }

  return (
    <form
      className="m-3 flex items-end gap-2 rounded-[28px] border border-border bg-card py-2 pr-2 pl-4 shadow-sm focus-within:border-primary"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label htmlFor="chat-composer" className="sr-only">
        {t("chatPlaceholder")}
      </label>
      <textarea
        id="chat-composer"
        ref={ref}
        rows={1}
        value={draft}
        maxLength={MAX_MESSAGE_CHARS}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
        placeholder={t("chatPlaceholder")}
        className="block max-h-[200px] min-h-9 flex-1 resize-none bg-transparent py-2 text-sm outline-none placeholder:text-muted-foreground"
      />
      {running ? (
        <Button type="button" size="icon" variant="dark" aria-label={tChat("stop")} title={tChat("stop")} onClick={stop}>
          <Square size={14} aria-hidden fill="currentColor" />
        </Button>
      ) : (
        <Button type="submit" size="icon" variant="dark" aria-label={t("send")} title={t("send")} disabled={!canSend}>
          <ArrowUp size={16} aria-hidden />
        </Button>
      )}
    </form>
  );
}
