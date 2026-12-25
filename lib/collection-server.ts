/**
 * Inkasso: Daten aus Stripe und Supabase zu einem Fall zusammentragen (nur Server).
 */
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { stripe } from "./stripe";
import { paywiseConfig, paywiseRequest, PaywiseError } from "./paywise";
import { claimPayload, debtorPayload, money, readinessErrors, berlinDate, type ClaimDocument } from "./collection";
import {
  handoverReadyOn,
  invoiceLabel,
  missingForHandover,
  wasMinorAtContract,
  type StammdatenMember,
} from "./collection";

const DAY = 86_400_000;

export interface DunningEvent {
  level: number;
  sent_at: string;
  deadline: string;
  invoice_ids: string[];
}

export interface CustomerCase {
  stripeCustomerId: string;
  customer: Stripe.Customer | null; // null = in Stripe gelöscht
  member: (StammdatenMember & { id: string }) | null;
  contractDate: string | null;
  contractDescription: string | null;
  invoices: Stripe.Invoice[];
  dunning: DunningEvent[];
}

/** Offene, überfällige Rechnungen je Kunde, die noch nicht beim Inkasso sind. */
export async function overdueInvoicesByCustomer(
  now = Date.now(),
): Promise<Map<string, Stripe.Invoice[]>> {
  const map = new Map<string, Stripe.Invoice[]>();
  for await (const inv of stripe.invoices.list({
    status: "open",
    limit: 100,
  })) {
    if (
      inv.amount_remaining <= 0 ||
      inv.next_payment_attempt ||
      inv.metadata?.paywise_claim_id
    )
      continue;
    if (now - (inv.due_date || inv.created) * 1000 < 7 * DAY) continue;
    const cid =
      typeof inv.customer === "string" ? inv.customer : inv.customer?.id;
    if (!cid) continue;
    map.set(cid, [...(map.get(cid) || []), inv]);
  }
  return map;
}

