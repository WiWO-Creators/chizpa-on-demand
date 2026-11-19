"use client";
import type { ThreadItem } from "@chizpa/shared";
import { AlertCircle, Check, Copy, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { AttachmentThumb } from "./attachment-thumb";
import { useChat } from "./chat-context";
import {
  ApprovalCard,
  CompositeWidgetView,
  StructuredQuestion,
} from "./widgets";

/** Distancia al fondo (px) bajo la cual se sigue el streaming automáticamente. */
const STICK_TO_BOTTOM_PX = 120;

/** Texto del asistente en Markdown con botón para copiar. */
function AssistantMessage({
  text,
  streaming,
}: {
  text: string;
  streaming: boolean;
}) {
  const t = useTranslations("chat");
  async function copy() {
    await navigator.clipboard.writeText(text);
    toast.success(t("copied"));
  }
  return (
    <div className="group flex flex-col gap-1">
      <div className="prose-chat text-sm leading-relaxed">
        <Markdown remarkPlugins={[remarkGfm]}>{text}</Markdown>
        {streaming ? (
          <span
            aria-hidden
            className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-primary align-text-bottom"
          />
        ) : null}
      </div>
      {!streaming && text ? (
        <button
          type="button"
          onClick={copy}
          aria-label={t("copy")}
          title={t("copy")}
          className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-muted focus-visible:opacity-100"
        >
          <Copy size={14} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

/** Línea de estado de una herramienta del agente. */
function TaskLine({ item }: { item: Extract<ThreadItem, { type: "task" }> }) {
  const t = useTranslations("chat.tasks");
  const { title, statusIndicator, detail } = item.payload;
  const state =
    statusIndicator === "loading"
      ? "loading"
      : statusIndicator === "error"
        ? "error"
        : "complete";
  const label = t.has(`${title}.${state}`)
    ? t(`${title}.${state}`)
    : t(`generic.${state}`);
  const Icon =
    state === "loading" ? Loader2 : state === "error" ? AlertCircle : Check;
  return (
    <p
      className={cn(
        "flex items-center gap-2 text-sm",
        state === "error" ? "text-destructive" : "text-muted-foreground",
      )}
      title={detail}
    >
      <Icon
        size={14}
        aria-hidden
        className={state === "loading" ? "animate-spin" : undefined}
      />
      {label}
    </p>
  );
}

/** Un ítem del hilo según su tipo. */
function Item({ item, last }: { item: ThreadItem; last: boolean }) {
  const chat = useChat();
  const t = useTranslations("chat");
  switch (item.type) {
    case "user_message":
      return (
        <div className="flex flex-col items-end gap-1">
          {item.payload.quotedText ? (
            <p className="max-w-[85%] truncate border-l-2 border-border pl-2 text-xs text-muted-foreground">
              {item.payload.quotedText}
            </p>
          ) : null}
          {item.payload.attachments?.length ? (
            <ul
              aria-label={t("attach.sent")}
              className="flex max-w-[85%] flex-wrap justify-end gap-1.5"
            >
              {item.payload.attachments.map((attachment) => (
                <li key={attachment.id}>
                  <AttachmentThumb attachment={attachment} size="md" />
                </li>
              ))}
            </ul>
          ) : null}
          <p className="max-w-[85%] rounded-3xl bg-muted px-4 py-2 text-sm whitespace-pre-wrap">
            {item.payload.text}
          </p>
        </div>
      );
    case "assistant_message":
      return (
        <AssistantMessage
          text={item.payload.text}
          streaming={item.status === "in_progress"}
        />
      );
    case "task":
      return <TaskLine item={item} />;
    case "structured_input":
      return (
        <StructuredQuestion
          payload={item.payload}
          open={item.status === "in_progress"}
          disabled={chat.state.running || !last}
          onAnswer={(answers) => chat.answer(item.id, answers)}
        />
      );
    case "widget": {
      const widget = item.payload.widget;
      if (widget.kind === "tree") return null;
      if (widget.kind === "approval") {
        return (
          <ApprovalCard
            widget={widget}
            disabled={chat.state.running}
            onDecide={(decision) => chat.decide(item.id, decision)}
          />
        );
      }
      return <CompositeWidgetView widget={widget} />;
    }
  }
}

/** Avisos al final del hilo: detenido o error recuperable. */
function ThreadFooter() {
  const t = useTranslations("chat");
  const { state, continueResponse } = useChat();
  if (state.running) return null;
  if (state.thread?.status === "stopped" || state.error?.retryable) {
    return (
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <span>{state.error ? state.error.message : t("stopped")}</span>
        <Button size="sm" variant="outline" onClick={continueResponse}>
          {t("continue")}
        </Button>
      </div>
    );
  }
  return null;
}

/** Pensando: el turno corre pero aún no llegó texto. */
function Thinking() {
  const t = useTranslations("chat");
  return (
    <p
      className="flex items-center gap-2 text-sm text-muted-foreground"
      role="status"
    >
      <Loader2 size={14} aria-hidden className="animate-spin" />
      {t("thinking")}
    </p>
  );
}

/** Lista de ítems con autoscroll mientras el usuario está al fondo. */
export function ThreadView() {
  const { state } = useChat();
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const last = state.items.at(-1);
  const awaitingText =
    state.running &&
    last?.type !== "assistant_message" &&
    !(last?.type === "task" && last.payload.statusIndicator === "loading");

  useEffect(() => {
    const node = scrollRef.current;
    if (node && stickRef.current) node.scrollTop = node.scrollHeight;
  }, [state.items, awaitingText]);

  function onScroll() {
    const node = scrollRef.current;
    if (node)
      stickRef.current =
        node.scrollHeight - node.scrollTop - node.clientHeight <
        STICK_TO_BOTTOM_PX;
  }

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
      aria-live="polite"
      aria-busy={state.running}
    >
      <div className="flex flex-col gap-5">
        {state.items.map((item) => (
          <Item key={item.id} item={item} last={item === last} />
        ))}
        {awaitingText ? <Thinking /> : null}
        <ThreadFooter />
      </div>
    </div>
  );
}
