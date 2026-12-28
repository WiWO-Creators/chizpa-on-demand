"use client";
import { MAX_ATTACHMENTS, MAX_MESSAGE_CHARS } from "@chizpa/shared";
import { ArrowUp, Paperclip, Square } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "../context";
import { AttachDialog } from "./attach-dialog";
import { AttachmentThumb } from "./attachment-thumb";
import {
  ATTACH_EVENT,
  type AttachRequest,
  type ChatAttachment,
} from "./attachments";
import { useChat } from "./chat-context";

/** Alto máximo del textarea antes de hacer scroll (px). */
const MAX_TEXTAREA_HEIGHT = 200;

/** Ajusta el alto del textarea a su contenido. */
function autosize(node: HTMLTextAreaElement | null) {
  if (!node) return;
  node.style.height = "auto";
  node.style.height = `${Math.min(node.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
}

/**
 * Adjuntos del composer y el pedido del selector, que también abre el agente
 * con `ask_user_for_assets` a través de {@link ATTACH_EVENT}.
 */
function useComposerAttachments() {
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [request, setRequest] = useState<AttachRequest | null>(null);
  const remaining = MAX_ATTACHMENTS - attachments.length;

  useEffect(() => {
    const onRequest = (event: Event) => {
      const { assetType, max } = (event as CustomEvent<AttachRequest>).detail;
      const slots = MAX_ATTACHMENTS - attachments.length;
      if (slots > 0) setRequest({ assetType, max: Math.min(max, slots) });
    };
    window.addEventListener(ATTACH_EVENT, onRequest);
    return () => window.removeEventListener(ATTACH_EVENT, onRequest);
  }, [attachments.length]);

  /** Suma la selección sin repetir ni pasar el máximo. */
  function add(picked: ChatAttachment[]) {
    setAttachments((current) => {
      const ids = new Set(current.map((item) => item.id));
      const fresh = picked.filter((item) => !ids.has(item.id));
      return [...current, ...fresh].slice(0, MAX_ATTACHMENTS);
    });
    setRequest(null);
  }

  return {
    attachments,
    request,
    remaining,
    open: () => setRequest({ assetType: "any", max: remaining }),
    close: () => setRequest(null),
    add,
    remove: (id: string) =>
      setAttachments((current) => current.filter((item) => item.id !== id)),
    clear: () => setAttachments([]),
  };
}

/** Caja para escribirle al agente; Enter envía y Mayús+Enter agrega una línea. */
export function Composer() {
  const t = useTranslations("shell");
  const tChat = useTranslations("chat");
  const { brand } = useWorkspace();
  const { state, send, stop } = useChat();
  const [draft, setDraft] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const attach = useComposerAttachments();
  const running = state.running;
  const canSend = draft.trim().length > 0 && !running;

  useEffect(() => autosize(ref.current), [draft]);

  function submit() {
    if (!canSend) return;
    send(draft.trim(), {
      attachments: attach.attachments.map(({ id }) => ({ kind: "asset", id })),
    });
    setDraft("");
    attach.clear();
  }

  return (
    <>
      <form
        className="m-3 flex flex-col gap-2 rounded-[28px] border border-border bg-card py-2 pr-2 pl-2 shadow-sm focus-within:border-primary"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {attach.attachments.length > 0 && (
          <ul
            className="flex flex-wrap gap-2 px-2 pt-1"
            aria-label={tChat("attach.selected")}
          >
            {attach.attachments.map((item) => (
              <li key={item.id}>
                <AttachmentThumb
                  attachment={item}
                  onRemove={() => attach.remove(item.id)}
                />
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-end gap-2">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={tChat("attach.button")}
            title={tChat("attach.button")}
            disabled={attach.remaining <= 0}
            onClick={attach.open}
          >
            <Paperclip size={16} aria-hidden />
          </Button>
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
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                submit();
              }
            }}
            placeholder={t("chatPlaceholder")}
            className="block max-h-[200px] min-h-9 flex-1 resize-none bg-transparent py-2 text-sm outline-none placeholder:text-muted-foreground"
          />
          {running ? (
            <Button
              type="button"
              size="icon"
              variant="dark"
              aria-label={tChat("stop")}
              title={tChat("stop")}
              onClick={stop}
            >
              <Square size={14} aria-hidden fill="currentColor" />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              variant="dark"
              aria-label={t("send")}
              title={t("send")}
              disabled={!canSend}
            >
              <ArrowUp size={16} aria-hidden />
            </Button>
          )}
        </div>
      </form>
      <AttachDialog
        brandId={brand.id}
        request={attach.request}
        onClose={attach.close}
        onConfirm={attach.add}
      />
    </>
  );
}