export async function loadCustomerCase(
  db: SupabaseClient,
  cid: string,
  invoices: Stripe.Invoice[],
): Promise<CustomerCase> {
  const c = await stripe.customers.retrieve(cid);
  const customer = c.deleted ? null : c;

  // Mitglied über das Abo (stripe_customer_id steht zuverlässig in subscriptions)
  const { data: subs } = await db
    .from("subscriptions")
    .select("member_id, name, start_date, end_date")
    .eq("stripe_customer_id", cid)
    .order("start_date", { ascending: true });
  const memberId = subs?.[0]?.member_id ?? null;
  const { data: member } = memberId
    ? await db.from("members").select("*").eq("id", memberId).maybeSingle()
    : { data: null };

  // Vertragsdatum: ältester archivierter Vertrag, sonst Abo-Start
  let contractDate: string | null = subs?.[0]?.start_date ?? null;
  if (memberId) {
    const { data: archived } = await db
      .from("contract_archive")
      .select("created_at")
      .eq("member_id", memberId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (archived?.created_at) contractDate = archived.created_at.slice(0, 10);
  }
  const sub = subs?.[subs.length - 1];
  const contractDescription = sub
    ? `Mitgliedsvertrag ${sub.name}${sub.start_date ? ` seit ${sub.start_date}` : ""}`
    : null;

  // Mahnhistorie (Migration 011); fehlt die Tabelle, bleibt sie leer
  const { data: dunning } = await db
    .from("dunning_events")
    .select("level, sent_at, deadline, invoice_ids")
    .eq("stripe_customer_id", cid)
    .order("sent_at", { ascending: true });

  return {
    stripeCustomerId: cid,
    customer,
    member: member ?? null,
    contractDate,
    contractDescription,
    invoices: invoices.sort((a, b) => a.created - b.created),
    dunning: (dunning as DunningEvent[] | null) ?? [],
  };
}

/** Zeile für das Dashboard. */
export function summarize(
  k: CustomerCase,
  today = new Date().toISOString().slice(0, 10),
) {
  const level = Number(k.customer?.metadata?.dunning_level || 0);
  const lastSent = k.customer?.metadata?.dunning_last_sent || null;
  const readyOn = handoverReadyOn(level, lastSent);
  const name = k.member?.name || k.customer?.name || k.stripeCustomerId;
  const missing = k.member
    ? missingForHandover(k.member, k.contractDate)
    : ["Mitglied in der Datenbank"];
  if (!k.customer)
    missing.unshift(
      "Stripe-Kunde gelöscht – erst klären, ob die Forderung besteht",
    );
  return {
    stripeCustomerId: k.stripeCustomerId,
    name,
    email: k.member?.email || k.customer?.email || null,
    memberId: k.member?.id ?? null,
    level,
    lastSent,
    readyOn,
    ready: !!readyOn && readyOn <= today,
    invoices: k.invoices.map((i) => ({
      id: i.id as string,
      number: i.number,
      label: invoiceLabel(i),
      cents: i.amount_remaining,
    })),
    totalCents: k.invoices.reduce((s, i) => s + i.amount_remaining, 0),
    missing,
    minor: k.member ? wasMinorAtContract(k.member, k.contractDate) : false,
  };
}


// ── Übergabe und Rückkanal ──────────────────────────────────────────────────

const OPEN_STATUSES = ['draft', 'submitted', 'accepted']
const GYM_MAIL = 'info@salimlee-gym.de'

export interface CaseRow {
  id: string
  member_id: string | null
  stripe_customer_id: string
  stripe_invoice_ids: string[]
  status: string
  principal_cents: number
  paywise_debtor_id: string | null
  paywise_guardian_debtor_id: string | null
  paywise_order_id: string | null
  paywise_claim_ids: Record<string, string>
  paywise_mandate_id: string | null
  reference_number: string | null
}

/** Kurze Mail ans Gym (Rückfragen, Ablehnungen, Abrechnungen). Fehler nur loggen. */
async function notifyGym(subject: string, lines: string[]) {
  if (!process.env.RESEND_API_KEY) return
  try {
    const { Resend } = await import('resend')
    await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: process.env.EMAIL_FROM || 'Salim Lee Gym <noreply@salimlee-gym.de>',
      to: GYM_MAIL,
      subject: `Inkasso: ${subject}`,
      html: lines.map(l => `<p>${l}</p>`).join('') + '<p>Details im Dashboard unter „Inkasso" und im paywise-Portal.</p>',
    })
  } catch (e) {
    console.warn('Inkasso-Mail ans Gym fehlgeschlagen:', e)
  }
}

async function toBase64(res: Response): Promise<string> {
  if (!res.ok) throw new Error(`Download fehlgeschlagen: ${res.status}`)
  return Buffer.from(await res.arrayBuffer()).toString('base64')
}

