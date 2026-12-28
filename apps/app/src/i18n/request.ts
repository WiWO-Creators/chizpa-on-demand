import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { localeCookie, resolveLocale } from "./config";
import { loadMessages } from "./messages";

/** Idioma por cookie (`NEXT_LOCALE`) y, si no hay, por `Accept-Language`. */
export default getRequestConfig(async () => {
  const cookieLocale = (await cookies()).get(localeCookie)?.value;
  const locale = resolveLocale(cookieLocale ?? (await headers()).get("accept-language"));
  return { locale, messages: await loadMessages(locale) };
});
