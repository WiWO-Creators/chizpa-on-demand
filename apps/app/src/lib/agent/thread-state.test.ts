import type { ThreadItem } from "@chizpa/shared";
import { describe, expect, it } from "vitest";
import { applyEvent, emptyThreadState, loadedThreadState, needsLiveUpdates } from "./thread-state";

const thread = { id: "t1", brandId: "b1", title: "Hola", status: "running" as const, lastItemAt: null };
const item = (id: string, seq: number, extra: Partial<ThreadItem> = {}): ThreadItem =>
  ({ id, threadId: "t1", seq, type: "assistant_message", status: "in_progress", payload: { text: "" }, createdAt: "", ...extra }) as ThreadItem;

describe("applyEvent", () => {
  it("arma el mensaje del asistente con los deltas y lo cierra", () => {
    let state = applyEvent(emptyThreadState, { event: "thread.created", data: { thread } });
    state = applyEvent(state, { event: "thread.item.added", data: { item: item("a", 2) } });
    state = applyEvent(state, { event: "thread.item.delta", data: { itemId: "a", delta: "Hola " } });
    state = applyEvent(state, { event: "thread.item.delta", data: { itemId: "a", delta: "mundo" } });
    expect(state.items[0]?.payload).toEqual({ text: "Hola mundo" });
    state = applyEvent(state, { event: "done", data: { status: "idle" } });
    expect(state).toMatchObject({ running: false, lastSeq: 2, thread: { status: "idle" } });
  });

  it("es idempotente al reenviar ítems y conserva el orden por seq", () => {
    let state = applyEvent(emptyThreadState, { event: "thread.item.added", data: { item: item("b", 3) } });
    state = applyEvent(state, { event: "thread.item.added", data: { item: item("a", 1) } });
    state = applyEvent(state, { event: "thread.item.added", data: { item: item("b", 3, { status: "done" }) } });
    expect(state.items.map((i) => [i.id, i.status])).toEqual([["a", "in_progress"], ["b", "done"]]);
    expect(state.lastSeq).toBe(3);
  });

  it("detecta generaciones pendientes", () => {
    const widget = item("w", 1, { type: "widget", payload: { widget: { kind: "asset.preview", assets: [] } } } as Partial<ThreadItem>);
    expect(needsLiveUpdates(loadedThreadState({ ...thread, status: "idle" }, [widget]))).toBe(true);
    expect(needsLiveUpdates(loadedThreadState({ ...thread, status: "idle" }, []))).toBe(false);
  });
});
