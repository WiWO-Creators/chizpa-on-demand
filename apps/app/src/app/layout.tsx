import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import "@fontsource/fredoka/700.css";
import "@fontsource/plus-jakarta-sans/400.css";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/plus-jakarta-sans/800.css";
import { ImpersonationBanner } from "@/components/impersonation-banner";
import { Providers } from "@/components/providers";
import { impersonatedEmail } from "@/lib/session";
import "./globals.css";

/** Cubre las áreas seguras de iOS y hace que el teclado virtual redimensione el layout. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

/** Metadatos traducidos según el idioma de la petición. */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: { default: t("title"), template: `%s · Chizpa` }, description: t("description"), robots: { index: false, follow: false } };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const [locale, impersonated] = await Promise.all([getLocale(), impersonatedEmail()]);
  return (
    <html lang={locale}>
      <body>
        <NextIntlClientProvider>
          <Providers>
            {children}
            {impersonated ? <ImpersonationBanner email={impersonated} /> : null}
          </Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
