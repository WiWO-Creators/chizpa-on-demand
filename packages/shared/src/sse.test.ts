import { describe, expect, it } from "vitest";
import { createSseParser, formatSse } from "./sse";

describe("sse", () => {
  it("reconstruye eventos partidos entre trozos e ignora pings", () => {
    const parse = createSseParser();
    const raw = `: ping\n\n${formatSse("thread.item.delta", { itemId: "a", delta: "Hola" })}${formatSse("done", { status: "idle" })}`;
    const cut = raw.length - 10;
    expect(parse(raw.slice(0, cut))).toEqual([{ event: "thread.item.delta", data: { itemId: "a", delta: "Hola" } }]);
    expect(parse(raw.slice(cut))).toEqual([{ event: "done", data: { status: "idle" } }]);
  });

  it("descarta JSON inválido", () => {
    expect(createSseParser()("event: done\ndata: {roto\n\n")).toEqual([]);
  });
});
