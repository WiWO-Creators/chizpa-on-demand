"use client";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { ErrorsTab } from "./errors-tab";
import { ProductTab } from "./product-tab";
import { StaffPanel } from "./staff-panel";

const TABS = [
  { id: "teams", label: "Equipos" },
  { id: "errors", label: "Errores" },
  { id: "product", label: "Producto" },
] as const;
type TabId = (typeof TABS)[number]["id"];

/** Pestañas del panel de staff: soporte por equipo, errores y analítica de producto. */
export function StaffTabs() {
  const [active, setActive] = useState<TabId>("teams");
  return (
    <div className="grid gap-6">
      <div role="tablist" aria-label="Secciones del panel" className="flex gap-1 border-b border-border">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`staff-tab-${tab.id}`}
            aria-selected={active === tab.id}
            aria-controls={`staff-panel-${tab.id}`}
            onClick={() => setActive(tab.id)}
            className={cn(
              "-mb-px border-b-2 px-4 py-2 text-sm font-semibold",
              active === tab.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`staff-panel-${active}`} aria-labelledby={`staff-tab-${active}`}>
        {active === "teams" ? <StaffPanel /> : null}
        {active === "errors" ? <ErrorsTab /> : null}
        {active === "product" ? <ProductTab /> : null}
      </div>
    </div>
  );
}
