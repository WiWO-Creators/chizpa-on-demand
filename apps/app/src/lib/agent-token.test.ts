import { decodeJwt } from "jose";
import { describe, expect, it, vi } from "vitest";

vi.mock("./env", () => ({ env: () => ({ AGENT_JWT_SECRET: "s".repeat(40), AGENT_URL: "http://agent.test" }) }));

const { signAgentToken } = await import("./agent-token");
const claims = { sub: "u1", teamId: "t1", brandId: "8c9f3a1e-6b7d-4c2a-9d11-0f5e4a3b2c10" };

describe("signAgentToken", () => {
  it("marca `imp` solo cuando el staff impersona", async () => {
    expect(decodeJwt((await signAgentToken({ ...claims, imp: true })).token).imp).toBe(true);
    expect(decodeJwt((await signAgentToken({ ...claims, imp: false })).token)).not.toHaveProperty("imp");
    expect(decodeJwt((await signAgentToken(claims)).token)).not.toHaveProperty("imp");
  });
});
