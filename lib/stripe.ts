import Stripe from 'stripe'
import { serviceFeeCyclesDue } from './billing-rules'

export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)

export interface MembershipConfig {
  name: string
  description: string
  unitAmount: number // in cents
  recurring: boolean
  intervalCount?: number // number of months for fixed-term
}

export const MEMBERSHIP_STRIPE_MAP: Record<string, MembershipConfig> = {
  erwachsene_6: {
    name: 'Erwachsene & Jugendliche – 6 Monate',
    description: '90 €/Monat, 6 Monate Laufzeit',
    unitAmount: 9000,
    recurring: true,
    intervalCount: 6,
  },
  erwachsene_12: {
    name: 'Erwachsene & Jugendliche – 12 Monate',
    description: '80 €/Monat, 12 Monate Laufzeit',
    unitAmount: 8000,
    recurring: true,
    intervalCount: 12,
  },
  kinder_12: {
    name: 'Kinder (3–14 Jahre) – 12 Monate',
    description: '50 €/Monat, 12 Monate Laufzeit',
    unitAmount: 5000,
    recurring: true,
    intervalCount: 12,
  },
  monatlich: {
    name: 'Monatlich kündbar',
    description: '120 €/Monat, monatlich kündbar',
    unitAmount: 12000,
    recurring: true,
  },
  schueler_6: {
    name: 'Schüler / Azubi / Student – 6 Monate',
    description: '65 €/Monat, 6 Monate Laufzeit (nur mit Nachweis ab 14 Jahren)',
    unitAmount: 6500,
    recurring: true,
    intervalCount: 6,
  },
  schueler_12: {
    name: 'Schüler / Azubi / Student – 12 Monate',
    description: '55 €/Monat, 12 Monate Laufzeit (nur mit Nachweis ab 14 Jahren)',
    unitAmount: 5500,
    recurring: true,
    intervalCount: 12,
  },
  schueler_monatlich: {
    name: 'Schüler / Azubi / Student – Monatlich kündbar',
    description: '80 €/Monat, monatlich kündbar (nur mit Nachweis ab 14 Jahren)',
    unitAmount: 8000,
    recurring: true,
  },
  '10er_karte': {
    name: '10er Karte – 6 Monate gültig',
    description: '160 € Einmalzahlung',
    unitAmount: 16000,
    recurring: false,
  },
}

// Servicepauschale: €30 alle 6 Monate, wird automatisch auf die Rechnung draufgepackt
export const SERVICE_FEE = {
  name: 'Servicepauschale',
  description: 'Halbjährliche Servicepauschale',
  unitAmount: 3000, // 30€ in Cent
  intervalMonths: 6,
}

// Mahngebühr: €4 wird nach dem 2. fehlgeschlagenen Abbuchungsversuch
// als pending Invoice Item für die nächste Rechnung hinzugefügt.
export const DUNNING_FEE = {
  name: 'Mahngebühr',
  description: 'Mahngebühr für fehlgeschlagene Abbuchung',
  unitAmount: 400, // 4€ in Cent
  triggerAttempt: 2, // ab dem 2. fehlgeschlagenen Versuch
}

/**
 * Finds or creates the Mahngebühr product in Stripe.
 */
export async function getOrCreateDunningFeeProduct(): Promise<string> {
  const existing = await stripe.products.search({
    query: `metadata['type']:'dunning_fee'`,
  })
  if (existing.data.length > 0) return existing.data[0].id

  const product = await stripe.products.create({
    name: DUNNING_FEE.name,
    description: DUNNING_FEE.description,
    metadata: { type: 'dunning_fee' },
  })
  return product.id
}

/**
 * Finds or creates the Servicepauschale product in Stripe.
 * Returns the product ID (not a price — we use invoice items).
 */
export async function getOrCreateServiceFeeProduct(): Promise<string> {
  const existing = await stripe.products.search({
    query: `metadata['type']:'service_fee'`,
  })

  if (existing.data.length > 0) {
    return existing.data[0].id
  }

  const product = await stripe.products.create({
    name: SERVICE_FEE.name,
    description: SERVICE_FEE.description,
    metadata: { type: 'service_fee' },
  })

  return product.id
}

/**
 * Legt fehlende Servicepauschalen eines Abos an — die einzige Stelle, die das tut (Webhook
 * `invoice.created` und der tägliche Cron rufen beide hierher). Fällig ist je volle 6 Monate
 * seit Abo-Start eine Pauschale. Dedup über metadata.stripe_subscription_id + cycle und einen
 * Idempotency-Key, egal wer zuerst kommt. Mit `invoiceId` hängt die aktuelle Pauschale direkt
 * an diese (noch offene Entwurfs-)Rechnung, sonst als Posten an die nächste Abo-Rechnung.
 * Liefert die neu angelegten Zyklen.
 */
