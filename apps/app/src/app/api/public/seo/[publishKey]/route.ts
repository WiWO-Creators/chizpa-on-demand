import { markdownToHtml } from "@chizpa/integrations";
import { publishedArticlesByKey } from "@chizpa/publishing";
import { NextResponse, type NextRequest } from "next/server";
import { errorResponse } from "@/lib/api";
import { db } from "@/lib/db";
import { toArticleView } from "@/lib/seo";

type Params = { publishKey: string };

const KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "public, max-age=60, s-maxage=300",
};

/**
 * Artículos publicados de una conexión `custom`, para que el sitio del cliente
 * los muestre. La clave identifica la conexión; solo expone contenido publicado.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<Params> },
) {
  try {
    const { publishKey } = await context.params;
    const requested = Number(req.nextUrl.searchParams.get("limit"));
    const limit =
      Number.isInteger(requested) && requested > 0
        ? Math.min(requested, MAX_LIMIT)
        : DEFAULT_LIMIT;
    const rows = KEY_PATTERN.test(publishKey)
      ? await publishedArticlesByKey(db, publishKey, limit)
      : null;
    if (!rows) {
      return NextResponse.json(
        { error: { code: "NOT_FOUND", message: "Clave desconocida." } },
        { status: 404, headers: CORS },
      );
    }
    const articles = await Promise.all(
      rows.map(async (row) => {
        const view = await toArticleView(row);
        return {
          title: view.title,
          slug: view.slug,
          metaTitle: view.metaTitle,
          metaDescription: view.metaDescription,
          coverUrl: view.coverUrl,
          publishedAt: view.publishedAt,
          url: view.liveUrl,
          html: markdownToHtml(view.bodyMd),
        };
      }),
    );
    return NextResponse.json({ articles }, { headers: CORS });
  } catch (error) {
    return errorResponse(error);
  }
}
