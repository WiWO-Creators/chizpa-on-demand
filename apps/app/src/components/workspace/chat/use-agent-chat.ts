"use client";
import {
  APPROVAL_DECIDE_ACTION,
  AppError,
  type AgentEvent,
  type ApprovalDecision,
  type Attachment,
  type Pillar,
  type StructuredInput,
  type ThreadItem,
  type ThreadSummary,
} from "@chizpa/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { agentFetch, agentStream } from "@/lib/agent/client";
import {
  applyEvent,
  emptyThreadState,
  loadedThreadState,
  needsLiveUpdates,
  type ThreadState,
} from "@/lib/agent/thread-state";

/** Reintentos seguidos de reconexión sin recibir eventos. */
const MAX_RESUME_ATTEMPTS = 5;
const RESUME_BACKOFF_MS = 2_000;

/** Extras opcionales de un mensaje: texto citado, assets adjuntos y pilar del primer chat. */
export interface SendOptions {
  quotedText?: string;
  attachments?: Attachment[];
  /** Solo al crear un hilo: lo marca como el primer chat guiado tras el onboarding. */
  firstChatPillar?: Pillar;
}

export interface AgentChat {
  threadId: string | null;
  state: ThreadState;
  streaming: boolean;
  loading: boolean;
  threads: ThreadSummary[];
  send(text: string, options?: SendOptions): void;
  answer(itemId: string, answers: StructuredInput["answers"]): void;
  /** Aprueba o rechaza un pedido de aprobación del agente. */
  decide(itemId: string, decision: ApprovalDecision): void;
  stop(): void;
  continueResponse(): void;
  selectThread(id: string): void;
  newChat(): void;
}

const threadsKey = (brandId: string) => ["agent-threads", brandId] as const;

/**
 * Conversación con el agente para una marca: hilo activo, streaming SSE,
 * reconexión con `/resume` y lista de hilos.
 * @param brandId Marca del workspace.
 * @param onCredits Recibe el saldo cuando el agente lo informa.
 */