/** Rechnungs-PDF aus Stripe, Vertrags-PDF aus dem Archiv (nur an der ersten Forderung). */
async function claimDocuments(db: SupabaseClient, k: CustomerCase, inv: Stripe.Invoice, first: boolean): Promise<ClaimDocument[]> {
  const docs: ClaimDocument[] = []
  if (inv.invoice_pdf) docs.push({ type: 'invoice', filename: `${inv.number || inv.id}.pdf`, base64: await toBase64(await fetch(inv.invoice_pdf)) })
  if (first && k.member) {
    const { data: row } = await db
      .from('contract_archive')
      .select('file_path')
      .eq('member_id', k.member.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (row?.file_path) {
      const { data: blob } = await db.storage.from('contracts').download(row.file_path)
      if (blob) docs.push({ type: 'other', filename: 'Mitgliedsvertrag.pdf', base64: Buffer.from(await blob.arrayBuffer()).toString('base64') })
    }
  }
  return docs
}

/** Schuldner wiederverwenden (your_reference) oder anlegen. */
async function ensureDebtor(payload: { your_reference: string }, idempotencyKey: string): Promise<string> {
  const found = await paywiseRequest<{ results: { id: string; your_reference: string | null }[] }>(
    'GET', `/v2/debtors/?your_reference=${encodeURIComponent(payload.your_reference)}&acting_as=consumer&limit=100`,
  )
  const existing = found.results.find(d => d.your_reference === payload.your_reference)
  if (existing) {
    // Stammdaten können sich seit dem letzten Fall geändert haben.
    const { your_reference: _ref, ...update } = payload as Record<string, unknown>
    try { await paywiseRequest('PATCH', `/v2/debtors/${existing.id}/`, { body: update }) } catch (e) { console.warn('paywise: Schuldner-Update übersprungen:', e) }
    return existing.id
  }
  const created = await paywiseRequest<{ id: string }>('POST', '/v2/debtors/', { body: payload, idempotencyKey })
  return created.id
}

/** Übergabe eines Mitglieds an paywise: Schuldner → Auftrag mit allen Forderungen → abschließen. */
export async function handoverCustomer(db: SupabaseClient, cid: string): Promise<{ ok: boolean; message: string; missing?: string[] }> {
  if (!paywiseConfig()) return { ok: false, message: 'paywise ist nicht eingerichtet (PAYWISE_API_KEY / PAYWISE_SANDBOX_KEY fehlt).' }
  const invoices = (await overdueInvoicesByCustomer()).get(cid) || []
  if (!invoices.length) return { ok: false, message: 'Keine überfälligen Rechnungen (mehr) offen.' }
  const k = await loadCustomerCase(db, cid, invoices)
  const row = summarize(k)
  if (!row.ready) return { ok: false, message: 'Noch nicht übergabereif: letzte Mahnung plus 7 Tage Frist abwarten.' }
  if (row.missing.length) return { ok: false, message: 'Es fehlen Angaben.', missing: row.missing }
  const member = k.member!

  // Fall anlegen oder einen hängengebliebenen Entwurf fortsetzen.
  const { data: existing, error: readErr } = await db
    .from('collection_cases').select('*').eq('stripe_customer_id', cid).in('status', OPEN_STATUSES).maybeSingle()
  if (readErr) return { ok: false, message: `Inkassofälle nicht lesbar (Migration 012 ausgeführt?): ${readErr.message}` }
  if (existing && existing.status !== 'draft') return { ok: false, message: 'Für dieses Mitglied läuft bereits ein Inkassofall.' }
  let kase = existing as CaseRow | null
  if (!kase) {
    const { data, error } = await db.from('collection_cases').insert({
      member_id: member.id,
      stripe_customer_id: cid,
      stripe_invoice_ids: k.invoices.map(i => i.id),
      principal_cents: row.totalCents,
    }).select().single()
    if (error) return { ok: false, message: `Fall konnte nicht angelegt werden: ${error.message}` }
    kase = data as CaseRow
  }
  const save = (patch: Record<string, unknown>) => db.from('collection_cases').update(patch).eq('id', kase!.id)

  try {
    // 1. Schuldner (bei Minderjährigen zusätzlich die mithaftenden Erziehungsberechtigten)
    const debtorId = kase.paywise_debtor_id || await ensureDebtor(debtorPayload(member, 'member'), `sl:${kase.id}:debtor`)
    const guardianId = row.minor
      ? kase.paywise_guardian_debtor_id || await ensureDebtor(debtorPayload(member, 'guardian'), `sl:${kase.id}:guardian`)
      : null
    await save({ paywise_debtor_id: debtorId, paywise_guardian_debtor_id: guardianId })

    // 2. Auftrag mit einer Forderung je Rechnung, Belege inline
    let orderId = kase.paywise_order_id
    if (!orderId) {
      const claims = []
      for (const [i, inv] of Array.from(k.invoices.entries())) {
        claims.push(claimPayload(inv as never, {
          contractDate: k.contractDate!,
          contractDescription: k.contractDescription || 'Mitgliedsvertrag',
          dunning: k.dunning,
          documents: await claimDocuments(db, k, inv, i === 0),
        }))
      }
      type OrderClaims = { id: string; claims: { id: string; your_reference: string | null }[] }
      const order = await paywiseRequest<OrderClaims>('POST', '/v2/orders/', {
        idempotencyKey: `sl:${kase.id}:order`,
        body: {
          type: 'invoice',
          debtor_id: debtorId,
          additional_debtor_ids: guardianId ? [guardianId] : [],
          starting_approach: 'extrajudicial',
          creditor_obligation_fulfilled: true, // Training wurde angeboten
          confirmation_email: GYM_MAIL,
          claims,
        },
      }).catch(async (e: unknown) => {
        // Erster Versuch kam an, Antwort ging verloren und der Body ist inzwischen anders (z.B. neu
        // erzeugtes PDF): Auftrag über die Forderung (your_reference = Stripe-Rechnung) wiederfinden.
        const code = e instanceof PaywiseError ? (e.body as { code?: string } | null)?.code : null
        if (code !== 'idempotency_key_conflict' && code !== 'idempotency_key_expired') throw e
        const found = await paywiseRequest<{ results: { order_id: string }[] }>('GET', `/v2/claims/?your_reference=${encodeURIComponent(k.invoices[0].id as string)}`)
        if (!found.results[0]) throw e
        return paywiseRequest<OrderClaims>('GET', `/v2/orders/${found.results[0].order_id}/`)
      })
      orderId = order.id
      const claimIds = Object.fromEntries(order.claims.map(c => [c.your_reference, c.id]))
      await save({ paywise_order_id: orderId, paywise_claim_ids: claimIds, stripe_invoice_ids: k.invoices.map(i => i.id) })
      kase = { ...kase, paywise_order_id: orderId, paywise_claim_ids: claimIds, stripe_invoice_ids: k.invoices.map(i => i.id as string) }
    }

    // 3. Abschließen
    try {
      await paywiseRequest('POST', `/v2/orders/${orderId}/finalize/`, { idempotencyKey: `sl:${kase.id}:finalize` })
    } catch (e) {
      if (e instanceof PaywiseError && e.status === 422) {
        const missing = readinessErrors(e.body)
        await save({ missing_fields: missing, last_error: 'paywise: Angaben unvollständig' })
        return { ok: false, message: 'paywise verlangt weitere Angaben, der Auftrag bleibt als Entwurf.', missing }
      }
      throw e
    }
    await save({ status: 'submitted', handed_over_at: new Date().toISOString(), missing_fields: null, last_error: null })
    await markStripe(kase)
    return { ok: true, message: `${row.name}: ${euroText(row.totalCents)} an paywise übergeben.` }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await save({ last_error: msg.slice(0, 500) })
    return { ok: false, message: `Übergabe fehlgeschlagen: ${msg}` }
  }
}

const euroText = (cents: number) => (cents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })

