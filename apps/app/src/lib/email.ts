import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { Resend } from "resend";
import { env } from "./env";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

let client: Resend | undefined;
let smtp: Transporter | undefined;

/**
 * Envía un correo transaccional por SMTP propio (`SMTP_URL`) o con Resend
 * (`RESEND_API_KEY`); SMTP tiene prioridad. Sin ninguno (desarrollo local)
 * escribe el destinatario y el texto en la salida del servidor para poder
 * seguir enlaces de acceso e invitaciones.
 * @param message Destinatario, asunto y cuerpo.
 * @throws Error si el transporte rechaza el envío o, en producción, si no hay transporte.
 */
export async function sendEmail(message: EmailMessage): Promise<void> {
  const { RESEND_API_KEY, SMTP_URL, EMAIL_FROM } = env();
  if (SMTP_URL) {
    smtp ??= nodemailer.createTransport(SMTP_URL);
    await smtp.sendMail({ from: EMAIL_FROM, ...message });
    return;
  }
  if (!RESEND_API_KEY) {
    if (process.env.NODE_ENV === "production") throw new Error("Falta SMTP_URL o RESEND_API_KEY.");
    console.info(`[email:dev] para=${message.to} asunto="${message.subject}"\n${message.text}`);
    return;
  }
  client ??= new Resend(RESEND_API_KEY);
  const { error } = await client.emails.send({ from: EMAIL_FROM, ...message });
  if (error) throw new Error(`Resend: ${error.message}`);
}

/**
 * Escapa texto para interpolarlo en HTML de correo.
 * @param value Texto sin escapar.
 * @returns Texto seguro para HTML.
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/**
 * Colores del correo. Los clientes de correo no soportan variables CSS, así que
 * se repiten aquí los valores de packages/ui/tokens.css (cream, ink, paper, purple).
 */
const EMAIL_COLORS = {
  cream: "#f7f4ee",
  ink: "#19131f",
  paper: "#fffdfa",
  purple: "#5a16c8",
} as const;

/**
 * Plantilla HTML mínima de marca con un botón de acción.
 * @param title Título del correo.
 * @param body Párrafo explicativo.
 * @param cta Texto del botón.
 * @param url Destino del botón.
 * @returns HTML del correo.
 */
export function actionEmailHtml(title: string, body: string, cta: string, url: string): string {
  return `<!doctype html><html><body style="margin:0;background:${EMAIL_COLORS.cream};font-family:Arial,sans-serif;color:${EMAIL_COLORS.ink}">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:40px 16px">
<table width="480" cellpadding="0" cellspacing="0" style="background:${EMAIL_COLORS.paper};border-radius:24px;padding:32px">
<tr><td style="font-size:24px;font-weight:bold;color:${EMAIL_COLORS.purple}">${escapeHtml(title)}</td></tr>
<tr><td style="padding:16px 0 24px;font-size:16px;line-height:1.5">${escapeHtml(body)}</td></tr>
<tr><td><a href="${escapeHtml(url)}" style="display:inline-block;background:${EMAIL_COLORS.purple};color:#fff;padding:12px 24px;border-radius:999px;text-decoration:none;font-weight:bold">${escapeHtml(cta)}</a></td></tr>
</table></td></tr></table></body></html>`;
}
