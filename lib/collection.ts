/**
 * Inkasso (paywise): reine Regeln — wann ein Fall übergabereif ist, was an Stammdaten fehlt und wie
 * unsere Daten auf paywise abgebildet werden. Kein I/O, damit alles testbar bleibt.
 */
import { isMinor } from "./stammdaten";

const DAY = 86_400_000;
/** Frist nach der letzten Mahnung (Stufe 3), bevor übergeben wird. */
export const HANDOVER_GRACE_DAYS = 7;

export interface StammdatenMember {
  name: string;
  email?: string | null;
  phone?: string | null;
  street?: string | null;
  postal_code?: string | null;
  city?: string | null;
  country?: string | null;
  birth_date?: string | null;
  guardian_first_name?: string | null;
  guardian_last_name?: string | null;
  guardian_street?: string | null;
  guardian_postal_code?: string | null;
  guardian_city?: string | null;
}

/** „Anna Maria Muster" → Vorname „Anna Maria", Nachname „Muster". */
export function splitName(name: string): {
  firstName: string;
  lastName: string;
} {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return { firstName: parts[0] || "", lastName: "" };
  return {
    firstName: parts.slice(0, -1).join(" "),
    lastName: parts[parts.length - 1],
  };
}

/** Ab wann ein Kunde nach der letzten Mahnung übergeben werden darf (YYYY-MM-DD) — null ohne Stufe 3. */
export function handoverReadyOn(
  level: number,
  lastSent: string | null | undefined,
): string | null {
  if (level < 3 || !lastSent || !/^\d{4}-\d{2}-\d{2}$/.test(lastSent))
    return null;
  return new Date(
    Date.parse(`${lastSent}T00:00:00Z`) + HANDOVER_GRACE_DAYS * DAY,
  )
    .toISOString()
    .slice(0, 10);
}

/** War das Mitglied bei Vertragsabschluss minderjährig? Dann haften die Erziehungsberechtigten mit. */
export function wasMinorAtContract(
  m: StammdatenMember,
  contractDate: string | null | undefined,
): boolean {
  return !!contractDate && isMinor(m.birth_date, contractDate.slice(0, 10));
}

/** Was paywise braucht und fehlt — leer heißt übergabefähig. Lieber nachfragen als raten. */
export function missingForHandover(
  m: StammdatenMember,
  contractDate: string | null | undefined,
): string[] {
  const { firstName, lastName } = splitName(m.name || "");
  const missing: string[] = [];
  if (!firstName || !lastName) missing.push("Vor- und Nachname");
  if (!m.street?.trim()) missing.push("Straße");
  if (!/^\d{5}$/.test(m.postal_code || "")) missing.push("PLZ");
  if (!m.city?.trim()) missing.push("Ort");
  if (!m.birth_date) missing.push("Geburtsdatum");
  if (!contractDate) missing.push("Vertragsdatum");
  if (
    wasMinorAtContract(m, contractDate) &&
    (!m.guardian_first_name?.trim() || !m.guardian_last_name?.trim())
  ) {
    missing.push("Erziehungsberechtigte/r");
  }
  return missing;
}

export interface InvoiceLike {
  id?: string;
  number?: string | null;
  created: number;
  description?: string | null;
  billing_reason?: string | null;
  lines?: { data: { period?: { start?: number } | null }[] };
}

/** „Beitrag November 2026" für Abo-Rechnungen, sonst Beschreibung bzw. Rechnungsnummer. */
export function invoiceLabel(inv: InvoiceLike): string {
  const start = inv.lines?.data[0]?.period?.start;
  if (inv.billing_reason?.startsWith("subscription") && start) {
    return `Beitrag ${new Date(start * 1000).toLocaleDateString("de-DE", { month: "long", year: "numeric", timeZone: "Europe/Berlin" })}`;
  }
  return inv.description || `Rechnung ${inv.number || inv.id}`;
}

// ── Abbildung auf paywise (Case Management API v2) ───────────────────────────

export interface Money { currency: 'EUR'; value: string }
/** paywise rechnet in Dezimal-Strings, nie in Cent oder Zahlen. */
export const money = (cents: number): Money => ({ currency: 'EUR', value: (cents / 100).toFixed(2) })

/** Kalendertag in Berlin (YYYY-MM-DD) zu einem Unix-Zeitstempel. */
export function berlinDate(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' })
}
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

/** Deutsche Rufnummer → E.164 (+49…); null, wenn sie nicht eindeutig ist. */
export function phoneE164(phone: string | null | undefined): string | null {
  const digits = (phone || '').replace(/[^\d+]/g, '')
  const e164 = digits.startsWith('+') ? digits : digits.startsWith('00') ? `+${digits.slice(2)}` : digits.startsWith('0') ? `+49${digits.slice(1)}` : ''
  return /^\+[1-9]\d{7,14}$/.test(e164) ? e164 : null
}