/** Übergebene Rechnungen markieren: kein Mahnen, keine Abbuchung, keine Mahngebühr mehr bei uns. */
async function markStripe(kase: CaseRow) {
  for (const [invoiceId, claimId] of Object.entries(kase.paywise_claim_ids || {})) {
    const inv = await stripe.invoices.retrieve(invoiceId)
    if (inv.metadata?.paywise_claim_id === claimId && inv.auto_advance === false) continue
    await stripe.invoices.update(invoiceId, {
      auto_advance: false,
      metadata: { paywise_claim_id: claimId, paywise_case_id: kase.id },
    })
  }
  await stripe.customers.update(kase.stripe_customer_id, { metadata: { collection: 'paywise' } }).catch(() => undefined)
}

/** Markierung zurücknehmen (Auftrag abgelehnt/zurückgezogen): Forderung liegt wieder beim Gym. */
async function unmarkStripe(kase: CaseRow) {
  for (const invoiceId of Object.keys(kase.paywise_claim_ids || {})) {
    await stripe.invoices.update(invoiceId, { metadata: { paywise_claim_id: '', paywise_case_id: '' } }).catch(() => undefined)
  }
  await stripe.customers.update(kase.stripe_customer_id, { metadata: { collection: '' } }).catch(() => undefined)
}

