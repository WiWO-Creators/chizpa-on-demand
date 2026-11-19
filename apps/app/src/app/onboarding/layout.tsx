import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

/** Manchas de color del marco (rosa arriba, celeste abajo, durazno a la derecha). */
const FRAME_GLOW = [
  "radial-gradient(38% 48% at 0% 8%, rgb(255 190 220 / 0.75), transparent 70%)",
  "radial-gradient(34% 46% at 4% 100%, rgb(170 214 255 / 0.8), transparent 70%)",
  "radial-gradient(36% 52% at 100% 100%, rgb(255 178 196 / 0.8), transparent 70%)",
  "radial-gradient(22% 30% at 100% 40%, rgb(255 214 190 / 0.5), transparent 70%)",
].join(",");

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("onboarding"))("metaTitle") };
}

/** Marco del onboarding de marca: lienzo claro con bordes de color. */
export default function OnboardingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-dvh bg-background p-2 sm:p-4">
      <div className="relative isolate flex min-h-[calc(100dvh-1rem)] flex-col overflow-hidden rounded-[28px] bg-[#f7f7f7] sm:min-h-[calc(100dvh-2rem)]">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10"
          style={{ backgroundImage: FRAME_GLOW }}
        />
        {children}
      </div>
    </div>
  );
}