export function useAgentChat(
  brandId: string,
  onCredits: (credits: { available: number; reserved: number }) => void,
): AgentChat {
  const t = useTranslations("errors");
  const queryClient = useQueryClient();
  const [threadId, setThreadId] = useState<string | null>(null);
  const [state, setState] = useState<ThreadState>(emptyThreadState);
  const [streaming, setStreaming] = useState(false);
  const [loading, setLoading] = useState(false);
  const stateRef = useRef(state);
  const streamRef = useRef<AbortController | null>(null);
  const attemptsRef = useRef(0);
  const onCreditsRef = useRef(onCredits);
  useEffect(() => {
    onCreditsRef.current = onCredits;
  }, [onCredits]);

  const replace = useCallback((next: ThreadState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const notifyError = useCallback(
    (error: unknown) => {
      const code = error instanceof AppError ? error.code : "INTERNAL";
      toast.error(t.has(code) ? t(code) : t("INTERNAL"));
    },
    [t],
  );

  const handleEvent = useCallback(
    (event: AgentEvent) => {
      attemptsRef.current = 0;
      if (event.event === "credits.updated")
        return onCreditsRef.current(event.data);
      if (event.event === "thread.created") {
        setThreadId(event.data.thread.id);
        void queryClient.invalidateQueries({ queryKey: threadsKey(brandId) });
      }
      if (event.event === "done") {
        void queryClient.invalidateQueries({ queryKey: threadsKey(brandId) });
        // El agente puede haber creado o cambiado posts, artículos, tareas o campañas.
        for (const key of [
          "social-posts",
          "seo-articles",
          "scheduled-tasks",
          "ads",
        ]) {
          void queryClient.invalidateQueries({ queryKey: [key, brandId] });
        }
        // Tras la primera conversación puede tocar la encuesta de primeros pasos.
        void queryClient.invalidateQueries({ queryKey: ["survey"] });
      }
      replace(applyEvent(stateRef.current, event));
    },
    [brandId, queryClient, replace],
  );

  const runStreamRef = useRef<(path: string, body: unknown) => Promise<void>>(
    async () => undefined,
  );

  /** Si el stream se cortó con trabajo pendiente, reconecta con backoff. */
  const scheduleResume = useCallback((previous: AbortController) => {
    const id = stateRef.current.thread?.id;
    if (previous.signal.aborted || !id || !needsLiveUpdates(stateRef.current))
      return;
    if (attemptsRef.current >= MAX_RESUME_ATTEMPTS) return;
    attemptsRef.current += 1;
    setTimeout(() => {
      if (streamRef.current || stateRef.current.thread?.id !== id) return;
      void runStreamRef.current(`/v1/threads/${id}/resume`, {
        afterSeq: stateRef.current.lastSeq,
      });
    }, RESUME_BACKOFF_MS * attemptsRef.current);
  }, []);

  const runStream = useCallback(
    async (path: string, body: unknown): Promise<void> => {
      streamRef.current?.abort();
      const controller = new AbortController();
      streamRef.current = controller;
      setStreaming(true);
      try {
        await agentStream(brandId, path, body, handleEvent, controller.signal);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (!(error instanceof TypeError)) {
          notifyError(error);
          return;
        }
      } finally {
        if (streamRef.current === controller) {
          streamRef.current = null;
          setStreaming(false);
        }
      }
      scheduleResume(controller);
    },
    [brandId, handleEvent, notifyError, scheduleResume],
  );
  useEffect(() => {
    runStreamRef.current = runStream;
  }, [runStream]);

  const threadsQuery = useQuery({
    queryKey: threadsKey(brandId),
    queryFn: () =>
      agentFetch<{ threads: ThreadSummary[] }>(
        brandId,
        `/v1/brands/${brandId}/threads`,
      ).then((data) => data.threads),
    staleTime: 30_000,
  });

  const selectThread = useCallback(
    async (id: string) => {
      streamRef.current?.abort();
      setThreadId(id);
      replace(emptyThreadState);
      setLoading(true);
      try {
        const data = await agentFetch<{
          thread: ThreadSummary;
          items: ThreadItem[];
        }>(brandId, `/v1/threads/${id}/items`);
        const loaded = loadedThreadState(data.thread, data.items);
        replace(loaded);
        attemptsRef.current = 0;
        if (needsLiveUpdates(loaded))
          void runStream(`/v1/threads/${id}/resume`, {
            afterSeq: loaded.lastSeq,
          });
      } catch (error) {
        notifyError(error);
      } finally {
        setLoading(false);
      }
    },
    [brandId, notifyError, replace, runStream],
  );

  const newChat = useCallback(() => {
    streamRef.current?.abort();
    setThreadId(null);
    replace(emptyThreadState);
  }, [replace]);

  // Al volver a la pestaña, se pone al día si quedó trabajo pendiente.
  useEffect(() => {
    const onVisible = () => {
      const id = stateRef.current.thread?.id;
      if (
        document.visibilityState !== "visible" ||
        streamRef.current ||
        !id ||
        !needsLiveUpdates(stateRef.current)
      )
        return;
      attemptsRef.current = 0;
      void runStream(`/v1/threads/${id}/resume`, {
        afterSeq: stateRef.current.lastSeq,
      });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [runStream]);

  useEffect(() => () => streamRef.current?.abort(), []);

  const send = useCallback(
    (text: string, options: SendOptions = {}) => {
      const id = stateRef.current.thread?.id;
      const body = {
        text,
        quotedText: options.quotedText,
        attachments: options.attachments ?? [],
        ...(id ? {} : { firstChatPillar: options.firstChatPillar }),
      };
      replace({ ...stateRef.current, running: true, error: null });
      void runStream(
        id ? `/v1/threads/${id}/messages` : `/v1/brands/${brandId}/threads`,
        body,
      ).then(() => {
        if (!streamRef.current)
          replace({ ...stateRef.current, running: false });
      });
    },
    [brandId, replace, runStream],
  );

  const answer = useCallback(
    (itemId: string, answers: StructuredInput["answers"]) => {
      const id = stateRef.current.thread?.id;
      if (!id) return;
      replace({ ...stateRef.current, running: true });
      void runStream(`/v1/threads/${id}/structured-input`, { itemId, answers });
    },
    [replace, runStream],
  );

  const decide = useCallback(
    (itemId: string, decision: ApprovalDecision) => {
      const id = stateRef.current.thread?.id;
      if (!id) return;
      replace({ ...stateRef.current, running: true });
      void runStream(`/v1/threads/${id}/actions`, {
        itemId,
        type: APPROVAL_DECIDE_ACTION,
        payload: { decision },
      });
    },
    [replace, runStream],
  );

  const continueResponse = useCallback(() => {
    const id = stateRef.current.thread?.id;
    if (!id) return;
    replace({ ...stateRef.current, running: true });
    void runStream(`/v1/threads/${id}/actions`, {
      itemId: stateRef.current.items.at(-1)?.id ?? id,
      type: "chizpa.continue_stopped_response",
      payload: {},
    });
  }, [replace, runStream]);

  const stop = useCallback(() => {
    const id = stateRef.current.thread?.id;
    if (!id) return;
    void agentFetch(brandId, `/v1/threads/${id}/stop`, {
      method: "POST",
      body: "{}",
    }).catch(notifyError);
  }, [brandId, notifyError]);

  return {
    threadId,
    state,
    streaming,
    loading,
    threads: threadsQuery.data ?? [],
    send,
    answer,
    decide,
    stop,
    continueResponse,
    selectThread: (id) => void selectThread(id),
    newChat,
  };
}
