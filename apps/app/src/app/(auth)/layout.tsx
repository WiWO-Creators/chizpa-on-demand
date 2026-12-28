import { getTranslations } from "next-intl/server";

/** Marco de las pantallas de acceso: marca a la izquierda, formulario al centro. */
export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations("auth");
  return (
    <main className="grid min-h-dvh lg:grid-cols-[1fr_1.1fr]">
      <section className="hidden flex-col justify-between bg-purple-deep p-12 text-white lg:flex">
        <p className="font-wordmark text-3xl font-bold">chizpa</p>
        <div className="max-w-md">
          <h2 className="font-display text-5xl leading-tight font-bold text-balance">{t("heroTitle")}</h2>
          <p className="mt-4 text-lg text-white/75">{t("heroBody")}</p>
        </div>
        <p className="text-sm text-white/60">{t("heroFooter")}</p>
      </section>
      <section className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">{children}</div>
      </section>
    </main>
  );
}
