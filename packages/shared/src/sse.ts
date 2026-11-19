/** Codificación y lectura de `text/event-stream` para los eventos del agente. */
import type { AgentEvent, AgentEventName, AgentEvents } from "./agent";

/**
 * Serializa un evento SSE.
 * @param event Nombre del evento.
 * @param data Payload JSON.
 */
export function formatSse<K extends AgentEventName>(event: K, data: AgentEvents[K]): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Parser incremental: recibe trozos de texto y devuelve los eventos completos.
 * Ignora comentarios (`: ping`) y eventos con JSON inválido.
 * @returns Función que acumula un trozo y devuelve los eventos listos.
 */
export function createSseParser(): (chunk: string) => AgentEvent[] {
  let buffer = "";
  return (chunk) => {
    buffer += chunk.replace(/\r\n/g, "\n");
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";
    return blocks.flatMap((block) => parseBlock(block));
  };
}

/**
 * Convierte un bloque SSE en evento.
 * @param block Texto entre separadores.
 */
function parseBlock(block: string): AgentEvent[] {
  let event = "message";
  const data: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
  }
  if (data.length === 0) return [];
  try {
    return [{ event, data: JSON.parse(data.join("\n")) } as AgentEvent];
  } catch {
    return [];
  }
}
