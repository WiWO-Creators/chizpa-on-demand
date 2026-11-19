import { cn } from "@/lib/cn";

/**
 * Fila de una integración: ícono, nombre, estado y acción.
 * @param props Contenido de la fila.
 */
export function IntegrationRow({
  icon,
  name,
  status,
  tone,
  children,
}: {
  icon: React.ReactNode;
  name: string;
  status: string;
  tone: "idle" | "ok" | "warn";
  children?: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5">
      <span className="flex size-9 items-center justify-center rounded-lg border border-border">
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-semibold">{name}</span>
        <span
          className={cn(
            "truncate text-xs",
            tone === "ok" && "text-success",
            tone === "warn" && "text-amber-600",
            tone === "idle" && "text-muted-foreground",
          )}
        >
          {status}
        </span>
      </span>
      {children}
    </li>
  );
}
