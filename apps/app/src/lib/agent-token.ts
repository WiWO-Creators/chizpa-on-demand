import "server-only";
import { AGENT_TOKEN_AUDIENCE, AGENT_TOKEN_TTL_SECONDS, AppError, type AgentTokenClaims } from "@chizpa/shared";
import { SignJWT } from "jose";
import { env } from "./env";

export interface AgentToken {
  token: string;
  expiresAt: string;
  agentUrl: string;
}

/**
 * Firma el token corto con el que el navegador habla con `apps/agent`.
 * La membresía ya debe estar validada; el agente la vuelve a comprobar.
 * @param claims Usuario, equipo y marca.
 * @param now Momento de emisión (para pruebas).
 * @throws AppError INTERNAL si falta `AGENT_JWT_SECRET`.
 */
export async function signAgentToken(claims: AgentTokenClaims, now = new Date()): Promise<AgentToken> {
  const { AGENT_JWT_SECRET, AGENT_URL } = env();
  if (!AGENT_JWT_SECRET) throw new AppError("INTERNAL", "El agente no está configurado.");
  const issuedAt = Math.floor(now.getTime() / 1000);
  const expiresAt = issuedAt + AGENT_TOKEN_TTL_SECONDS;
  const token = await new SignJWT({ teamId: claims.teamId, brandId: claims.brandId, ...(claims.imp ? { imp: true } : {}) })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.sub)
    .setAudience(AGENT_TOKEN_AUDIENCE)
    .setIssuedAt(issuedAt)
    .setExpirationTime(expiresAt)
    .sign(new TextEncoder().encode(AGENT_JWT_SECRET));
  return { token, expiresAt: new Date(expiresAt * 1000).toISOString(), agentUrl: AGENT_URL };
}
