import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import "./status-screen.css";

/** Poses de Chizpita disponibles en `public/brand`. */
const POSES = {
  point: "/brand/chispita-point.webp",
  meditate: "/brand/chispita-meditate.webp",
  cool: "/brand/chispita-cool.webp",
} as const;

interface StatusScreenProps {
  pose: keyof typeof POSES;
  /** Descripción de la imagen para lectores de pantalla. */
  alt: string;
  /** Texto corto del sticker ("404", "Ups"). */
  sticker: string;
  kicker: string;
  title: string;
  lead: string;
  /** Botones de salida. */
  children: ReactNode;
  /** Dato extra bajo los botones (código de referencia). */
  note?: ReactNode;
}

/**
 * Pantalla de estado a página completa para 404 y errores: barra con la marca
 * y un bloque naranja como el hero. Sin hooks ni contexto, para funcionar
 * también dentro de `global-error`, donde el layout no existe.
 */
export function StatusScreen({ pose, alt, sticker, kicker, title, lead, children, note }: StatusScreenProps) {
  return (
    <>
      <header className="status-bar">
        <Link className="wordmark wordmark--compact" href="/" aria-label="Chizpa.com, inicio">
          chizpa<span>.com</span>
          <i aria-hidden="true">
            <b />
            <b />
            <b />
          </i>
        </Link>
      </header>
      <main className="status">
        <div>
          <p className="status__kicker">{kicker}</p>
          <h1>{title}</h1>
          <p className="status__lead">{lead}</p>
          <div className="status__actions">{children}</div>
          {note ? <p className="status__note">{note}</p> : null}
        </div>
        <div className="status__art">
          <Image src={POSES[pose]} alt={alt} fill priority sizes="(min-width: 781px) 520px, 230px" />
          <span className="status__sticker" aria-hidden="true">
            {sticker}
          </span>
        </div>
      </main>
    </>
  );
}
