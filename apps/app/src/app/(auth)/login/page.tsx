import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { env } from "@/lib/env";
import { getSession } from "@/lib/session";
import { AuthForm } from "../auth-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("auth.login"))("title") };
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next = "/" } = await searchParams;
  if (await getSession()) redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/");
  return <AuthForm mode="login" next={next} googleEnabled={Boolean(env().GOOGLE_CLIENT_ID)} />;
}
