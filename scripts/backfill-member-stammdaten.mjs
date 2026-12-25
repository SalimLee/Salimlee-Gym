/**
 * Nachpflege der Stammdaten: Anschrift und Geburtsdatum der Bestandsmitglieder aus ihren
 * archivierten Vertrags-PDFs (Bucket `contracts`) nach `members` übernehmen. Bisher standen diese
 * Daten nur im PDF — paywise braucht sie maschinenlesbar.
 *
 * Braucht lokal `pdftotext` (poppler: `brew install poppler`).
 *
 * Vorschau — ändert nichts, schreibt die Prüfliste als CSV:
 *   node --env-file=.env scripts/backfill-member-stammdaten.mjs --out ~/Desktop/stammdaten-pruefliste.csv
 *
 * Übernehmen — erst nach Prüfung und nach Migration 011. Nur vollständige Anschriften, nur in leere
 * Felder (nichts wird überschrieben). Trägt danach das Mahnprotokoll für bereits verschickte Mahnungen
 * aus Stripe nach:
 *   node --env-file=.env scripts/backfill-member-stammdaten.mjs --apply
 * Mit `--ergaenzte-orte` werden auch Anschriften übernommen, deren Ort aus der Postleitzahl ergänzt
 * wurde (dieselbe PLZ gehört bei anderen Mitgliedern eindeutig zu einem Ort) — nur nach Sichtprüfung.
 *
 * Die Prüfliste enthält personenbezogene Daten: nicht ins Repo legen, nach der Prüfung löschen.
 */
import { createClient } from "@supabase/supabase-js";
import Stripe from "stripe";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const APPLY = process.argv.includes("--apply");
const WITH_DERIVED = process.argv.includes("--ergaenzte-orte");
const outIdx = process.argv.indexOf("--out");
const OUT = outIdx > -1 ? process.argv[outIdx + 1] : null;
if (!APPLY && !OUT) {
  console.error(
    "Vorschau braucht --out <pfad.csv>, Übernehmen braucht --apply.",
  );
  process.exit(1);
}

const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: { persistSession: false },
  },
);

