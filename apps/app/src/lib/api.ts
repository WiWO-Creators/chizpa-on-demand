import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { AppError, toErrorResponse } from "@chizpa/shared";
import type { Session } from "./auth";
import { requireWritableForTarget } from "./billing/write-guard";
import { mutationNeedsWritableTeam, writeTargetOf } from "./billing/write-policy";
import { blockedWhileImpersonating } from "./impersonation-policy";
import { requireApiSession } from "./session";

type RouteContext<P> = { params: Promise<P> };

export interface HandlerArgs<P> {
  req: NextRequest;
  params: P;
  session: Session;
}

/**
 * Envuelve un route handler autenticado: exige sesión, bloquea las mutaciones
 * de un equipo en solo lectura (SUBSCRIPTION_READ_ONLY, ver `billing/write-policy`),
 * serializa el resultado como JSON y convierte errores en `{ error: { code, message } }`.
 * @param fn Lógica del endpoint; puede devolver un Response propio.
 * @returns Handler compatible con Next.
 */
export function authed<P = Record<string, never>>(fn: (args: HandlerArgs<P>) => Promise<unknown>) {
  return async (req: NextRequest, context: RouteContext<P>) => {
    try {
      const session = await requireApiSession();
      if (session.session.impersonatedBy && blockedWhileImpersonating(req.method, req.nextUrl.pathname)) {
        throw new AppError("FORBIDDEN", "No disponible mientras ves la cuenta de otra persona.");
      }
      const params = await context.params;
      if (mutationNeedsWritableTeam(req.method, req.nextUrl.pathname)) {
        await requireWritableForTarget(session, writeTargetOf((params ?? {}) as Record<string, unknown>));
      }
      const result = await fn({ req, params, session });
      if (result instanceof Response) return result;
      return NextResponse.json(result ?? { ok: true });
    } catch (error) {
      return errorResponse(error);
    }
  };
}

/**
 * Respuesta de error estándar; registra los errores no controlados.
 * @param error Error capturado.
 */
export function errorResponse(error: unknown): NextResponse {
  if (!(error instanceof AppError)) console.error(error);
  const { status, body } = toErrorResponse(error);
  return NextResponse.json(body, { status });
}

/**
 * Valida el cuerpo JSON con un esquema zod.
 * @param req Petición.
 * @param schema Esquema esperado.
 * @returns Datos validados.
 * @throws AppError VALIDATION con los problemas encontrados.
 */
export async function parseBody<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T>> {
  const raw: unknown = await req.json().catch(() => {
    throw new AppError("VALIDATION", "El cuerpo debe ser JSON válido.");
  });
  return parseWith(schema, raw);
}

/**
 * Valida un valor arbitrario con zod.
 * @param schema Esquema esperado.
 * @param value Valor de entrada.
 * @throws AppError VALIDATION con los problemas por campo.
 */
export function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
    throw new AppError("VALIDATION", "Datos inválidos.", details);
  }
  return parsed.data;
}
