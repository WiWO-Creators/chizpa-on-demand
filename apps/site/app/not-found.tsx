import type { Metadata } from "next";
import Link from "next/link";
import { StatusScreen } from "./components/status-screen";

export const metadata: Metadata = { title: "Página no encontrada · Chizpa.com" };

/** 404 del sitio. */
export default function NotFound() {
  return (
    <StatusScreen
      pose="point"
      alt="Chizpita, un perro de arcilla blanco con lentes de sol, señalando hacia otro lado"
      sticker="404"
      kicker="Página no encontrada"
      title="Aquí no hay nada"
      lead="Chizpita buscó por todos lados y esta página no existe. Puede que el enlace haya cambiado."
    >
      <Link className="button button--purple" href="/">
        Ir al inicio
      </Link>
      <Link className="button button--ghost" href="/start">
        Cuéntale tu proyecto a Chizpita
      </Link>
    </StatusScreen>
  );
}
