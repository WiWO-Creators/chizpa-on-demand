import { describe, expect, it } from "vitest";
import { accountErrorReason, canResendVerification } from "./account-error";

describe("accountErrorReason", () => {
  it("reconoce los motivos propios y los códigos de Better Auth", () => {
    expect(accountErrorReason("unverified")).toBe("unverified");
    expect(accountErrorReason("TOKEN_EXPIRED")).toBe("link_expired");
    expect(accountErrorReason("invalid_token")).toBe("link_expired");
    expect(accountErrorReason("BANNED_USER")).toBe("suspended");
    expect(accountErrorReason("forbidden")).toBe("no_access");
  });

  it("cae en generic con valores vacíos, desconocidos o heredados de Object", () => {
    expect(accountErrorReason(undefined)).toBe("generic");
    expect(accountErrorReason("")).toBe("generic");
    expect(accountErrorReason("???")).toBe("generic");
    expect(accountErrorReason("constructor")).toBe("generic");
  });

  it("toma el primer valor si la query viene repetida", () => {
    expect(accountErrorReason(["suspended", "unverified"])).toBe("suspended");
  });
});

describe("canResendVerification", () => {
  it("solo ofrece reenviar cuando el problema es la verificación", () => {
    expect(canResendVerification("unverified")).toBe(true);
    expect(canResendVerification("link_expired")).toBe(true);
    expect(canResendVerification("suspended")).toBe(false);
    expect(canResendVerification("generic")).toBe(false);
  });
});