/** Schuldner (Verbraucher). `guardian`: die/der mithaftende Erziehungsberechtigte. */
export function debtorPayload(m: StammdatenMember & { id: string }, role: 'member' | 'guardian') {
  const address = (street?: string | null, postal?: string | null, city?: string | null) => ({
    street: street!.trim(), postal_code: postal!.trim(), city: city!.trim(), country: m.country || 'DE', primary: true,
  })
  if (role === 'guardian') {
    const own = m.guardian_street?.trim() && m.guardian_postal_code?.trim() && m.guardian_city?.trim()
    return {
      acting_as: 'consumer' as const,
      your_reference: `guardian:${m.id}`,
      person: { first_name: m.guardian_first_name!.trim(), last_name: m.guardian_last_name!.trim() },
      addresses: [own ? address(m.guardian_street, m.guardian_postal_code, m.guardian_city) : address(m.street, m.postal_code, m.city)],
    }
  }
  const { firstName, lastName } = splitName(m.name)
  const phone = phoneE164(m.phone)
  return {
    acting_as: 'consumer' as const,
    your_reference: `member:${m.id}`,
    person: { first_name: firstName, last_name: lastName, birth_date: m.birth_date || null },
    addresses: [address(m.street, m.postal_code, m.city)],
    communication_channels: [
      ...(m.email ? [{ type: 'email' as const, value: m.email.trim() }] : []),
      ...(phone ? [{ type: (phone.startsWith('+491') ? 'mobile_phone' : 'phone') as 'mobile_phone' | 'phone', value: phone }] : []),
    ],
  }
}

export interface ClaimInvoice {
  id: string
  number: string | null
  created: number
  effective_at?: number | null
  due_date?: number | null
  amount_remaining: number
  description?: string | null
  billing_reason?: string | null
  lines?: { data: { amount: number; metadata?: Record<string, string> | null; period?: { start?: number } | null }[] }
}
export interface ClaimDocument { type: 'invoice' | 'reminder' | 'other'; filename: string; base64: string }
export interface DunningEventLike { level: number; sent_at: string; deadline: string; invoice_ids: string[] }

/**
 * Eine Forderung je Rechnung. Mahngebühren (eigene Rechnungsposten) gehen als `reminder_fee`,
 * der Rest ist Hauptforderung (H22 Mitgliedsbeitrag).
 * ponytail: Hauptforderung = offener Rest; Teilzahlungen vor der Übergabe kommen bei SEPA-Abos praktisch
 * nicht vor. Wenn doch: Originalbetrag + payments[] mit Datum aus Stripe übergeben.
 */
export function claimPayload(
  inv: ClaimInvoice,
  ctx: { contractDate: string; contractDescription: string; dunning: DunningEventLike[]; documents: ClaimDocument[] },
) {
  const documentDate = berlinDate(inv.effective_at || inv.created)
  const dueDate = inv.due_date ? berlinDate(inv.due_date) : documentDate // „monatlich im Voraus fällig"
  const feeCents = (inv.lines?.data || []).filter(l => l.metadata?.type === 'dunning_fee').reduce((s, l) => s + l.amount, 0)
  const fee = Math.min(feeCents, inv.amount_remaining)
  const reminders = ctx.dunning
    .filter(d => d.invoice_ids.includes(inv.id) && d.sent_at >= dueDate)
    .sort((a, b) => a.sent_at.localeCompare(b.sent_at))
    .map(d => ({ date: d.sent_at, due_date: d.deadline }))
  // Verzug: vorsichtig erst nach Ablauf der ersten Mahnfrist, ohne Mahnung am Tag nach Fälligkeit.
  const delayDate = reminders.length ? addDays(reminders[0].due_date, 1) : addDays(dueDate, 1)
  return {
    type: 'receivable' as const,
    is_disputed: false,
    your_reference: inv.id,
    document_reference: inv.number || inv.id,
    subject_matter: invoiceLabel(inv),
    principal_amount: money(inv.amount_remaining - fee),
    document_date: documentDate,
    due_date: dueDate,
    delay_date: delayDate,
    legal_basis: {
      claim_type_code: 'H22',
      contract_date: ctx.contractDate > documentDate ? documentDate : ctx.contractDate,
      description: `${ctx.contractDescription}. Beiträge monatlich im Voraus fällig (AGB Nr. 4).`,
    },
    reminders,
    additional_charges: fee > 0
      ? [{ type: 'reminder_fee' as const, amount: money(fee), occurrence_date: documentDate, subject_matter: 'Mahngebühr' }]
      : [],
    payments: [],
    items: [],
    documents: ctx.documents,
  }
}

/** 422 beim Abschließen → lesbare Liste, was fehlt. */
export function readinessErrors(body: unknown): string[] {
  const errors = (body as { errors?: { field?: string | null; code?: string; message?: string }[] } | null)?.errors || []
  return errors.map(e => `${e.field || 'Auftrag'}: ${e.message || e.code}`)
}
