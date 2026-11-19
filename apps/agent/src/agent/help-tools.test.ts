import type { ToolExecutionOptions } from "ai";
import { describe, expect, it } from "vitest";
import { helpTools } from "./help-tools";

const options: ToolExecutionOptions<unknown> = { toolCallId: "call-1", messages: [], context: undefined };

/** Ejecuta una tool de ayuda con el input dado. */
async function run(name: "search_documentation" | "get_doc_page", input: Record<string, unknown>): Promise<unknown> {
  const tool = helpTools()[name];
  return tool!.execute!(input, options);
}

describe("tools del centro de ayuda", () => {
  it("search_documentation devuelve artículos con enlace y fragmento", async () => {
    const output = (await run("search_documentation", { query: "conectar shopify", limit: 3 })) as { results: { slug: string; url: string; snippet: string }[] };
    expect(output.results[0]).toMatchObject({ slug: "conectar-blog", url: "/ayuda/conectar-blog" });
    expect(output.results[0]!.snippet.length).toBeGreaterThan(0);
  });

  it("search_documentation sin coincidencias sugiere otra búsqueda", async () => {
    expect(await run("search_documentation", { query: "zzqxw", limit: 5 })).toMatchObject({ results: [], hint: expect.any(String) });
  });

  it("get_doc_page lee el artículo completo o responde NOT_FOUND", async () => {
    expect(await run("get_doc_page", { slug: "calendario-seo" })).toMatchObject({ url: "/ayuda/calendario-seo", content: expect.stringContaining("Automatizaciones") });
    expect(await run("get_doc_page", { slug: "no-existe" })).toMatchObject({ error: "NOT_FOUND" });
  });
});