const parsePlzOrt = (v) => {
  const s = (v ?? "").trim();
  const m = s.match(/^(\d{5})\s+(\S.*)$/);
  if (m) return { postalCode: m[1], city: m[2].trim() };
  const r = s.match(/^(\D+?)\s+(\d{5})$/); // „Reutlingen 72764"
  return r ? { postalCode: r[2], city: r[1].trim() } : null;
};
const toIsoDate = (v) => {
  const s = (v ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const de = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  return de
    ? `${de[3]}-${de[2].padStart(2, "0")}-${de[1].padStart(2, "0")}`
    : null;
};
const isMinor = (birth, on) => {
  if (!birth) return false;
  const [by, bm, bd] = birth.split("-").map(Number);
  const [oy, om, od] = on.split("-").map(Number);
  return oy - by - (om < bm || (om === bm && od < bd) ? 1 : 0) < 18;
};

/** Felder aus dem Text des Vertrags-PDFs (pdftotext -layout: zwei Feldpaare je Zeile). */
function parseContract(text) {
  const grab = (re) => text.match(re)?.[1]?.trim() ?? "";
  return {
    strasse: grab(/Straße \/ Hausnr\.:[ \t]*(.*?)[ \t]*PLZ \/ Ort:/),
    plzOrt: grab(/PLZ \/ Ort:[ \t]*(.*)$/m),
    geburtsdatum: grab(/Geburtsdatum:[ \t]*(.*?)[ \t]*Notfallkontakt:/),
  };
}

// Mitglieder laden — mit Stammdaten-Spalten, falls Migration 011 schon läuft.
let schemaReady = true;
let { data: members, error } = await db
  .from("members")
  .select("id, name, email, street, postal_code, city, birth_date");
if (error) {
  schemaReady = false;
  ({ data: members, error } = await db
    .from("members")
    .select("id, name, email"));
  if (error) throw error;
}
const byId = new Map(members.map((m) => [m.id, m]));
const byEmail = new Map(members.map((m) => [m.email?.toLowerCase(), m]));

// Neuester Vertrag je Mitglied
const { data: contracts, error: cErr } = await db
  .from("contract_archive")
  .select("member_id, member_email, file_path, created_at")
  .order("created_at", { ascending: false });
if (cErr) throw cErr;
const newest = new Map();
for (const c of contracts) {
  const m = byId.get(c.member_id) || byEmail.get(c.member_email?.toLowerCase());
  if (m && !newest.has(m.id)) newest.set(m.id, { member: m, contract: c });
}

const tmp = mkdtempSync(join(tmpdir(), "stammdaten-"));
const rows = [];
try {
  for (const { member, contract } of newest.values()) {
    const { data: blob, error: dErr } = await db.storage
      .from("contracts")
      .download(contract.file_path);
    if (dErr) {
      rows.push({
        member,
        strasse: "",
        plzRaw: "",
        plz: "",
        ort: "",
        geburtsdatum: "",
        birthOk: false,
        minor: false,
        failed: true,
      });
      continue;
    }
    const file = join(tmp, "v.pdf");
    writeFileSync(file, Buffer.from(await blob.arrayBuffer()));
    const f = parseContract(
      execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8" }),
    );
    const ort = parsePlzOrt(f.plzOrt);
    const birth = toIsoDate(f.geburtsdatum);
    rows.push({
      member,
      strasse: f.strasse,
      plzRaw: f.plzOrt,
      plz: ort?.postalCode ?? "",
      ort: ort?.city ?? "",
      geburtsdatum: birth ?? f.geburtsdatum,
      birthOk: !!birth,
      minor: isMinor(birth, contract.created_at.slice(0, 10)),
    });
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// Häufigster Fehler im Bestand: im Feld „PLZ / Ort" steht nur die Postleitzahl. Gehört dieselbe PLZ
// bei anderen Mitgliedern eindeutig zu einem Ort, wird er vorgeschlagen (Status: bitte prüfen).
const citiesByPlz = new Map();
for (const r of rows)
  if (r.plz && r.ort)
    citiesByPlz.set(r.plz, new Set([...(citiesByPlz.get(r.plz) || []), r.ort]));
for (const r of rows) {
  const only = (r.plzRaw ?? "").trim();
  const cities = citiesByPlz.get(only);
  if (!r.ort && /^\d{5}$/.test(only) && cities?.size === 1)
    Object.assign(r, { plz: only, ort: [...cities][0], derived: true });
}
for (const r of rows) {
  const m = r.member;
  const missing = [
    r.failed && "PDF nicht ladbar",
    !r.failed && !r.strasse && "Straße fehlt",
    r.strasse && !/\d/.test(r.strasse) && "Hausnummer fehlt",
    !r.failed &&
      !r.plz &&
      (r.plzRaw ? "PLZ/Ort unvollständig" : "PLZ/Ort fehlt"),
    r.derived && "Ort aus PLZ ergänzt – bitte prüfen",
    !r.failed && !r.birthOk && "Geburtsdatum fehlt",
  ].filter(Boolean);
  r.complete = !!(r.strasse && /\d/.test(r.strasse) && r.plz && r.ort);
  r.status =
    m.street && m.postal_code && m.city
      ? "bereits gepflegt"
      : missing.length
        ? missing.join(", ")
        : "vollständig";
  if (!r.ort) r.ort = r.plzRaw;
}

const count = (fn) => rows.filter(fn).length;
console.log(`Mitglieder mit Vertrag: ${rows.length}`);
console.log(
  `  Anschrift vollständig: ${count((r) => r.complete)} (davon schon gepflegt: ${count((r) => r.status === "bereits gepflegt")})`,
);
console.log(
  `    davon Ort aus PLZ ergänzt (bitte prüfen): ${count((r) => r.derived)}`,
);
console.log(`  Anschrift unvollständig: ${count((r) => !r.complete)}`);
console.log(`  ohne gültiges Geburtsdatum: ${count((r) => !r.birthOk)}`);
console.log(
  `  minderjährig bei Vertragsabschluss: ${count((r) => r.minor)} (Erziehungsberechtigte stehen in keinem Bestandsvertrag)`,
);

if (!APPLY) {
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const head = [
    "Name",
    "E-Mail",
    "Straße",
    "PLZ",
    "Ort",
    "Geburtsdatum",
    "Minderjährig",
    "Status",
  ];
  const lines = rows
    .sort(
      (a, b) =>
        Number(a.complete) - Number(b.complete) ||
        Number(!!b.derived) - Number(!!a.derived) ||
        a.member.name.localeCompare(b.member.name),
    )
    .map((r) =>
      [
        r.member.name,
        r.member.email,
        r.strasse,
        r.plz,
        r.ort,
        r.geburtsdatum,
        r.minor ? "ja" : "",
        r.status,
      ]
        .map(esc)
        .join(";"),
    );
  writeFileSync(OUT, "\uFEFF" + [head.join(";"), ...lines].join("\n"));
  console.log(
    `\nPrüfliste geschrieben (unvollständige zuerst). Nichts gespeichert.${schemaReady ? "" : "\nMigration 011 ist noch nicht ausgeführt — Übernehmen erst danach."}`,
  );
  process.exit(0);
}

if (!schemaReady) {
  console.error(
    "\nMigration 011 fehlt — erst im Supabase SQL Editor ausführen.",
  );
  process.exit(1);
}

// Übernehmen: nur vollständige Anschriften, nur leere Felder; ergänzte Orte nur mit Schalter
let updated = 0;
for (const r of rows.filter(
  (r) => r.complete && (!r.derived || WITH_DERIVED),
)) {
  const m = r.member;
  const patch = {};
  if (!m.street) patch.street = r.strasse;
  if (!m.postal_code) patch.postal_code = r.plz;
  if (!m.city) patch.city = r.ort;
  if (!m.birth_date && r.birthOk) patch.birth_date = r.geburtsdatum;
  if (!Object.keys(patch).length) continue;
  const { error: uErr } = await db.from("members").update(patch).eq("id", m.id);
  if (uErr) console.warn(`Nicht gespeichert (${m.id}): ${uErr.message}`);
  else updated++;
}
console.log(
  `\nStammdaten übernommen: ${updated} Mitglieder${WITH_DERIVED ? " (inkl. ergänzter Orte)" : ""}`,
);

// Mahnprotokoll für Mahnungen nachtragen, die vor Migration 011 verschickt wurden
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const DAY = 864e5;
let logged = 0;
const found = await stripe.customers.search({
  query:
    "metadata['dunning_level']:'1' OR metadata['dunning_level']:'2' OR metadata['dunning_level']:'3'",
  limit: 100,
});
for (const c of found.data) {
  const sentAt = c.metadata.dunning_last_sent;
  if (!sentAt) continue;
  const invoices = (
    await stripe.invoices.list({ customer: c.id, status: "open", limit: 100 })
  ).data.filter((i) => i.amount_remaining > 0);
  // Frist: 7 Tage laut Mahnmail — oder das Fälligkeitsdatum einer eigenen Mahnungsrechnung, falls später.
  const sentMs = Date.parse(`${sentAt}T00:00:00Z`);
  const dueDates = invoices
    .map((i) => i.due_date)
    .filter((d) => d && d * 1000 > sentMs);
  const deadlineMs = Math.max(
    sentMs + 7 * DAY,
    ...dueDates.map((d) => d * 1000),
  );
  const { data: sub } = await db
    .from("subscriptions")
    .select("member_id")
    .eq("stripe_customer_id", c.id)
    .not("member_id", "is", null)
    .limit(1)
    .maybeSingle();
  const { error: lErr } = await db.from("dunning_events").upsert(
    {
      stripe_customer_id: c.id,
      member_id: sub?.member_id ?? null,
      level: Number(c.metadata.dunning_level),
      sent_at: sentAt,
      deadline: new Date(deadlineMs).toISOString().slice(0, 10),
      invoice_ids: invoices.map((i) => i.id),
      amount_cents: invoices.reduce((a, i) => a + i.amount_remaining, 0),
    },
    { onConflict: "stripe_customer_id,level,sent_at", ignoreDuplicates: true },
  );
  if (lErr)
    console.warn(`Mahnprotokoll nicht geschrieben (${c.id}): ${lErr.message}`);
  else logged++;
}
console.log(`Mahnprotokoll nachgetragen: ${logged} Mahnungen`);
