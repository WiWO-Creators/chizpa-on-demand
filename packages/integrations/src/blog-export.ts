/**
 * Exportes descargables de un artículo de blog: HTML completo y DOCX, ambos
 * desde el Markdown guardado.
 */
import {
  Document,
  ExternalHyperlink,
  HeadingLevel,
  Packer,
  Paragraph,
  type ParagraphChild,
  TextRun,
} from "docx";
import { Lexer, type Token, type Tokens } from "marked";
import { markdownToHtml } from "./blog";

/** Formato de texto heredado por los fragmentos anidados. */
interface InlineStyle {
  bold?: boolean;
  italics?: boolean;
  strike?: boolean;
  code?: boolean;
}

const HEADINGS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
] as const;

/** Solo enlaces http(s) y mailto llegan al documento. */
const SAFE_LINK = /^(https?:|mailto:)/i;

/** Escapa texto para insertarlo en HTML. */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/**
 * Documento HTML autónomo con estilos de lectura.
 * @param title Título del artículo.
 * @param bodyMd Cuerpo en Markdown.
 */
export function blogHtmlDocument(title: string, bodyMd: string): string {
  const safeTitle = escapeHtml(title);
  return [
    "<!doctype html>",
    '<html lang="es"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${safeTitle}</title>`,
    "<style>body{font-family:Georgia,serif;line-height:1.65;max-width:42rem;margin:3rem auto;padding:0 1.25rem;color:#1a1a1a}h1,h2,h3{font-family:system-ui,sans-serif;line-height:1.2}img{max-width:100%}blockquote{border-left:3px solid #ccc;margin:0;padding-left:1rem;color:#555}code{background:#f3f3f3;padding:0 .25rem}</style>",
    "</head><body><article>",
    `<h1>${safeTitle}</h1>`,
    markdownToHtml(bodyMd),
    "</article></body></html>",
  ].join("\n");
}

/**
 * Fragmentos en línea (negrita, cursiva, enlaces, código) como runs de Word.
 * @param tokens Tokens en línea de marked.
 * @param style Formato heredado.
 */
function inlineRuns(tokens: Token[] | undefined, style: InlineStyle = {}): ParagraphChild[] {
  return (tokens ?? []).flatMap((token): ParagraphChild[] => {
    switch (token.type) {
      case "strong":
        return inlineRuns((token as Tokens.Strong).tokens, { ...style, bold: true });
      case "em":
        return inlineRuns((token as Tokens.Em).tokens, { ...style, italics: true });
      case "del":
        return inlineRuns((token as Tokens.Del).tokens, { ...style, strike: true });
      case "codespan":
        return [textRun((token as Tokens.Codespan).text, { ...style, code: true })];
      case "br":
        return [new TextRun({ text: "", break: 1 })];
      case "link":
        return [linkRun(token as Tokens.Link, style)];
      case "image":
        return [textRun((token as Tokens.Image).text, { ...style, italics: true })];
      case "text": {
        const text = token as Tokens.Text;
        return text.tokens?.length ? inlineRuns(text.tokens, style) : [textRun(text.text, style)];
      }
      default:
        return "text" in token && typeof token.text === "string" ? [textRun(token.text, style)] : [];
    }
  });
}

/** Run de texto con el formato indicado. */
function textRun(text: string, style: InlineStyle): TextRun {
  return new TextRun({
    text,
    bold: style.bold,
    italics: style.italics,
    strike: style.strike,
    font: style.code ? "Courier New" : undefined,
  });
}

/** Enlace externo; si el destino no es seguro queda como texto. */
function linkRun(token: Tokens.Link, style: InlineStyle): ParagraphChild {
  if (!SAFE_LINK.test(token.href)) return textRun(token.text, style);
  return new ExternalHyperlink({
    link: token.href,
    children: [new TextRun({ text: token.text, style: "Hyperlink", bold: style.bold, italics: style.italics })],
  });
}

/**
 * Bloques de Markdown como párrafos de Word.
 * @param tokens Tokens de bloque.
 * @param level Nivel de anidación de listas.
 * @param quoted Si los párrafos van dentro de una cita (sangría y cursiva).
 */
function blockParagraphs(tokens: Token[], level = 0, quoted = false): Paragraph[] {
  return tokens.flatMap((token): Paragraph[] => {
    switch (token.type) {
      case "heading": {
        const heading = token as Tokens.Heading;
        return [new Paragraph({ heading: HEADINGS[Math.min(heading.depth, 6) - 1], children: inlineRuns(heading.tokens) })];
      }
      case "paragraph":
        return [
          new Paragraph({
            indent: quoted ? { left: 720 } : undefined,
            children: inlineRuns((token as Tokens.Paragraph).tokens, { italics: quoted }),
          }),
        ];
      case "list":
        return listParagraphs(token as Tokens.List, level);
      case "blockquote":
        return blockParagraphs((token as Tokens.Blockquote).tokens, level, true);
      case "code":
        return (token as Tokens.Code).text
          .split("\n")
          .map((line) => new Paragraph({ children: [textRun(line, { code: true })] }));
      case "table":
        return tableParagraphs(token as Tokens.Table);
      case "hr":
        return [new Paragraph({ thematicBreak: true })];
      default:
        return [];
    }
  });
}

/** Elementos de una lista con viñetas; las numeradas llevan su número. */
function listParagraphs(list: Tokens.List, level: number): Paragraph[] {
  const start = typeof list.start === "number" ? list.start : 1;
  return list.items.flatMap((item, index) => {
    const [first, ...rest] = item.tokens;
    const prefix = list.ordered ? [new TextRun(`${start + index}. `)] : [];
    const head =
      first && (first.type === "text" || first.type === "paragraph")
        ? new Paragraph({
            bullet: list.ordered ? undefined : { level: Math.min(level, 8) },
            indent: list.ordered ? { left: 360 * (level + 1) } : undefined,
            children: [...prefix, ...inlineRuns((first as Tokens.Text).tokens ?? [first])],
          })
        : null;
    const nested = blockParagraphs(head ? rest : item.tokens, level + 1);
    return head ? [head, ...nested] : nested;
  });
}

/** Tabla como filas de texto separadas por barras. */
function tableParagraphs(table: Tokens.Table): Paragraph[] {
  const row = (cells: Tokens.TableCell[], bold: boolean) =>
    new Paragraph({
      children: cells.flatMap((cell, index) => [
        ...(index ? [new TextRun(" | ")] : []),
        ...inlineRuns(cell.tokens, { bold }),
      ]),
    });
  return [row(table.header, true), ...table.rows.map((cells) => row(cells, false))];
}

/**
 * Documento de Word con el título y el cuerpo del artículo.
 * @param title Título del artículo.
 * @param bodyMd Cuerpo en Markdown.
 * @returns Bytes del `.docx`.
 */
export async function blogDocx(title: string, bodyMd: string): Promise<Uint8Array> {
  const document = new Document({
    title,
    sections: [
      {
        children: [
          new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(title)] }),
          ...blockParagraphs(new Lexer({ gfm: true }).lex(bodyMd)),
        ],
      },
    ],
  });
  return new Uint8Array(await Packer.toArrayBuffer(document));
}
