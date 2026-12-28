"use client";
import { Check, MessageSquare, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { useChat } from "./chat-context";

/** Menú con «Nuevo chat» y las conversaciones recientes de la marca. */
export function ChatsMenu() {
  const t = useTranslations("shell");
  const tChat = useTranslations("chat");
  const { threads, threadId, selectThread, newChat } = useChat();
  return (
    <Menu>
      <MenuTrigger
        aria-label={t("chats")}
        title={t("chats")}
        className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <MessageSquare size={18} aria-hidden />
      </MenuTrigger>
      <MenuContent align="end" className="max-h-[min(420px,70vh)] w-64 overflow-y-auto">
        <MenuItem onSelect={newChat}>
          <Plus size={16} aria-hidden />
          {t("newChat")}
        </MenuItem>
        <MenuSeparator />
        <MenuLabel>{tChat("conversations")}</MenuLabel>
        {threads.length === 0 ? <p className="px-3 py-2 text-sm text-muted-foreground">{tChat("noConversations")}</p> : null}
        {threads.map((thread) => (
          <MenuItem key={thread.id} onSelect={() => selectThread(thread.id)} className="justify-between">
            <span className="truncate">{thread.title || tChat("untitled")}</span>
            {thread.id === threadId ? <Check size={14} aria-hidden className="shrink-0" /> : null}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}
