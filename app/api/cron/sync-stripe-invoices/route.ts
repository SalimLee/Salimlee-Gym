import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { syncStripeInvoices } from '@/lib/stripe-invoice-sync'
import { stripe, DUNNING_FEE, getOrCreateDunningFeeProduct, getOrCreateTaxRate, ensureServiceFees } from '@/lib/stripe'
import { buildDunningEmail, buildServiceFeeNoticeEmail, type MahnPosten } from '@/lib/dunning-email'
import { buildContractReminderEmail } from '@/lib/contract-reminder-email'
import { invoiceSubscriptionId, naechsteMahnstufe } from '@/lib/billing-rules'
import type Stripe from 'stripe'

const LIVE = ['active', 'past_due', 'unpaid', 'trialing']
const DAY_MS = 24 * 60 * 60 * 1000
const FROM = process.env.EMAIL_FROM || 'Salim Lee Gym <noreply@salimlee-gym.de>'

/** Laufende SEPA-Lastschrift? Dann ist die Rechnung kein Rückstand — SEPA braucht oft länger als jede Karenz. */
async function hasProcessingPayment(invoiceId: string): Promise<boolean> {
  const payments = await stripe.invoicePayments.list({ invoice: invoiceId, limit: 5, expand: ['data.payment.payment_intent'] })
  return payments.data.some(p => {
    const pi = p.payment?.payment_intent
    return typeof pi === 'object' && pi?.status === 'processing'
  })
}

async function sendMail(to: string, subject: string, html: string): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) return false
  const { Resend } = await import('resend')
  const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: FROM, to, replyTo: 'info@salimlee-gym.de', subject, html })
  return !error
}

/**
 * Mahngebühr-Pass: addiert €4 pro ÜBERFÄLLIGER Abo-Rechnung (Rückstand), dedupliziert
 * pro Rechnung. So akkumulieren sich Mahngebühren monatlich (jeder unbezahlte Monat = eine
 * überfällige Rechnung = eine €4-Gebühr). Die Gebühr wird als pending Invoice-Item an die
 * Subscription gehängt → landet auf der nächsten Abo-Rechnung, sodass Abo + Mahngebühr
 * zusammen eingezogen werden können.
 *
 * WICHTIG:
 *  - Nur bei AKTIVEN Abos (active/past_due/unpaid/trialing) — nicht bei gekündigten.
 *  - Respektiert den Abrechnungstag automatisch über das jeweilige due_date der Rechnung
 *    (7-Tage-SEPA-Karenz) → funktioniert für 1.-des-Monats- UND 15.-des-Monats-Zahler.
 */
async function applyOverdueDunningFees() {
  const GRACE_MS = 7 * 24 * 60 * 60 * 1000
  const now = Date.now()

  // Live-Abos einsammeln — nur dort macht eine Mahngebühr Sinn.
  const liveSubs = new Set<string>()
  for await (const s of stripe.subscriptions.list({ status: 'all', limit: 100 })) {
    if (['active', 'past_due', 'unpaid', 'trialing'].includes(s.status)) liveSubs.add(s.id)
  }

  const [productId, taxRateId] = await Promise.all([
    getOrCreateDunningFeeProduct(),
    getOrCreateTaxRate(),
  ])

  let added = 0
  let skipped = 0
  for await (const inv of stripe.invoices.list({ status: 'open', limit: 100 })) {
    const remaining = inv.amount_due - (inv.amount_paid || 0)
    if (remaining <= 0) { skipped++; continue }
    // Gebühr nur, wenn eine Abbuchung wirklich geplatzt ist. Nie versuchte Rechnungen (z.B. Entwürfe
    // unbezahlter Abos, die wir erst abschließen) sind kein Verzug des Mitglieds.
    if ((inv.attempt_count || 0) < 1) { skipped++; continue }

    const subId = invoiceSubscriptionId(inv)
    if (!subId || !liveSubs.has(subId)) { skipped++; continue } // nur aktive Abo-Rechnungen

    // Überfällig? (Fälligkeitsdatum + Karenz) — respektiert den Abrechnungstag der Rechnung.
    const dueMs = (inv.due_date || inv.created) * 1000
    if (dueMs + GRACE_MS >= now) { skipped++; continue } // noch in Karenz → keine Gebühr

    const customerId = typeof inv.customer === 'string' ? inv.customer : inv.customer?.id
    if (!customerId) { skipped++; continue }

    if (await hasProcessingPayment(inv.id as string)) { skipped++; continue }

    // Dedup: pro überfälliger Rechnung nur EINE Mahngebühr.
    const existing = await stripe.invoiceItems.list({ customer: customerId, limit: 100, pending: true })
    const already = existing.data.some(
      it => it.metadata?.type === 'dunning_fee' && it.metadata?.failed_invoice_id === inv.id
    )
    if (already) { skipped++; continue }

    await stripe.invoiceItems.create({
      customer: customerId,
      subscription: subId,
      amount: DUNNING_FEE.unitAmount,
      currency: 'eur',
      description: `${DUNNING_FEE.name} (Rückstand ${inv.number || inv.id})`,
      tax_rates: [taxRateId],
      metadata: {
        type: 'dunning_fee',
        product_id: productId,
        failed_invoice_id: inv.id as string,
        source: 'cron',
      },
    })
    added++
  }

  return { added, skipped }
}

