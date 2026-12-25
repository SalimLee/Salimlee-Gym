/**
 * Einmalige Einrichtung der paywise-Anbindung (Sandbox oder Produktion, je nach Schlüssel).
 *
 *   PAYWISE_API_KEY=pw_sbx_… node scripts/paywise-setup.mjs            # nur Verbindung prüfen
 *   PAYWISE_API_KEY=pw_sbx_… node scripts/paywise-setup.mjs --webhook  # zusätzlich Webhook anlegen
 *
 * 1. GET /v2/info/ zeigt Firma, Umgebung und Rechte des Schlüssels. Nötig: case:orders:write,
 *    case:payments:write, case:mandates:read (oder *).
 * 2. --webhook legt den Webhook auf https://www.salimlee-gym.de/api/paywise/webhook an. Das Secret
 *    zeigt paywise genau EINMAL: sofort als PAYWISE_WEBHOOK_SECRET in Vercel eintragen und neu deployen.
 *    Danach optional: POST /v2/webhooks/{id}/test/ schickt ein Testereignis.
 */
import { randomUUID } from "node:crypto";

const key = process.env.PAYWISE_API_KEY || process.env.PAYWISE_SANDBOX_KEY;
if (!key) {
  console.error("PAYWISE_API_KEY oder PAYWISE_SANDBOX_KEY fehlt.");
  process.exit(1);
}
const base =
  process.env.PAYWISE_API_URL ||
  (key.startsWith("pw_sbx_") || !process.env.PAYWISE_API_KEY
    ? "https://api-sandbox.paywise.de"
    : "https://api.paywise.de");
const url =
  process.env.WEBHOOK_URL || "https://www.salimlee-gym.de/api/paywise/webhook";

async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: "application/json",
      ...(body
        ? {
            "Content-Type": "application/json",
            "Idempotency-Key": randomUUID(),
          }
        : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok)
    throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

const info = await call("GET", "/v2/info/");
console.log(
  `Verbunden: ${info.environment}, Firma ${info.company}, Schlüssel „${info.token_name ?? "—"}"`,
);
console.log(`Rechte: ${info.scopes.join(", ")}`);
const need = ["case:orders:write", "case:payments:write", "case:mandates:read"];
const missing = info.scopes.includes("*")
  ? []
  : need.filter((s) => !info.scopes.includes(s));
if (missing.length)
  console.warn(
    `Es fehlen Rechte: ${missing.join(", ")} — neuen Schlüssel anlegen.`,
  );

if (process.argv.includes("--webhook")) {
  const hook = await call("POST", "/v2/webhooks/", {
    url,
    description: "Salim Lee Gym Dashboard",
    events: [
      "order.submitted",
      "order.accepted",
      "order.rejected",
      "order.withdrawn",
      "order.expired",
      "mandate.created",
      "mandate.state.changed",
      "mandate.balance_updated",
      "request_to_client.created",
      "statement.published",
      "single_mandate_statement.published",
    ],
  });
  console.log(`\nWebhook ${hook.id} angelegt für ${url}`);
  console.log(
    "PAYWISE_WEBHOOK_SECRET (nur jetzt sichtbar, direkt in Vercel eintragen):",
  );
  console.log(hook.secret_key);
}
