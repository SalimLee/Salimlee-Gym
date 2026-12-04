import { NextRequest, NextResponse } from 'next/server'
import { stripe } from '@/lib/stripe'
import { requireAdminClient } from '@/lib/admin-auth'
import { cancelAtFuer, kuendigungZum } from '@/lib/billing-rules'

/**
 * Manages Stripe subscription lifecycle: pause, resume, cancel.
 * Called from the admin SubscriptionsTab when a coach changes subscription status.
 *
 * Kündigen:
 *  - regulär (Standard): Vertrag §3 — 14 Tage zum Monatsende, frühestens zum Ende der
 *    Mindestlaufzeit. Das Abo läuft bis dahin weiter und endet per `cancel_at` genau am
 *    Periodenende.
 *  - `immediate`: Sonderkündigung (Umzug, Krankheit) oder Ablösung durch eine Reaktivierung.
 *  Beides OHNE Gutschrift. `prorate: true` schrieb früher die Restzeit gut — auch für Monate,
 *  die nie bezahlt wurden — und die Gutschrift landete auf der ersten Rechnung einer späteren
 *  Reaktivierung (Dezember 2026: 80 € Abo wurde zu 6,56 €).
 */
export async function POST(request: NextRequest) {
  const auth = await requireAdminClient(request)
  if (!auth.ok) return auth.response

  try {
    const { action, stripeSubscriptionId, immediate, bindingEnd } = await request.json()

    if (!stripeSubscriptionId) {
      // No Stripe subscription linked (e.g., manually created sub) — skip silently
      return NextResponse.json({ ok: true, skipped: true })
    }

    if (!['pause', 'resume', 'cancel'].includes(action)) {
      return NextResponse.json({ error: 'Ungültige Aktion' }, { status: 400 })
    }

    // Verify subscription exists on Stripe
    let stripeSub
    try {
      stripeSub = await stripe.subscriptions.retrieve(stripeSubscriptionId)
    } catch {
      // Subscription doesn't exist on Stripe (already deleted, test data, etc.)
      return NextResponse.json({ ok: true, skipped: true, reason: 'Stripe-Subscription nicht gefunden' })
    }

    if (action === 'cancel') {
      if (stripeSub.status === 'canceled') {
        return NextResponse.json({ ok: true, action: 'cancelled', effectiveDate: null })
      }
      if (immediate) {
        await stripe.subscriptions.cancel(stripeSubscriptionId, { prorate: false, invoice_now: false })
        return NextResponse.json({ ok: true, action: 'cancelled', effectiveDate: null })
      }
      const effectiveDate = kuendigungZum(new Date(), bindingEnd)
      await stripe.subscriptions.update(stripeSubscriptionId, {
        cancel_at: cancelAtFuer(effectiveDate),
        proration_behavior: 'none',
      })
      return NextResponse.json({ ok: true, action: 'cancel_scheduled', effectiveDate })
    }

    if (action === 'pause') {
      // Pause collection — subscription stays but no invoices are created
      await stripe.subscriptions.update(stripeSubscriptionId, {
        pause_collection: { behavior: 'void' },
      })
      return NextResponse.json({ ok: true, action: 'paused' })
    }

    if (action === 'resume') {
      // Resume collection — invoices will be created again
      await stripe.subscriptions.update(stripeSubscriptionId, {
        pause_collection: null as unknown as undefined,
      })
      return NextResponse.json({ ok: true, action: 'resumed' })
    }

    return NextResponse.json({ error: 'Unbekannte Aktion' }, { status: 400 })
  } catch (error) {
    console.error('Stripe-Aktion fehlgeschlagen:', error)
    return NextResponse.json(
      { error: 'Stripe-Aktion fehlgeschlagen' },
      { status: 500 }
    )
  }
}
