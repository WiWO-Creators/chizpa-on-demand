import { NextResponse } from "next/server";
import { z } from "zod";
import { authed, parseWith } from "@/lib/api";
import { assetDownload, assetForUser, BLOG_FORMATS } from "@/lib/library";

type Params = { assetId: string };

const querySchema = z.object({ format: z.enum(BLOG_FORMATS).default("md") });

/** Descarga: redirige a la URL firmada o entrega el contenido como adjunto. */
export const GET = authed<Params>(async ({ req, params, session }) => {
  const { format } = parseWith(querySchema, Object.fromEntries(req.nextUrl.searchParams));
  const download = await assetDownload(await assetForUser(session.user.id, params.assetId), format);
  if (download.kind === "redirect") return NextResponse.redirect(download.url, 302);
  return new Response(download.body, {
    headers: {
      "Content-Type": download.contentType,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(download.fileName)}`,
      "Cache-Control": "private, no-store",
    },
  });
});
