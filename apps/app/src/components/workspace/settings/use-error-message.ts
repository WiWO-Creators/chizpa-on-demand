"use client";
import { AppError } from "@chizpa/shared";
import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { ApiError } from "@/lib/api-client";

const KNOWN_CODES = [
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "VALIDATION",
  "QUOTA_EXCEEDED",
  "SUBSCRIPTION_READ_ONLY",
  "CREDITS_INSUFFICIENT",
  "RATE_LIMITED",
  "ACCOUNT_REQUIRED",
  "SCHEDULE_IN_PAST",
  "CONFLICT",
  "PROVIDER_FAILED",
  "INTERNAL",
] as const;
type KnownCode = (typeof KNOWN_CODES)[number];

/**
 * Traduce errores de la API (o de Better Auth) a un mensaje para el usuario.
 * @returns Función que recibe el error o un código.
 */
export function useErrorMessage() {
  const t = useTranslations("errors");
  return useCallback(
    (error: unknown) => {
      const code =
        error instanceof ApiError || error instanceof AppError
          ? error.code
          : typeof error === "string"
            ? error
            : "INTERNAL";
      return t(
        (KNOWN_CODES as readonly string[]).includes(code)
          ? (code as KnownCode)
          : "INTERNAL",
      );
    },
    [t],
  );
}
