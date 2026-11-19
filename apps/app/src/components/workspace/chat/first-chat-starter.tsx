"use client";
import { pillars } from "@chizpa/shared";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import {
  clearFirstChat,
  FIRST_CHAT_VIEW,
  pendingFirstChat,
} from "@/lib/first-chat";
import { useWorkspace } from "../context";
import { useChat } from "./chat-context";

/**
 * Tras el onboarding abre la vista del pilar elegido y arranca solo el primer
 * chat guiado. Se difiere un tick para que el doble montaje de StrictMode no
 * corte el stream recién abierto.
 */
export function FirstChatStarter() {
  const t = useTranslations("onboarding.firstChat");
  const router = useRouter();
  const { brand } = useWorkspace();
  const { newChat, send } = useChat();

  useEffect(() => {
    const pillar = pendingFirstChat(brand.id, pillars);
    if (!pillar) return;
    const timer = window.setTimeout(() => {
      clearFirstChat(brand.id);
      router.replace(`/workspace/${brand.id}/${FIRST_CHAT_VIEW[pillar]}`);
      newChat();
      send(t(pillar), { firstChatPillar: pillar });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [brand.id, router, t, newChat, send]);

  return null;
}
