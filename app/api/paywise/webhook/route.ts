import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { verifyWebhookSignature } from '@/lib/paywise'
import { syncCase, type CaseRow } from '@/lib/collection-server'

export const dynamic = 'force-dynamic'

/**
 * paywise-Webhooks. Signatur prüfen, Ereignis-ID speichern (Duplikate quittieren), dann den Fall frisch
 * bei paywise lesen — die Ereignisse tragen keine Beträge. Unbekannte Typen werden nur quittiert.
 */
export async function POST(request: NextRequest) {
  const body = await request.text()
  const secrets = (process.env.PAYWISE_WEBHOOK_SECRET || '').split(',').map(s => s.trim()).filter(Boolean)
  const ok = verifyWebhookSignature({
    id: request.headers.get('webhook-id'),
    timestamp: request.headers.get('webhook-timestamp'),
    signature: request.headers.get('webhook-signature'),
    body,
    secrets,
  })
  if (!ok) return NextResponse.json({ error: 'Ungültige Signatur' }, { status: 401 })

  const event = JSON.parse(body) as { id: string; type: string; data: Record<string, unknown> }
  if (event.id !== request.headers.get('webhook-id')) return NextResponse.json({ error: 'ID passt nicht' }, { status: 400 })

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { error: dupErr } = await db.from('paywise_events').insert({ id: event.id, type: event.type, payload: event })
  if (dupErr?.code === '23505') return NextResponse.json({ received: true, duplicate: true })
  if (dupErr) {
    // Ohne Protokoll keine Duplikaterkennung: 500, paywise stellt erneut zu.
    console.error('paywise-Webhook nicht gespeichert:', dupErr)
    return NextResponse.json({ error: 'Speichern fehlgeschlagen' }, { status: 500 })
  }

  try {
    const d = event.data || {}
    let kase: CaseRow | null = null
    if (typeof d.order_id === 'string') {
      kase = (await db.from('collection_cases').select('*').eq('paywise_order_id', d.order_id).maybeSingle()).data
    } else if (typeof d.mandate_id === 'string') {
      kase = (await db.from('collection_cases').select('*').eq('paywise_mandate_id', d.mandate_id).maybeSingle()).data
    }
    if (kase) await syncCase(db, kase)

    if (event.type === 'request_to_client.created' || event.type === 'statement.published' || event.type === 'single_mandate_statement.published') {
      await notify(event.type === 'request_to_client.created'
        ? 'paywise hat eine Rückfrage zu einem Inkassofall. Bitte im paywise-Portal beantworten – bis dahin ruht der Fall.'
        : 'paywise hat eine neue Abrechnung veröffentlicht (Auszahlung eingezogener Beträge). Sie liegt im paywise-Portal.')
    }
  } catch (e) {
    // Ereignis ist gespeichert; der Cron gleicht den Fall ohnehin nach.
    console.error(`paywise-Webhook ${event.type} nicht verarbeitet:`, e)
  }
  return NextResponse.json({ received: true })
}

async function notify(text: string) {
  if (!process.env.RESEND_API_KEY) return
  const { Resend } = await import('resend')
  await new Resend(process.env.RESEND_API_KEY).emails.send({
    from: process.env.EMAIL_FROM || 'Salim Lee Gym <noreply@salimlee-gym.de>',
    to: 'info@salimlee-gym.de',
    subject: 'Inkasso: Nachricht von paywise',
    html: `<p>${text}</p>`,
  }).catch(e => console.warn('Inkasso-Mail fehlgeschlagen:', e))
}
