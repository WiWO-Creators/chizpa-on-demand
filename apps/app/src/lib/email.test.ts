import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMail = vi.fn().mockResolvedValue({});
const createTransport = vi.fn(() => ({ sendMail }));
vi.mock("server-only", () => ({}));
vi.mock("nodemailer", () => ({ default: { createTransport } }));

const message = { to: "a@b.cl", subject: "Hola", text: "t", html: "<p>t</p>" };

describe("sendEmail por SMTP", () => {
  beforeEach(() => {
    vi.resetModules();
    sendMail.mockClear();
    createTransport.mockClear();
    vi.stubEnv("DATABASE_URL", "postgres://x:y@127.0.0.1:5432/z");
    vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(32));
  });

  it("usa SMTP_URL con el remitente configurado", async () => {
    vi.stubEnv("SMTP_URL", "smtp://127.0.0.1:25");
    vi.stubEnv("EMAIL_FROM", "Chizpa <hola@wiwo.link>");
    const { sendEmail } = await import("./email");
    await sendEmail(message);
    expect(createTransport).toHaveBeenCalledWith("smtp://127.0.0.1:25");
    expect(sendMail).toHaveBeenCalledWith({ from: "Chizpa <hola@wiwo.link>", ...message });
  });

  it("propaga el error del servidor SMTP", async () => {
    vi.stubEnv("SMTP_URL", "smtp://127.0.0.1:25");
    sendMail.mockRejectedValueOnce(new Error("550 rechazado"));
    const { sendEmail } = await import("./email");
    await expect(sendEmail(message)).rejects.toThrow("550 rechazado");
  });
});
