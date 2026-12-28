import { describe, expect, it } from "vitest";
import { libraryQuery, parseLibraryTab, tabAllowsUpload } from "./library-tabs";

describe("pestañas de la Library", () => {
  it("normaliza valores desconocidos a all", () => {
    expect(parseLibraryTab("trash")).toBe("trash");
    expect(parseLibraryTab("podcasts")).toBe("all");
    expect(parseLibraryTab(null)).toBe("all");
  });

  it("traduce cada pestaña a su filtro con cursor", () => {
    expect(libraryQuery("emails")).toBe("view=all&type=email&limit=30");
    expect(libraryQuery("trash", "abc")).toBe("view=trash&limit=30&cursor=abc");
  });

  it("solo ofrece subir en pestañas de medios", () => {
    expect(tabAllowsUpload("images")).toBe(true);
    expect(tabAllowsUpload("blogs")).toBe(false);
  });
});