export async function ensureServiceFees(
  sub: Stripe.Subscription,
  opts: { invoiceId?: string } = {}
): Promise<number[]> {
  const membershipId = sub.metadata?.membership_id
  if (!membershipId || membershipId === '10er_karte') return []
  const due = serviceFeeCyclesDue(sub.start_date, new Date(), SERVICE_FEE.intervalMonths)
  if (due === 0) return []

  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer.id
  const existing = await stripe.invoiceItems.list({ customer, limit: 100 })
  const have = new Set(
    existing.data
      .filter(i => i.metadata?.type === 'service_fee' && i.metadata?.stripe_subscription_id === sub.id)
      .map(i => i.metadata?.cycle)
  )
  const missing = Array.from({ length: due }, (_, i) => i + 1).filter(c => !have.has(String(c)))
  if (missing.length === 0) return missing

  const [productId, taxRateId] = await Promise.all([getOrCreateServiceFeeProduct(), getOrCreateTaxRate()])
  for (const cycle of missing) {
    await stripe.invoiceItems.create(
      {
        customer,
        ...(opts.invoiceId && cycle === due ? { invoice: opts.invoiceId } : { subscription: sub.id }),
        amount: SERVICE_FEE.unitAmount,
        currency: 'eur',
        description: `${SERVICE_FEE.name} (halbjährlich, ${cycle * SERVICE_FEE.intervalMonths}. Monat)`,
        tax_rates: [taxRateId],
        metadata: { type: 'service_fee', product_id: productId, stripe_subscription_id: sub.id, cycle: String(cycle) },
      },
      { idempotencyKey: `service_fee:${sub.id}:${cycle}` }
    )
  }
  return missing
}

/**
 * Entfernt offene Gutschriften aus früheren Kündigungen (negative Proration-Posten), bevor ein
 * neues Abo angelegt wird. Sonst saugt dessen erste Rechnung sie auf (Dezember 2026: 80 € → 6,56 €).
 * Kündigungen erzeugen seit `prorate: false` keine neuen mehr — das hier ist das Netz darunter.
 */
export async function removeStaleCredits(customerId: string): Promise<void> {
  const pending = await stripe.invoiceItems.list({ customer: customerId, limit: 100, pending: true })
  for (const item of pending.data) {
    if (item.proration && item.amount < 0) await stripe.invoiceItems.del(item.id)
  }
}

/**
 * Finds or creates the 19% MwSt tax rate in Stripe.
 */
export async function getOrCreateTaxRate(): Promise<string> {
  const existing = await stripe.taxRates.list({ active: true, limit: 100 })
  const mwst = existing.data.find(
    t => t.percentage === 19 && t.inclusive === true && t.country === 'DE'
  )
  if (mwst) return mwst.id

  const taxRate = await stripe.taxRates.create({
    display_name: 'MwSt',
    description: 'Mehrwertsteuer 19%',
    percentage: 19,
    inclusive: true, // Preise sind bereits inkl. MwSt
    country: 'DE',
    jurisdiction: 'DE',
  })
  return taxRate.id
}

/**
 * Reverse-lookup: finds the membershipId key from a human-readable label.
 * Handles partial matches (e.g. label may include "(Nachweis erforderlich)").
 */
export function findMembershipId(label: string): string | null {
  for (const [id, config] of Object.entries(MEMBERSHIP_STRIPE_MAP)) {
    if (config.name === label) return id
  }
  for (const [id, config] of Object.entries(MEMBERSHIP_STRIPE_MAP)) {
    if (label.includes(config.name)) return id
  }
  return null
}

/**
 * Finds or creates a Stripe Product + Price for a given membership ID.
 * Uses metadata to identify existing products.
 */
export async function getOrCreateStripePrice(membershipId: string): Promise<string> {
  const config = MEMBERSHIP_STRIPE_MAP[membershipId]
  if (!config) {
    throw new Error(`Unknown membership ID: ${membershipId}`)
  }

  // Search for existing product by metadata
  const existingProducts = await stripe.products.search({
    query: `metadata['membership_id']:'${membershipId}'`,
  })

  let productId: string

  if (existingProducts.data.length > 0) {
    productId = existingProducts.data[0].id

    // Suche nach aktivem Price mit dem aktuellen unitAmount.
    // Wenn der Preis geändert wurde, bleibt der alte Price aktiv (für bestehende Subs)
    // und wir legen zusätzlich einen neuen Price mit dem aktuellen Betrag an.
    const prices = await stripe.prices.list({
      product: productId,
      active: true,
      limit: 100,
    })

    const matching = prices.data.find(
      p => p.unit_amount === config.unitAmount &&
           p.currency === 'eur' &&
           (!config.recurring || p.recurring?.interval === 'month')
    )
    if (matching) {
      return matching.id
    }
    // kein passender Price vorhanden → unten neu anlegen
  } else {
    // Create new product
    const product = await stripe.products.create({
      name: config.name,
      description: config.description,
      metadata: { membership_id: membershipId },
    })
    productId = product.id
  }

  // Create price
  const priceData: Stripe.PriceCreateParams = {
    product: productId,
    unit_amount: config.unitAmount,
    currency: 'eur',
  }

  if (config.recurring) {
    priceData.recurring = { interval: 'month' }
  }

  const price = await stripe.prices.create(priceData)
  return price.id
}

