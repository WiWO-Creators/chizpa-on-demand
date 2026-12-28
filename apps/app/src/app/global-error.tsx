"use client";
import { useEffect, useSyncExternalStore } from "react";
import "@fontsource/fredoka/700.css";
import "@fontsource/plus-jakarta-sans/400.css";
import "@fontsource/plus-jakarta-sans/700.css";
import { StatusScreen } from "@/components/status-screen";
import { reportClientError, type ReportableError } from "@/lib/report-client-error";
import "./globals.css";

/**
 * Textos propios: este límite reemplaza al layout raíz, así que no hay
 * proveedor de next-intl ni mensajes cargados.
 */
const COPY = {
  es: {
    kicker: "Algo falló",
    title: "Un segundo, algo se rompió",
    body: "Chizpita ya avisó al equipo. Respira y vuelve a intentarlo.",
    retry: "Reintentar",
    home: "Ir al inicio",
    reference: "Código de referencia",
    alt: "Chizpita, un perro de arcilla blanco con lentes de sol, con gesto tranquilo",
  },
  en: {
    kicker: "Something broke",
    title: "One sec, something broke",
    body: "Chizpita already told the team. Take a breath and try again.",
    retry: "Try again",
    home: "Go home",
    reference: "Reference code",
    alt: "Chizpita, a white clay dog with sunglasses, looking calm",
  },
  pt: {
    kicker: "Algo deu errado",
    title: "Um segundo, algo quebrou",
    body: "Chizpita já avisou a equipe. Respire e tente de novo.",
    retry: "Tentar de novo",
    home: "Ir para o início",
    reference: "Código de referência",
    alt: "Chizpita, um cachorro de argila branco com óculos escuros, com ar tranquilo",
  },
} as const;

type Lang = keyof typeof COPY;

/**
 * Idioma del visitante: cookie `NEXT_LOCALE` del app y, si no hay, el del navegador.
 * @returns `es` por defecto.
 */
function detectLang(): Lang {
  const cookie = /(?:^|;\s*)NEXT_LOCALE=([^;]+)/.exec(document.cookie)?.[1];
  const raw = (cookie ?? navigator.language).toLowerCase();
  if (raw.startsWith("en")) return "en";
  if (raw.startsWith("pt")) return "pt";
  return "es";
}

/** El idioma no cambia durante la vida de la pantalla: no hay nada que escuchar. */
const subscribeNothing = () => () => undefined;

/** Último recurso: falla del layout raíz. Se reintenta con `reset()` o se vuelve al inicio. */
export default function GlobalError({ error, reset }: { error: ReportableError; reset: () => void }) {
  const lang = useSyncExternalStore<Lang>(subscribeNothing, detectLang, () => "es");
  useEffect(() => reportClientError(error), [error]);
  const t = COPY[lang];

  return (
    <html lang={lang === "pt" ? "pt-BR" : lang}>
      <body>
        <StatusScreen
          pose="cool"
          alt={t.alt}
          kicker={t.kicker}
          title={t.title}
          body={t.body}
          note={
            error.digest ? (
              <p>
                {t.reference}: <code className="rounded-md bg-lavender px-2 py-0.5 font-mono text-purple-deep">{error.digest}</code>
              </p>
            ) : null
          }
        >
          <button
            type="button"
            onClick={reset}
            className="inline-flex h-12 cursor-pointer items-center justify-center rounded-pill bg-primary px-6 text-base font-semibold text-primary-foreground shadow-solid transition-colors hover:bg-purple-deep"
          >
            {t.retry}
          </button>
          {/* Navegación completa a propósito: reinicia una app que quedó en mal estado. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a
            href="/"
            className="inline-flex h-12 items-center justify-center rounded-pill border border-border bg-card px-6 text-base font-semibold text-foreground transition-colors hover:bg-muted"
          >
            {t.home}
          </a>
        </StatusScreen>
      </body>
    </html>
  );
}
