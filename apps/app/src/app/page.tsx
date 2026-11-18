import { Send, Sparkles } from "lucide-react";
import messages from "../../messages/es.json";

const copy = messages.shell;
const navItems = [copy.nav.socials, copy.nav.ads, copy.nav.seo, copy.nav.library, copy.nav.more];

/** Esqueleto del layout de dos columnas (chat + workspace) de la fase 0. */
export default function Home() {
  return (
    <main className="flex h-dvh gap-3 p-3">
      <section aria-label={copy.chatTitle} className="flex w-[520px] shrink-0 flex-col rounded-card bg-card p-5">
        <h1 className="font-display text-2xl font-bold text-purple">{copy.chatTitle}</h1>
        <p className="mt-auto mb-4 text-muted-foreground">{copy.chatEmpty}</p>
        <form className="flex items-center gap-2 rounded-pill border border-border px-4 py-2">
          <label htmlFor="chat-input" className="sr-only">
            {copy.chatPlaceholder}
          </label>
          <input id="chat-input" disabled placeholder={copy.chatPlaceholder} className="flex-1 bg-transparent outline-none" />
          <button type="submit" disabled aria-label={copy.chatPlaceholder} className="rounded-pill bg-primary p-2 text-primary-foreground">
            <Send size={16} aria-hidden />
          </button>
        </form>
      </section>

      <section className="flex flex-1 flex-col rounded-card bg-card p-5">
        <header className="flex items-center gap-2">
          <nav className="flex gap-1">
            {navItems.map((item) => (
              <span key={item} className="rounded-pill bg-muted px-4 py-2 text-sm font-semibold">
                {item}
              </span>
            ))}
          </nav>
          <button
            type="button"
            className="ml-auto flex items-center gap-2 rounded-pill px-5 py-2 font-bold text-white"
            style={{ background: "var(--credits-gradient)" }}
          >
            <Sparkles size={16} aria-hidden />
            {copy.createContent}
          </button>
        </header>
        <p className="m-auto text-muted-foreground">{copy.workspaceEmpty}</p>
      </section>
    </main>
  );
}
