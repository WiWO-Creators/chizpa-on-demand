import { cn } from "@/lib/cn";

interface BrandAvatarProps {
  name: string;
  color: string;
  logoUrl?: string | null;
  className?: string;
}

/** Inicial de la marca sobre su color (o el logo si existe). */
export function BrandAvatar({ name, color, logoUrl, className }: BrandAvatarProps) {
  if (logoUrl) {
    return <img src={logoUrl} alt="" className={cn("size-10 shrink-0 rounded-full object-cover", className)} />;
  }
  return (
    <span
      aria-hidden
      className={cn("flex size-10 shrink-0 items-center justify-center rounded-full font-display text-lg font-bold", className)}
      style={{ backgroundColor: `${color}1f`, color }}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}
