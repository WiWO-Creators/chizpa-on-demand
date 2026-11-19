import { cn } from "@/lib/cn";

interface StepShellProps {
  title: string;
  description?: string;
  /** Centra verticalmente (pasos cortos) o arranca arriba (revisión). */
  centered?: boolean;
  /** Ancho máximo del contenido. */
  width?: "sm" | "md" | "lg";
  visual?: React.ReactNode;
  children: React.ReactNode;
}

const WIDTHS = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl" } as const;

/**
 * Cuerpo de un paso del onboarding: título, bajada y contenido.
 * @param props Textos, disposición y contenido.
 */
export function StepShell({
  title,
  description,
  centered = true,
  width = "sm",
  visual,
  children,
}: StepShellProps) {
  return (
    <main
      className={cn(
        "mx-auto flex w-full flex-1 flex-col px-4 pt-10 pb-16",
        WIDTHS[width],
        centered && "justify-center pt-0",
      )}
    >
      <div className="flex flex-col items-center gap-2 text-center">
        {visual}
        <h1 className="font-display text-2xl font-semibold text-balance text-ink sm:text-[1.7rem]">
          {title}
        </h1>
        {description ? (
          <p className="max-w-md text-sm text-pretty text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      <div className="mt-7 flex flex-col gap-4">{children}</div>
    </main>
  );
}
