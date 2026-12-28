"use client";
import {
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { AccountMenu } from "./account-menu";
import { BrandSwitcher } from "./brand-switcher";
import { ChatProvider } from "./chat/chat-context";
import { FirstChatStarter } from "./chat/first-chat-starter";
import { ChatsMenu } from "./chat/chats-menu";
import { CreateContentDialog } from "./create-content/create-content-dialog";
import { NotificationsMenu } from "./notifications-menu";
import { ChatPanel } from "./chat-panel";
import { WorkspaceProvider, type WorkspaceValue } from "./context";
import { SettingsDialog } from "./settings/settings-dialog";
import { WorkspaceNav } from "./workspace-nav";

interface ShellProps extends WorkspaceValue {
  layout: { chatHidden: boolean; workspaceHidden: boolean };
  children: React.ReactNode;
}

/**
 * Guarda la preferencia de paneles sin bloquear la UI.
 * @param patch Claves de estado de UI.
 */
function persistLayout(patch: Record<string, boolean>) {
  void fetch("/api/me/ui-state", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  }).catch(() => undefined);
}

/** Layout principal: chat del agente a la izquierda y workspace a la derecha. */
export function WorkspaceShell({ layout, children, ...value }: ShellProps) {
  const t = useTranslations("shell");
  const [chatHidden, setChatHidden] = useState(layout.chatHidden);
  const [workspaceHidden, setWorkspaceHidden] = useState(
    layout.workspaceHidden,
  );
  const [credits, setCredits] = useState(value.credits);
  const context = useMemo(
    () => ({ ...value, credits, setCredits }),
    [value, credits],
  );

  function toggleChat() {
    const next = !chatHidden;
    setChatHidden(next);
    if (next) setWorkspaceHidden(false);
    persistLayout({
      chatHidden: next,
      workspaceHidden: next ? false : workspaceHidden,
    });
  }

  function toggleWorkspace() {
    const next = !workspaceHidden;
    setWorkspaceHidden(next);
    if (next) setChatHidden(false);
    persistLayout({
      workspaceHidden: next,
      chatHidden: next ? false : chatHidden,
    });
  }

  const leftControls = (
    <div className="flex min-w-0 items-center gap-1">
      <AccountMenu />
      <BrandSwitcher />
    </div>
  );

  return (
    <WorkspaceProvider value={context}>
      {/* La clave reinicia el chat al cambiar de marca. */}
      <ChatProvider key={value.brand.id}>
        <FirstChatStarter />
        <div className="flex h-dvh flex-col bg-card lg:flex-row lg:gap-3 lg:p-3 lg:pt-0">
          {chatHidden ? null : (
            <aside
              aria-label={t("chatTitle")}
              className={cn(
                "flex min-h-0 flex-1 flex-col",
                workspaceHidden
                  ? "lg:mx-auto lg:max-w-3xl"
                  : "lg:w-[520px] lg:flex-none",
              )}
            >
              <header className="flex h-14 items-center justify-between gap-2 px-3">
                {leftControls}
                <div className="flex items-center gap-1">
                  <IconButton
                    label={t("hideChat")}
                    onClick={toggleChat}
                    className="max-lg:hidden"
                  >
                    <PanelLeftClose size={18} aria-hidden />
                  </IconButton>
                  <NotificationsMenu />
                  <ChatsMenu />
                </div>
              </header>
              <ChatPanel />
            </aside>
          )}

          {workspaceHidden ? null : (
            <section className="flex min-h-0 min-w-0 flex-1 flex-col max-lg:hidden">
              <header className="flex h-14 items-center gap-2">
                {chatHidden ? (
                  <>
                    {leftControls}
                    <IconButton label={t("showChat")} onClick={toggleChat}>
                      <PanelLeftOpen size={18} aria-hidden />
                    </IconButton>
                    <NotificationsMenu />
                  </>
                ) : null}
                <WorkspaceNav />
                <IconButton
                  label={t("hideWorkspace")}
                  onClick={toggleWorkspace}
                  className="ml-auto"
                >
                  <PanelRightClose size={18} aria-hidden />
                </IconButton>
              </header>
              <main className="min-h-0 flex-1 overflow-auto rounded-card bg-background">
                {children}
              </main>
            </section>
          )}

          {workspaceHidden ? (
            <IconButton
              label={t("showWorkspace")}
              onClick={toggleWorkspace}
              className="fixed top-3 right-3 max-lg:hidden"
            >
              <PanelRightOpen size={18} aria-hidden />
            </IconButton>
          ) : null}

          <p
            role="note"
            className="border-t border-border bg-lavender px-4 py-2 text-xs text-purple-deep lg:hidden"
          >
            {t("mobileNotice")}
          </p>
        </div>
        <SettingsDialog />
        <CreateContentDialog />
      </ChatProvider>
    </WorkspaceProvider>
  );
}

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
}

/** Botón de ícono con etiqueta accesible y tooltip nativo. */
export function IconButton({
  label,
  className,
  children,
  ...props
}: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
