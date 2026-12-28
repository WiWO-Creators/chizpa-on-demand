"use client";
import { DropdownMenu } from "radix-ui";
import { cn } from "@/lib/cn";

export const Menu = DropdownMenu.Root;
export const MenuTrigger = DropdownMenu.Trigger;
export const MenuGroup = DropdownMenu.Group;

/** Panel flotante del menú. */
export function MenuContent({ className, align = "start", ...props }: DropdownMenu.DropdownMenuContentProps) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        align={align}
        sideOffset={6}
        className={cn(
          "z-50 min-w-56 rounded-2xl border border-border bg-card p-1.5 shadow-lg shadow-ink/5",
          className,
        )}
        {...props}
      />
    </DropdownMenu.Portal>
  );
}

/** Opción del menú; acepta `asChild` para envolver enlaces. */
export function MenuItem({ className, ...props }: DropdownMenu.DropdownMenuItemProps) {
  return (
    <DropdownMenu.Item
      className={cn(
        "flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-sm outline-none select-none data-[disabled]:opacity-50 data-[highlighted]:bg-muted",
        className,
      )}
      {...props}
    />
  );
}

/** Etiqueta de sección dentro del menú. */
export function MenuLabel({ className, ...props }: DropdownMenu.DropdownMenuLabelProps) {
  return <DropdownMenu.Label className={cn("px-3 pt-2 pb-1 text-xs text-muted-foreground", className)} {...props} />;
}

/** Separador horizontal. */
export function MenuSeparator({ className, ...props }: DropdownMenu.DropdownMenuSeparatorProps) {
  return <DropdownMenu.Separator className={cn("my-1 h-px bg-border", className)} {...props} />;
}
