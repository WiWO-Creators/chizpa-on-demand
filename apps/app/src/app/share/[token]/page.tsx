import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { cache } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { type SharedAsset, sharedAsset } from "@/lib/share";

type Props = { params: Promise<{ token: string }> };

/** Una sola consulta por petición entre los metadatos y la página. */
const loadShared = cache(sharedAsset);

/** Título y vista previa social del asset; nunca indexable. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const asset = await loadShared((await params).token);
  if (!asset) return { robots: { index: false, follow: false } };
  const t = await getTranslations("share");
  const title = asset.title ?? t(`type.${asset.type}`);
  const image = asset.type === "image" || asset.type === "carousel" ? asset.url : null;
  return {
    title: `${title} · ${asset.brandName}`,
    robots: { index: false, follow: false },
    openGraph: { title, siteName: "Chizpa", ...(image && { images: [{ url: image }] }) },
  };
}

/** Vista pública de solo lectura de un asset compartido. */
export default async function SharePage({ params }: Props) {
  const asset = await loadShared((await params).token);
  if (!asset) notFound();
  const t = await getTranslations("share");
  return (
    <div className="flex min-h-dvh flex-col bg-card">
      <header className="flex h-16 items-center justify-between px-6">
        <Link href="/" className="font-display text-2xl font-bold text-purple-deep">
          chizpa
        </Link>
        <Link
          href="/signup"
          className="rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
        >
          {t("cta")}
        </Link>
      </header>
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-4 px-6 pb-12">
        <div>
          <p className="text-sm text-muted-foreground">{t("sharedBy", { brand: asset.brandName })}</p>
          <h1 className="font-display text-3xl font-bold text-balance">{asset.title ?? t(`type.${asset.type}`)}</h1>
        </div>
        <section className="rounded-card bg-background p-4 sm:p-6">
          <SharedBody asset={asset} />
        </section>
        {asset.url ? (
          <a href={asset.url} download className="self-start text-sm font-semibold text-purple-deep underline-offset-4 hover:underline">
            {t("download")}
          </a>
        ) : null}
      </main>
      <footer className="px-6 py-4 text-center text-xs text-muted-foreground">{t("footer")}</footer>
    </div>
  );
}

/**
 * Contenido según el tipo: email aislado, blog en markdown, video o imagen.
 * @param asset Asset compartido.
 */
function SharedBody({ asset }: { asset: SharedAsset }) {
  if (asset.email) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm">{asset.email.subject}</p>
        {/* El HTML del email se aísla sin scripts ni acceso al origen. */}
        <iframe title={asset.email.subject} sandbox="" srcDoc={asset.email.html} className="h-[75dvh] w-full rounded-xl border border-border bg-white" />
      </div>
    );
  }
  if (asset.blog) {
    return (
      <article className="prose-chat leading-relaxed">
        <Markdown remarkPlugins={[remarkGfm]}>{asset.blog.bodyMd}</Markdown>
      </article>
    );
  }
  if (!asset.url) return null;
  if (asset.type === "video") return <video src={asset.url} controls className="max-h-[75dvh] w-full rounded-xl bg-ink" />;
  return (
    <img
      src={asset.url}
      alt={asset.title ?? ""}
      width={asset.width ?? undefined}
      height={asset.height ?? undefined}
      className="mx-auto max-h-[75dvh] w-auto rounded-xl object-contain"
    />
  );
}
