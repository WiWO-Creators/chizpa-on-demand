"use client";
import "@fontsource/fredoka/700.css";
import "@fontsource/plus-jakarta-sans/400.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/plus-jakarta-sans/800.css";
import { StatusScreen } from "./components/status-screen";
import "./globals.css";

/** Último recurso: falla del layout raíz. Reemplaza `<html>`, así que trae sus propios estilos. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="es">
      <body>
        <StatusScreen
          pose="cool"
          alt="Chizpita, un perro de arcilla blanco con lentes de sol, con gesto tranquilo"
          sticker="Ups"
          kicker="Algo falló"
          title="Un segundo, algo se rompió"
          lead="Chizpita ya está en eso. Respira y vuelve a intentarlo."
          note={error.digest ? <>Código de referencia: <code>{error.digest}</code></> : null}
        >
          <button className="button button--purple" type="button" onClick={reset}>
            Reintentar
          </button>
          {/* Navegación completa a propósito: reinicia una app que quedó en mal estado. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a className="button button--ghost" href="/">
            Ir al inicio
          </a>
        </StatusScreen>
      </body>
    </html>
  );
}
