/**
 * Reine Abrechnungsregeln ohne Stripe-Client — läuft im Browser, auf dem Server und im Test.
 */

/**
 * Stripe-ID des Abos einer Rechnung (oder eines Rechnungspostens).
 *
 * Ab API-Version 2025-03-31 (basil) liegt sie unter `parent.subscription_details`. Das alte
 * Top-Level-Feld `subscription` fehlt im Webhook-Payload, weil der Endpoint auf
 * 2026-03-25.dahlia läuft. Wer nur `invoice.subscription` liest, bekommt immer null — daran
 * sind Servicepauschale und Mahngebühr bis Dezember 2026 komplett gescheitert.
 */
export function invoiceSubscriptionId(invoice: unknown): string | null {
  type Ref = string | { id?: string } | null | undefined;
  const inv = invoice as {
    parent?: { subscription_details?: { subscription?: Ref } | null } | null;
    subscription?: Ref;
  };
  const ref =
    inv.parent?.subscription_details?.subscription ?? inv.subscription;
  return typeof ref === "string" ? ref : (ref?.id ?? null);
}

const DAY = 86_400_000;
const ultimo = (year: number, month: number) =>
  new Date(Date.UTC(year, month + 1, 0));

/**
 * Letzter Mitgliedstag bei einer regulären Kündigung (YYYY-MM-DD).
 *
 * Vertrag §2/§3: Nach der Mindestlaufzeit verlängert sich die Mitgliedschaft monatlich,
 * Kündigungsfrist 14 Tage zum Monatsende. Während der Mindestlaufzeit frühestens zu deren
 * Ende. `bindungBis` ist `subscriptions.end_date` = Start + Laufzeit, die Bindung läuft also
 * bis einschließlich zum Vortag.
 */
export function kuendigungZum(heute: Date, bindungBis?: string | null): string {
  const tag = Date.UTC(heute.getFullYear(), heute.getMonth(), heute.getDate());
  let ende = ultimo(heute.getFullYear(), heute.getMonth());
  if (ende.getTime() - tag < 14 * DAY)
    ende = ultimo(heute.getFullYear(), heute.getMonth() + 1);

  if (bindungBis) {
    const letzterBindungstag = new Date(
      Date.parse(`${bindungBis.slice(0, 10)}T00:00:00Z`) - DAY,
    );
    const bindungsUltimo = ultimo(
      letzterBindungstag.getUTCFullYear(),
      letzterBindungstag.getUTCMonth(),
    );
    if (bindungsUltimo > ende) ende = bindungsUltimo;
  }
  return ende.toISOString().slice(0, 10);
}

/** Stripe-`cancel_at` für einen letzten Mitgliedstag: der 1. des Folgemonats, 00:00 UTC — das Periodenende. */
export function cancelAtFuer(letzterTag: string): number {
  return Math.floor((Date.parse(`${letzterTag}T00:00:00Z`) + DAY) / 1000);
}

/**
 * Wie viele Servicepauschalen ein Abo bis heute schuldet: eine je volle 6 Kalendermonate seit
 * Abo-Start (Monat 6, 12, 18 …) — dieselbe Zählung, mit der die Pauschale auf die Rechnung kommt.
 */
export function serviceFeeCyclesDue(startUnix: number, heute: Date, intervalMonths = 6): number {
  const start = new Date(startUnix * 1000)
  const months =
    (heute.getUTCFullYear() - start.getUTCFullYear()) * 12 + (heute.getUTCMonth() - start.getUTCMonth())
  return months > 0 ? Math.floor(months / intervalMonths) : 0
}

/**
 * Nächste Mahnstufe eines Kunden. Höchstens eine Mail pro 7 Tage, drei Stufen
 * (Erinnerung → Mahnung → letzte Mahnung), danach entscheidet der Coach über Inkasso.
 */
export function naechsteMahnstufe(
  stufe: number,
  zuletzt: string | null | undefined,
  heute: Date,
): { senden: boolean; stufe: number } {
  if (stufe >= 3) return { senden: false, stufe }
  if (zuletzt && heute.getTime() - Date.parse(`${zuletzt}T00:00:00Z`) < 7 * DAY) return { senden: false, stufe }
  return { senden: true, stufe: stufe + 1 }
}
