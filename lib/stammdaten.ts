/**
 * Stammdaten aus dem Vertragsformular — für `members`, den Stripe-Kunden und später das Inkasso
 * (paywise verlangt je Schuldner eine vollständige Postanschrift, bei Minderjährigen auch die
 * Erziehungsberechtigten). Reine Funktionen: laufen im Browser, auf dem Server und im Test.
 */

/** „72764 Reutlingen" → { postalCode, city }. Nur deutsche Postleitzahlen (5 Ziffern). */
export function parsePlzOrt(
  value: string | null | undefined,
): { postalCode: string; city: string } | null {
  const m = (value ?? "").trim().match(/^(\d{5})\s+(\S.*)$/);
  return m ? { postalCode: m[1], city: m[2].trim() } : null;
}

/** Ist die Person am Stichtag (YYYY-MM-DD) jünger als 18? Ungültige Daten zählen als volljährig. */
export function isMinor(
  birthDate: string | null | undefined,
  onDate: string,
): boolean {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!birthDate || !iso.test(birthDate) || !iso.test(onDate)) return false;
  const [by, bm, bd] = birthDate.split("-").map(Number);
  const [oy, om, od] = onDate.split("-").map(Number);
  const age = oy - by - (om < bm || (om === bm && od < bd) ? 1 : 0);
  return age < 18;
}

export interface StammdatenFormular {
  strasse: string;
  plzOrt: string;
  geburtsdatum: string;
  erziehungsberechtigterVorname?: string;
  erziehungsberechtigterNachname?: string;
  erziehungsberechtigterStrasse?: string;
  erziehungsberechtigterPlzOrt?: string;
}

const text = (v: string | undefined) => v?.trim() || null;

/** Formularwerte → Spalten in `members` (Migration 011). Leere Angaben werden zu null. */
export function contractStammdaten(d: StammdatenFormular) {
  const ort = parsePlzOrt(d.plzOrt);
  const gOrt = parsePlzOrt(d.erziehungsberechtigterPlzOrt);
  return {
    street: text(d.strasse),
    postal_code: ort?.postalCode ?? null,
    city: ort?.city ?? null,
    birth_date: d.geburtsdatum || null,
    guardian_first_name: text(d.erziehungsberechtigterVorname),
    guardian_last_name: text(d.erziehungsberechtigterNachname),
    guardian_street: text(d.erziehungsberechtigterStrasse),
    guardian_postal_code: gOrt?.postalCode ?? null,
    guardian_city: gOrt?.city ?? null,
  };
}
