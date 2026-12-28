"use client";
import Link from "next/link";
import { StatusScreen } from "./components/status-screen";

/** Límite de error de las páginas del sitio. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <StatusScreen
      pose="meditate"
      alt="Chizpita meditando sentado con los ojos cerrados"
      sticker="Ups"
      kicker="Algo falló"
      title="Un segundo, algo se rompió"
      lead="Chizpita ya está en eso. Respira y vuelve a intentarlo."
      note={error.digest ? <>Código de referencia: <code>{error.digest}</code></> : null}
    >
      <button className="button button--purple" type="button" onClick={reset}>
        Reintentar
      </button>
      <Link className="button button--ghost" href="/">
        Ir al inicio
      </Link>
    </StatusScreen>
  );
}
