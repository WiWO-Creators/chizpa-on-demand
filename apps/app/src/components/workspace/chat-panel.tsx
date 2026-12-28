"use client";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useChat } from "./chat/chat-context";
import { Composer } from "./chat/composer";
import { GettingStartedSurvey } from "./chat/getting-started-survey";
import { ThreadView } from "./chat/thread-view";

const SUGGESTIONS = ["image", "email", "blog"] as const;

/** Estado vacío con sugerencias para empezar. */
function EmptyChat() {
  const t = useTranslations("shell");
  const tChat = useTranslations("chat.suggestions");
  const { send } = useChat();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 px-8 text-center">
      <p className="max-w-sm text-balance text-muted-foreground">{t("chatEmpty")}</p>
      <ul className="flex flex-wrap justify-center gap-2">
        {SUGGESTIONS.map((key) => (
          <li key={key}>
            <button
              type="button"
              onClick={() => send(tChat(key))}
              className="cursor-pointer rounded-pill border border-border px-3 py-1.5 text-sm transition-colors hover:border-primary hover:bg-lavender hover:text-purple-deep"
            >
              {tChat(key)}
            </button>
          </li>
        ))}
      </ul>
      <GettingStartedSurvey />
    </div>
  );
}

/** Panel del agente: conversación activa y compositor. */
export function ChatPanel() {
  const { state, loading } = useChat();
  const empty = state.items.length === 0 && !state.running;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {loading ? (
        <div className="flex flex-1 items-center justify-center text-muted-foreground" role="status">
          <Loader2 size={20} aria-hidden className="animate-spin" />
        </div>
      ) : empty ? (
        <EmptyChat />
      ) : (
        <ThreadView />
      )}
      <Composer />
    </div>
  );
}
