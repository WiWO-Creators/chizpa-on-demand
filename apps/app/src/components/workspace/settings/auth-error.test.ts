import { describe, expect, it } from "vitest";
import { authErrorCode } from "./auth-error";

describe("authErrorCode", () => {
  it("conserva QUOTA_EXCEEDED", () => {
    expect(authErrorCode({ code: "QUOTA_EXCEEDED", status: 403 })).toBe("QUOTA_EXCEEDED");
  });

  it("mapea por estado HTTP", () => {
    expect(authErrorCode({ status: 403 })).toBe("FORBIDDEN");
    expect(authErrorCode({ status: 429 })).toBe("RATE_LIMITED");
  });

  it("usa INTERNAL por defecto", () => {
    expect(authErrorCode({})).toBe("INTERNAL");
    expect(authErrorCode({ status: 418 })).toBe("INTERNAL");
  });
});
