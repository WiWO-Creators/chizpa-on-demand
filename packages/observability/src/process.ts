/** Handlers globales de procesos de larga vida (agente, worker). */
import type { CaptureContext } from "./instance";

type Capture = (err: unknown, context?: CaptureContext) => Promise<void>;

let installed = false;

/**
 * Registra `uncaughtException` y `unhandledRejection`. Mantiene el
 * comportamiento por defecto de Node (terminar el proceso para que pm2 lo
 * reinicie), pero guarda el error antes de salir.
 * @param capture Función de captura (normalmente `instance.captureError`).
 * @param exit Cómo terminar el proceso; inyectable para pruebas.
 */
export function installProcessErrorHandlers(capture: Capture, exit: (code: number) => void = (code) => process.exit(code)): void {
  if (installed) return;
  installed = true;
  const handle = (kind: string) => (error: unknown) => {
    void capture(error, { kind }).finally(() => exit(1));
  };
  process.on("uncaughtException", handle("uncaughtException"));
  process.on("unhandledRejection", handle("unhandledRejection"));
}