/**
 * Das Mitglied hat eine übergebene Rechnung doch bei uns bezahlt → an paywise melden, sonst treibt
 * paywise sie weiter ein. Idempotent über your_reference (= Stripe-Rechnung) und Idempotency-Key.
 */
export async function reportDirectPayment(db: SupabaseClient, invoiceId: string): Promise<'reported' | 'skipped'> {
  const inv = await stripe.invoices.retrieve(invoiceId)
  const claimId = inv.metadata?.paywise_claim_id
  if (!claimId || inv.metadata?.paywise_settled === 'true' || inv.metadata?.paywise_payment_id) return 'skipped'
  if (inv.status !== 'paid' || inv.amount_paid <= 0) return 'skipped'
  if (!paywiseConfig()) throw new Error('paywise ist nicht eingerichtet, Direktzahlung kann nicht gemeldet werden')

  const caseId = inv.metadata?.paywise_case_id
  const { data: kase } = caseId
    ? await db.from('collection_cases').select('*').eq('id', caseId).maybeSingle()
    : { data: null }
  const paidAt = inv.status_transitions?.paid_at || Math.floor(Date.now() / 1000)
  const body = {
    amount: money(inv.amount_paid),
    value_date: berlinDate(paidAt),
    your_reference: inv.id,
    metadata: [
      { type: 'invoice:reference', value: inv.number || inv.id },
      { type: 'comment', value: 'Zahlung direkt beim Gym eingegangen (Stripe)' },
    ],
  }
  const path = kase?.paywise_mandate_id ? `/v2/mandates/${kase.paywise_mandate_id}/payments/` : `/v2/claims/${claimId}/payments/`
  let paymentId = 'gemeldet'
  try {
    const res = await paywiseRequest<{ id: string }>('POST', path, { body, idempotencyKey: `sl:${inv.id}:payment` })
    paymentId = res.id
  } catch (e) {
    const code = (e as PaywiseError).body as { code?: string } | null
    if (!(e instanceof PaywiseError && e.status === 409 && code?.code === 'duplicate_payment_report')) throw e
  }
  await stripe.invoices.update(inv.id as string, { metadata: { paywise_payment_id: paymentId } })
  if (kase) await notifyGym('Direktzahlung gemeldet', [`Rechnung ${inv.number}: ${euroText(inv.amount_paid)} beim Gym bezahlt und an paywise gemeldet (Aktenzeichen ${kase.reference_number || '—'}).`])
  return 'reported'
}

type OrderRead = { status: string; mandate: string | null; rejection?: { reason?: string } | null }
type MandateRead = {
  reference_number: string
  state?: { payment?: { code?: string }; processing?: { code?: string } }
  legal_balance?: { balance_of_principal_claim?: { value: string } | null; total_balance?: { value: string } | null } | null
}
const cents = (m?: { value: string } | null) => (m ? Math.round(Number(m.value) * 100) : null)

