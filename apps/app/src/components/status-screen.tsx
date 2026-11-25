import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

/** Poses de Chizpita disponibles en `public/brand`. */
const POSES = {
  point: "/brand/chispita-point.webp",
  meditate: "/brand/chispita-meditate.webp",
  cool: "/brand/chispita-cool.webp",
  lean: "/brand/chispita-lean.webp",
  laptop: "/brand/chispita-laptop.webp",
} as const;

export type Pose = keyof typeof POSES;

interface StatusScreenProps {
  pose: Pose;
  /** Descripción de la imagen; vacío la marca como decorativa. */
  alt: string;
  /** Rótulo corto sobre el título (por ejemplo, "Error 404"). */
  kicker: string;
  title: string;
  /** Explicación en una o dos frases. */
  body: ReactNode;
  /** Botones o enlaces de salida. */
  children?: ReactNode;
  /** Dato extra bajo las acciones (código de referencia, aviso). */
  note?: ReactNode;
}

/**
 * Pantalla de estado a página completa (404, error, suscripción, cuenta):
 * barra con la marca, mensaje a la izquierda y Chizpita a la derecha. Sin
 * hooks ni contexto de i18n, para poder usarla también desde `global-error`.
 */
export function StatusScreen({ pose, alt, kicker, title, body, children, note }: StatusScreenProps) {
  return (
    <div className="flex min-h-dvh flex-col bg-cream text-ink">
      <header className="flex h-16 shrink-0 items-center bg-purple px-5 md:px-12">
        <Link href="/" className="font-display text-2xl font-bold tracking-tight text-orange">
          chizpa
        </Link>
      </header>
      <main className="mx-auto grid w-full max-w-5xl flex-1 content-center items-center gap-8 px-5 py-8 md:grid-cols-[1.1fr_0.9fr] md:gap-14 md:px-12 md:py-16">
        <div className="order-2 md:order-1">
          <p className="mb-3 text-xs font-extrabold tracking-[0.13em] text-purple uppercase">{kicker}</p>
          <h1 className="font-display text-4xl leading-[0.98] font-bold tracking-tight text-balance text-purple-deep md:text-6xl">{title}</h1>
          <div className="mt-4 max-w-md text-base leading-relaxed text-pretty text-purple-deep/80 md:text-lg">{body}</div>
          {children ? <div className="mt-7 flex flex-wrap items-center gap-3">{children}</div> : null}
          {note ? <div className="mt-6 text-sm text-purple-deep/70">{note}</div> : null}
        </div>
        <div className="order-1 md:order-2">
          <div className="relative mx-auto aspect-square w-44 rounded-[48%_52%_40%_60%/54%_42%_58%_46%] border-[3px] border-purple bg-orange shadow-[7px_8px_0_var(--color-purple)] md:w-full md:max-w-sm">
            <Image src={POSES[pose]} alt={alt} fill priority sizes="(min-width: 768px) 384px, 176px" className="-translate-y-2 object-contain p-3 md:p-6" />
          </div>
        </div>
      </main>
    </div>
  );
}
