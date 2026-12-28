import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseLabEvent, parseLabWebhookSecrets, verifyLabSignature } from "./lab-webhook";

const SECRET = "whsec_0123456789abcdef";
const NOW = new Date("2026-12-28T12:00:00Z");
const NOW_S = Math.floor(NOW.getTime() / 1000);
const BODY = JSON.stringify({ eventId: "evt_1", event: "job.succeeded", jobId: "job_1", externalRef: "asset-1", status: "succeeded", chargedMilli: 1200 });

/** Firma como Lab: HMAC-SHA256 hex de `<t>.<cuerpo>` con el secreto completo. */
const sign = (body: string, secret = SECRET, t = NOW_S) => createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
const header = (...v1: string[]) => `t=${NOW_S},${v1.map((v) => `v1=${v}`).join(",")}`;

describe("verifyLabSignature", () => {
  it("acepta una firma válida", () => {
    expect(verifyLabSignature(BODY, header(sign(BODY)), [SECRET], NOW)).toBe(true);
  });

  it("rechaza cabecera ausente, mal formada o sin firmas", () => {
    for (const bad of [null, "", "garbage", `t=${NOW_S}`, "v1=abc", `t=${NOW_S},v1=zz`, `t=x,v1=${sign(BODY)}`]) expect(verifyLabSignature(BODY, bad, [SECRET], NOW)).toBe(false);
  });

  it("rechaza un cuerpo alterado, otro secreto y la lista de secretos vacía", () => {
    expect(verifyLabSignature(`${BODY} `, header(sign(BODY)), [SECRET], NOW)).toBe(false);
    expect(verifyLabSignature(BODY, header(sign(BODY, "whsec_otro")), [SECRET], NOW)).toBe(false);
    expect(verifyLabSignature(BODY, header(sign(BODY)), [], NOW)).toBe(false);
  });

  it("rechaza si la marca firmada no es la de la cabecera", () => {
    expect(verifyLabSignature(BODY, `t=${NOW_S + 1},v1=${sign(BODY)}`, [SECRET], NOW)).toBe(false);
  });

  it("aplica la ventana de repetición en ambos sentidos", () => {
    const old = NOW_S - 301;
    expect(verifyLabSignature(BODY, `t=${old},v1=${sign(BODY, SECRET, old)}`, [SECRET], NOW)).toBe(false);
    const edge = NOW_S - 300;
    expect(verifyLabSignature(BODY, `t=${edge},v1=${sign(BODY, SECRET, edge)}`, [SECRET], NOW)).toBe(true);
    const future = NOW_S + 301;
    expect(verifyLabSignature(BODY, `t=${future},v1=${sign(BODY, SECRET, future)}`, [SECRET], NOW)).toBe(false);
    expect(verifyLabSignature(BODY, `t=${old},v1=${sign(BODY, SECRET, old)}`, [SECRET], NOW, 600)).toBe(true);
  });

  it("durante la rotación basta con que una de las dos firmas coincida", () => {
    const next = "whsec_nuevo";
    expect(verifyLabSignature(BODY, header(sign(BODY, next), sign(BODY)), [SECRET], NOW)).toBe(true);
    expect(verifyLabSignature(BODY, header(sign(BODY, next)), [SECRET, next], NOW)).toBe(true);
    expect(verifyLabSignature(BODY, header(sign(BODY, "x"), sign(BODY, "y")), [SECRET, next], NOW)).toBe(false);
  });
});

describe("parseLabWebhookSecrets", () => {
  it("separa por comas y descarta vacíos", () => {
    expect(parseLabWebhookSecrets(" a , b,, ")).toEqual(["a", "b"]);
    expect(parseLabWebhookSecrets(undefined)).toEqual([]);
    expect(parseLabWebhookSecrets("")).toEqual([]);
  });
});

describe("parseLabEvent", () => {
  it("lee un evento válido", () => {
    expect(parseLabEvent(BODY)).toEqual({ eventId: "evt_1", event: "job.succeeded", jobId: "job_1", externalRef: "asset-1", status: "succeeded", chargedMilli: 1200 });
  });

  it("tolera externalRef y chargedMilli ausentes", () => {
    expect(parseLabEvent(JSON.stringify({ eventId: "e", event: "job.failed", jobId: "j" }))).toMatchObject({ externalRef: null, chargedMilli: 0, status: "" });
  });

  it("descarta JSON roto, formas ajenas y eventos desconocidos", () => {
    for (const bad of ["{x", "null", "[]", "{}", JSON.stringify({ eventId: "e", event: "job.nuevo", jobId: "j" }), JSON.stringify({ eventId: "", event: "job.failed", jobId: "j" }), JSON.stringify({ eventId: "e", event: "job.failed" })]) expect(parseLabEvent(bad)).toBeNull();
  });
});
