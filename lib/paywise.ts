/**
 * Schlanker Client für die paywise Case Management API v2 (fetch, Bearer, Idempotency-Key).
 * Ohne PAYWISE_API_KEY ist die Integration aus: paywiseConfig() liefert null, nichts wird gesendet.
 *
 * Env: PAYWISE_API_KEY oder PAYWISE_SANDBOX_KEY (Sandbox, pw_sbx_…), optional PAYWISE_API_URL,
 *      PAYWISE_WEBHOOK_SECRET (Webhook-Signatur), PAYWISE_AUTO_HANDOVER=true (Vollautomatik).
 */

import { createHmac, timingSafeEqual } from 'node:crypto'

const SANDBOX_URL = "https://api-sandbox.paywise.de";
const PRODUCTION_URL = "https://api.paywise.de";

export interface PaywiseConfig {
  apiKey: string;
  baseUrl: string;
  environment: "sandbox" | "production";
}

export function paywiseConfig(): PaywiseConfig | null {
  // PAYWISE_API_KEY (Produktion) hat Vorrang; PAYWISE_SANDBOX_KEY für den Testbetrieb.
  const live = process.env.PAYWISE_API_KEY?.trim();
  const apiKey = live || process.env.PAYWISE_SANDBOX_KEY?.trim();
  if (!apiKey) return null;
  const sandbox = !live || apiKey.startsWith("pw_sbx_");
  return {
    apiKey,
    baseUrl: (
      process.env.PAYWISE_API_URL?.trim() ||
      (sandbox ? SANDBOX_URL : PRODUCTION_URL)
    ).replace(/\/$/, ""),
    environment: sandbox ? "sandbox" : "production",
  };
}

export class PaywiseError extends Error {
  constructor(
    public status: number,
    public body: unknown,
    message: string,
  ) {
    super(message);
    this.name = "PaywiseError";
  }
}

/** Ein Aufruf. `idempotencyKey` bei allen anlegenden Aufrufen — Wiederholungen erzeugen dann nichts doppelt. */
export async function paywiseRequest<T>(
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  opts: {
    body?: unknown;
    idempotencyKey?: string;
    config?: PaywiseConfig;
  } = {},
): Promise<T> {
  const config = opts.config ?? paywiseConfig();
  if (!config)
    throw new PaywiseError(
      0,
      null,
      "paywise ist nicht eingerichtet (PAYWISE_API_KEY / PAYWISE_SANDBOX_KEY fehlt)",
    );
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.apiKey}`,
    Accept: "application/json",
  };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;

  const res = await fetch(`${config.baseUrl}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    cache: "no-store",
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  if (!res.ok) {
    const detail = json as {
      detail?: string;
      title?: string;
      message?: string;
    } | null;
    throw new PaywiseError(
      res.status,
      json,
      `paywise ${method} ${path}: ${res.status} ${detail?.detail || detail?.title || detail?.message || ""}`.trim(),
    );
  }
  return json as T;
}

/**
 * Webhook-Signatur prüfen: HMAC-SHA256 über `<webhook-id>.<webhook-timestamp>.<roher Body>` mit dem
 * Secret als UTF-8 (nicht base64-dekodiert), Base64, Präfix `v1,`. Während einer Rotation stehen
 * mehrere Signaturen im Header (Leerzeichen-getrennt) — eine passende genügt.
 */
export function verifyWebhookSignature(p: {
  id: string | null
  timestamp: string | null
  signature: string | null
  body: string
  secrets: string[]
  nowSeconds?: number
  toleranceSeconds?: number
}): boolean {
  if (!p.id || !p.timestamp || !p.signature || !p.secrets.length) return false
  const ts = Number(p.timestamp)
  const now = p.nowSeconds ?? Math.floor(Date.now() / 1000)
  if (!Number.isFinite(ts) || Math.abs(now - ts) > (p.toleranceSeconds ?? 300)) return false
  const signed = `${p.id}.${p.timestamp}.${p.body}`
  const given = p.signature.split(' ').map(s => s.trim()).filter(s => s.startsWith('v1,')).map(s => Buffer.from(s.slice(3), 'base64'))
  return p.secrets.some(secret => {
    const expected = createHmac('sha256', secret).update(signed, 'utf8').digest()
    return given.some(g => g.length === expected.length && timingSafeEqual(g, expected))
  })
}
