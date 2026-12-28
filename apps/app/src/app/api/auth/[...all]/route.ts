import { toNextJsHandler } from "better-auth/next-js";
import type { NextRequest } from "next/server";
import { AppError } from "@chizpa/shared";
import { errorResponse } from "@/lib/api";
import { auth } from "@/lib/auth";
import { blockedWhileImpersonating } from "@/lib/impersonation-policy";
import { getSession } from "@/lib/session";

const handler = toNextJsHandler(auth);

export const { GET } = handler;

/** Better Auth, salvo las acciones de cuenta vetadas durante una impersonación. */
export async function POST(req: NextRequest) {
  if (blockedWhileImpersonating("POST", req.nextUrl.pathname) && (await getSession())?.session.impersonatedBy) {
    return errorResponse(new AppError("FORBIDDEN", "No disponible mientras ves la cuenta de otra persona."));
  }
  return handler.POST(req);
}
