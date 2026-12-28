"use client";
import { createContext, useContext } from "react";
import { useWorkspace } from "../context";
import { type AgentChat, useAgentChat } from "./use-agent-chat";

const ChatContext = createContext<AgentChat | null>(null);

/** Comparte la conversación entre el panel, el menú de chats y el asistente de creación. */
export function ChatProvider({ children }: { children: React.ReactNode }) {
  const { brand, setCredits } = useWorkspace();
  const chat = useAgentChat(brand.id, setCredits);
  return <ChatContext.Provider value={chat}>{children}</ChatContext.Provider>;
}

/**
 * Conversación activa con el agente.
 * @throws Error si se usa fuera de ChatProvider.
 */
export function useChat(): AgentChat {
  const value = useContext(ChatContext);
  if (!value) throw new Error("useChat debe usarse dentro de ChatProvider");
  return value;
}
