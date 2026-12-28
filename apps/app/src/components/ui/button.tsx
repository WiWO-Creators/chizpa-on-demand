import { Slot } from "radix-ui";
import { forwardRef } from "react";
import { cn } from "@/lib/cn";

const variants = {
  primary: "bg-primary text-primary-foreground hover:-translate-y-0.5 hover:shadow-lift active:translate-y-0 active:shadow-none",
  accent:
    "bg-accent text-accent-foreground shadow-[0_10px_28px_color-mix(in_srgb,var(--color-orange)_18%,transparent)] hover:-translate-y-0.5 hover:shadow-lift active:translate-y-0 active:shadow-none",
  secondary: "bg-muted text-foreground hover:bg-border",
  outline: "border border-input bg-card text-foreground hover:border-primary hover:bg-lavender",
  ghost: "text-foreground hover:bg-muted",
  dark: "bg-ink text-white hover:bg-ink/85",
  destructive: "bg-destructive text-white hover:bg-destructive/90",
  gradient: "text-white [background:var(--credits-gradient)] hover:brightness-110",
} as const;

const sizes = {
  sm: "h-8 px-3 text-sm max-lg:h-11",
  md: "h-10 px-4 text-sm max-lg:h-11",
  lg: "h-12 px-6 text-base",
  icon: "size-9 max-lg:size-11",
} as const;

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
  /** Renderiza el hijo (por ejemplo un Link) con los estilos del botón. */
  asChild?: boolean;
}

/** Botón con variantes de la marca; radio de control de 11 px como los CTA de chizpa.com. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = "primary", size = "md", asChild = false, type, ...props },
  ref,
) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      ref={ref}
      type={asChild ? undefined : (type ?? "button")}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-control font-bold whitespace-nowrap transition-[color,background-color,border-color,box-shadow,transform,filter] duration-(--motion-ui) ease-chizpa motion-reduce:transition-none motion-reduce:hover:translate-y-0 disabled:pointer-events-none disabled:opacity-50",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
});
