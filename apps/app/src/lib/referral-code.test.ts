import { describe, expect, it } from "vitest";
import { parseReferralCode } from "./referral-code";

describe("parseReferralCode", () => {
  it("acepta códigos válidos y los normaliza a mayúsculas", () => {
    expect(parseReferralCode("93whtqhh")).toBe("93WHTQHH");
    expect(parseReferralCode(" ABCDEFGH ")).toBe("ABCDEFGH");
  });

  it("rechaza vacíos, largos incorrectos y caracteres ambiguos o inyectados", () => {
    for (const value of [null, undefined, "", "ABC", "ABCDEFGHJ", "ABCDEFG0", "ABCDEFGI", "ABCD;EFG", "ABCD EFG"]) {
      expect(parseReferralCode(value)).toBeNull();
    }
  });
});