/** Stand eines Falls bei paywise holen und bei uns nachziehen (Webhook und Cron nutzen dasselbe). */
export async function syncCase(db: SupabaseClient, kase: CaseRow): Promise<string> {
  if (!kase.paywise_order_id) return kase.status
  const save = (patch: Record<string, unknown>) => db.from('collection_cases').update({ ...patch, last_event_at: new Date().toISOString() }).eq('id', kase.id)
  const order = await paywiseRequest<OrderRead>('GET', `/v2/orders/${kase.paywise_order_id}/`)

  if (['rejected', 'withdrawn', 'expired'].includes(order.status)) {
    if (kase.status !== order.status) {
      await save({ status: order.status, last_error: order.rejection?.reason || null })
      await unmarkStripe(kase)
      await notifyGym(order.status === 'rejected' ? 'Auftrag abgelehnt' : 'Auftrag zurückgegeben', [
        `paywise hat den Fall (${euroText(kase.principal_cents)}) nicht übernommen: ${order.rejection?.reason || order.status}.`,
        'Die Rechnungen liegen wieder beim Gym.',
      ])
    }
    return order.status
  }
  if (!order.mandate) {
    if (kase.status === 'draft' && order.status !== 'draft') await save({ status: 'submitted' })
    return order.status
  }

  const mandate = await paywiseRequest<MandateRead>('GET', `/v2/mandates/${order.mandate}/`)
  const open = cents(mandate.legal_balance?.total_balance)
  const principalOpen = cents(mandate.legal_balance?.balance_of_principal_claim)
  const fullyPaid = mandate.state?.payment?.code === 'fully_paid' || principalOpen === 0
  await save({
    status: fullyPaid ? 'closed' : 'accepted',
    paywise_mandate_id: order.mandate,
    reference_number: mandate.reference_number,
    balance: { open_cents: open, principal_open_cents: principalOpen, payment: mandate.state?.payment?.code || null, processing: mandate.state?.processing?.code || null },
  })
  if (fullyPaid && kase.status !== 'closed') {
    // Bezahlt an paywise: Stripe-Rechnungen als extern bezahlt schließen. Erst markieren, damit der
    // Stripe-Webhook das nicht als Direktzahlung zurückmeldet.
    for (const invoiceId of Object.keys(kase.paywise_claim_ids || {})) {
      const inv = await stripe.invoices.retrieve(invoiceId)
      if (inv.status !== 'open') continue
      await stripe.invoices.update(invoiceId, { metadata: { paywise_settled: 'true' } })
      await stripe.invoices.pay(invoiceId, { paid_out_of_band: true })
    }
    await stripe.customers.update(kase.stripe_customer_id, { metadata: { collection: '' } }).catch(() => undefined)
    await notifyGym('Forderung beglichen', [`Aktenzeichen ${mandate.reference_number}: Hauptforderung vollständig an paywise bezahlt. Stripe-Rechnungen als extern bezahlt geschlossen; die Auszahlung kommt mit der paywise-Abrechnung.`])
  }
  return fullyPaid ? 'closed' : 'accepted'
}

/** Cron: offene Fälle abgleichen, verpasste Direktzahlungen nachmelden, ggf. automatisch übergeben. */
export async function runCollectionPass(db: SupabaseClient) {
  if (!paywiseConfig()) return { skipped: 'paywise nicht eingerichtet' }
  const { data: cases, error } = await db.from('collection_cases').select('*').in('status', OPEN_STATUSES)
  if (error) return { skipped: `collection_cases: ${error.message}` }

  let synced = 0, reported = 0, handedOver = 0
  const errors: string[] = []
  for (const kase of (cases || []) as CaseRow[]) {
    try {
      if (kase.status !== 'draft') await markStripe(kase) // falls nach dem Abschließen abgebrochen
      for (const invoiceId of Object.keys(kase.paywise_claim_ids || {})) {
        if ((await reportDirectPayment(db, invoiceId)) === 'reported') reported++
      }
      await syncCase(db, kase)
      synced++
    } catch (e) {
      errors.push(`${kase.id}: ${e instanceof Error ? e.message : e}`)
    }
  }

  if (process.env.PAYWISE_AUTO_HANDOVER === 'true') {
    for (const [cid, invoices] of Array.from(await overdueInvoicesByCustomer())) {
      const row = summarize(await loadCustomerCase(db, cid, invoices))
      if (!row.ready || row.missing.length) continue
      const res = await handoverCustomer(db, cid)
      if (res.ok) handedOver++
      else errors.push(`${cid}: ${res.message}`)
    }
  }
  return { synced, reported, handedOver, errors }
}