/**
 * Vertrags-Erinnerungen: informiert Kunden automatisch, deren MINDESTLAUFZEIT in den
 * nächsten 30 Tagen endet — Mitgliedschaft läuft danach monatlich kündbar weiter.
 *
 * WICHTIG: fasst STRIPE NICHT an, ändert KEIN Abo. Nur E-Mail. Dedup über
 * subscriptions.contract_reminder_sent_at → jedes Abo bekommt die Mail nur EINMAL,
 * egal wie oft der Cron läuft. Fehlt Migration 010, liefert die Query einen Fehler,
 * der abgefangen wird — nichts bricht.
 */
async function sendDueContractReminders() {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
  const now = new Date()
  const today = now.toISOString().slice(0, 10)
  const in30 = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)

  const { data: subs, error } = await supabase
    .from('subscriptions')
    .select('id, name, end_date, type, contract_reminder_sent_at, members:member_id(name,email)')
    .eq('status', 'active')
    .not('end_date', 'is', null)
    .gte('end_date', today)
    .lte('end_date', in30)
  if (error) return { sent: 0, note: 'Migration 010 evtl. fehlt: ' + error.message }
  if (!process.env.RESEND_API_KEY) return { sent: 0, note: 'RESEND fehlt' }

  const { Resend } = await import('resend')
  const resend = new Resend(process.env.RESEND_API_KEY)
  const FROM = process.env.EMAIL_FROM || 'Salim Lee Gym <noreply@salimlee-gym.de>'

  let sent = 0
  for (const s of (subs || []) as Array<Record<string, unknown> & { members?: { name?: string; email?: string } | { name?: string; email?: string }[] }>) {
    if (s.type === 'punch_card' || s.contract_reminder_sent_at) continue // Mehrfachkarte / schon erinnert
    const m = Array.isArray(s.members) ? s.members[0] : s.members
    if (!m?.email) continue
    try {
      const { subject, html } = buildContractReminderEmail({ memberName: m.name || 'Mitglied', subscriptionName: s.name as string, endDate: s.end_date as string })
      const { error: e } = await resend.emails.send({ from: FROM, to: m.email, subject, html })
      if (e) continue
      await supabase.from('subscriptions').update({ contract_reminder_sent_at: new Date().toISOString() }).eq('id', s.id as string)
      sent++
    } catch { /* einzelnen Fehler überspringen */ }
  }
  return { sent }
}

/**
 * Stripe legt für Abos im Status `unpaid` (alle Retries gescheitert) jeden Monat nur noch einen
 * ENTWURF an und belastet nie. So sammelten sich 2026 stille Rückstände über Monate. Wir schließen
 * solche Entwürfe nach 3 Tagen ab — ohne Abbuchung (`auto_advance: false`), nur damit eine
 * bezahlbare Rechnung mit Zahllink entsteht, die das Mahnwesen dann einfordert.
 */
async function finalizeStaleDrafts() {
  const now = Date.now()
  let finalized = 0
  for await (const inv of stripe.invoices.list({ status: 'draft', limit: 100 })) {
    if (now - inv.created * 1000 < 3 * DAY_MS) continue
    const subId = invoiceSubscriptionId(inv)
    if (!subId) continue
    const sub = await stripe.subscriptions.retrieve(subId)
    if (!LIVE.includes(sub.status)) continue
    await stripe.invoices.finalizeInvoice(inv.id as string, { auto_advance: false })
    finalized++
  }
  return { finalized }
}

/**
 * Netz unter dem Webhook: holt jede fällige, aber fehlende Servicepauschale nach (z.B. wenn der
 * Webhook ausfiel — 2026 war er wochenlang deaktiviert). Der Posten landet auf der nächsten
 * Abo-Rechnung; das Mitglied bekommt vorher eine Info (SEPA-Vorabankündigung).
 */
async function catchUpServiceFees() {
  let added = 0
  for await (const sub of stripe.subscriptions.list({ status: 'all', limit: 100 })) {
    if (!LIVE.includes(sub.status)) continue
    const created = await ensureServiceFees(sub)
    if (created.length === 0) continue
    added += created.length
    // Info nur, wo wirklich abgebucht wird. Bei `unpaid` bucht Stripe nicht — dort kommt die
    // Pauschale mit dem Zahllink der Mahnung.
    if (sub.status === 'unpaid') continue
    const customer = await stripe.customers.retrieve(typeof sub.customer === 'string' ? sub.customer : sub.customer.id)
    if (customer.deleted || !customer.email) continue
    const { subject, html } = buildServiceFeeNoticeEmail({ name: customer.name || 'Mitglied', anzahl: created.length })
    await sendMail(customer.email, subject, html)
  }
  return { added }
}