/**
 * Finds or creates a Stripe Coupon for a custom action (e.g. "first 12 months 60€ on erwachsene_12").
 * Uses `percent_off` (NOT amount_off) for `duration_in_months`. After that Stripe stops applying it
 * automatically and the subscription bills at the regular price — no cron, no price switch needed.
 *
 * WARUM percent_off statt amount_off: Stripe VERBIETET amount_off-Coupons in Kombination mit
 * `billing_cycle_anchor` + `proration_behavior: 'create_prorations'`. Damit ein Aktions-Vertrag
 * bei Vertragsbeginn = heute den anteiligen (rabattierten) Erstmonat SOFORT belastet — genau wie
 * ein normaler Vertrag — muss der Rabatt als percent_off laufen (das erlaubt Stripe mit Proration).
 * Für die runden Tarif-/Aktionspreise (z.B. 80→60 = 25%) trifft percent_off den Zielpreis exakt.
 *
 * Coupons are de-duplicated via metadata, so the same action (basis + discount + months) reuses the
 * same coupon across contracts.
 */
export async function getOrCreateActionCoupon(
  basisId: string,
  aktionsPreis: number,     // in €
  aktionsMonate: number
): Promise<string> {
  const config = MEMBERSHIP_STRIPE_MAP[basisId]
  if (!config) {
    throw new Error(`Unknown basis membership ID: ${basisId}`)
  }
  if (!config.recurring) {
    throw new Error(`Action coupons only supported for recurring memberships (not ${basisId})`)
  }

  const basisPreis = config.unitAmount / 100
  if (basisPreis - aktionsPreis <= 0) {
    throw new Error(
      `Aktionspreis (${aktionsPreis}€) muss kleiner sein als der reguläre Tarifpreis (${basisPreis}€)`
    )
  }
  if (aktionsMonate < 1) {
    throw new Error(`aktionsMonate muss mindestens 1 sein (erhalten: ${aktionsMonate})`)
  }
  // percent_off auf 2 Nachkommastellen (Stripe-Limit). Für runde Preise exakt:
  // 80→60 = 25%, 90→65 = 27,78% → 90·0,2778 = 25,00 → 65,00 €.
  const percentOff = Math.round(((basisPreis - aktionsPreis) / basisPreis) * 10000) / 100

  // Look up existing coupons by metadata — no stripe.coupons.search; we list and filter.
  const existing = await stripe.coupons.list({ limit: 100 })
  const match = existing.data.find(
    c =>
      c.valid &&
      c.metadata?.type === 'custom_action' &&
      c.metadata?.basis_id === basisId &&
      c.metadata?.percent_off === String(percentOff) &&
      c.metadata?.duration_in_months === String(aktionsMonate) &&
      c.percent_off === percentOff &&
      c.duration === 'repeating' &&
      c.duration_in_months === aktionsMonate
  )
  if (match) return match.id

  // WICHTIG: Stripe erlaubt für Coupon.name max. 40 Zeichen. Der Name ist reines
  // Anzeige-Label; die vollständige Info steckt in den Metadaten + Session-Metadata.
  // Dedup läuft über Metadaten, nicht über den Namen — Kürzung ist unkritisch.
  const couponName = `Aktion: ${aktionsPreis}€ statt ${basisPreis}€ (${aktionsMonate} Mon.)`.slice(0, 40)

  const coupon = await stripe.coupons.create({
    percent_off: percentOff,
    duration: 'repeating',
    duration_in_months: aktionsMonate,
    name: couponName,
    metadata: {
      type: 'custom_action',
      basis_id: basisId,
      percent_off: String(percentOff),
      duration_in_months: String(aktionsMonate),
      aktions_preis_euro: String(aktionsPreis),
      basis_preis_euro: String(basisPreis),
    },
  })
  return coupon.id
}

/**
 * Finds or creates a Stripe Customer by email.
 */
export async function getOrCreateStripeCustomer(
  email: string,
  name: string
): Promise<string> {
  const existing = await stripe.customers.list({
    email,
    limit: 1,
  })

  if (existing.data.length > 0) {
    return existing.data[0].id
  }

  const customer = await stripe.customers.create({
    email,
    name,
  })

  return customer.id
}