/**
 * Mahnwesen: pro Kunde höchstens eine Mail je 7 Tage, mit allen überfälligen Rechnungen und je
 * einem Zahllink. Drei Stufen (Erinnerung → Mahnung → letzte Mahnung mit Inkasso-Hinweis), danach
 * keine Mails mehr — über Inkasso entscheidet der Coach. Stand im Stripe-Kunden (metadata
 * dunning_level / dunning_last_sent); ist alles bezahlt, fällt der Kunde auf Stufe 0 zurück.
 */
async function sendDunningMails() {
  const now = new Date()
  const overdue = new Map<string, Stripe.Invoice[]>()
  for await (const inv of stripe.invoices.list({ status: 'open', limit: 100 })) {
    if (inv.amount_remaining <= 0 || inv.next_payment_attempt || !inv.hosted_invoice_url) continue // Stripe wiederholt noch
    if (now.getTime() - (inv.due_date || inv.created) * 1000 < 7 * DAY_MS) continue
    if (await hasProcessingPayment(inv.id as string)) continue
    const cid = typeof inv.customer === 'string' ? inv.customer : inv.customer?.id
    if (!cid) continue
    overdue.set(cid, [...(overdue.get(cid) || []), inv])
  }

  let sent = 0
  const today = now.toISOString().slice(0, 10)
  for (const [cid, invoices] of Array.from(overdue)) {
    const customer = await stripe.customers.retrieve(cid)
    if (customer.deleted || !customer.email) continue
    const step = naechsteMahnstufe(Number(customer.metadata?.dunning_level || 0), customer.metadata?.dunning_last_sent, now)
    if (!step.senden) continue
    const posten: MahnPosten[] = invoices
      .sort((a, b) => a.created - b.created)
      .map(inv => {
        const start = inv.lines.data[0]?.period?.start
        const label = inv.billing_reason?.startsWith('subscription') && start
          ? `Beitrag ${new Date(start * 1000).toLocaleDateString('de-DE', { month: 'long', year: 'numeric', timeZone: 'Europe/Berlin' })}`
          : inv.description || `Rechnung ${inv.number}`
        return { label, cents: inv.amount_remaining, url: inv.hosted_invoice_url as string }
      })
    const { subject, html } = buildDunningEmail({ name: customer.name || 'Mitglied', stufe: step.stufe, posten })
    if (!(await sendMail(customer.email, subject, html))) continue
    await stripe.customers.update(cid, { metadata: { dunning_level: String(step.stufe), dunning_last_sent: today } })
    sent++
  }

  // Wer alles bezahlt hat, startet beim nächsten Rückstand wieder bei der Erinnerung.
  let reset = 0
  const found = await stripe.customers.search({
    query: "metadata['dunning_level']:'1' OR metadata['dunning_level']:'2' OR metadata['dunning_level']:'3'",
    limit: 100,
  })
  for (const c of found.data) {
    if (overdue.has(c.id)) continue
    await stripe.customers.update(c.id, { metadata: { dunning_level: '0', dunning_last_sent: '' } })
    reset++
  }
  return { sent, reset }
}

export async function GET(request: NextRequest) {
  // Vercel Cron Auth
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const result = await syncStripeInvoices(30)
    // Reihenfolge: erst Entwürfe abschließen, damit Mahngebühr und Mahnmail sie schon sehen.
    const step = async <T,>(name: string, fn: () => Promise<T>): Promise<T | { error: string }> => {
      try { return await fn() } catch (e) { console.warn(`${name} fehlgeschlagen:`, e); return { error: String(e) } }
    }
    const drafts = await step('Entwurf-Pass', finalizeStaleDrafts)
    let dunning = { added: 0, skipped: 0 }
    try {
      dunning = await applyOverdueDunningFees()
    } catch (e) {
      console.warn('Mahngebühr-Pass fehlgeschlagen:', e)
    }
    const serviceFees = await step('Servicepauschale-Pass', catchUpServiceFees)
    const dunningMails = await step('Mahnmail-Pass', sendDunningMails)
    let contractReminders: { sent: number; note?: string } = { sent: 0 }
    try {
      contractReminders = await sendDueContractReminders()
    } catch (e) {
      console.warn('Vertrags-Erinnerungs-Pass fehlgeschlagen:', e)
    }
    const report = { ...result, drafts, dunning, serviceFees, dunningMails, contractReminders }
    console.log('Cron:', report)
    return NextResponse.json(report)
  } catch (error) {
    console.error('Cron Sync fehlgeschlagen:', error)
    return NextResponse.json({ error: 'Sync fehlgeschlagen' }, { status: 500 })
  }
}
