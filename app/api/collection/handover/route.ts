import { NextRequest, NextResponse } from 'next/server'
import { requireAdminClient } from '@/lib/admin-auth'
import { handoverCustomer } from '@/lib/collection-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/** Coach gibt einen Fall frei: Mitglied mit allen überfälligen Rechnungen an paywise übergeben. */
export async function POST(request: NextRequest) {
  const auth = await requireAdminClient(request)
  if (!auth.ok) return auth.response
  const { stripeCustomerId } = (await request.json().catch(() => ({}))) as { stripeCustomerId?: string }
  if (!stripeCustomerId?.startsWith('cus_')) return NextResponse.json({ error: 'stripeCustomerId fehlt' }, { status: 400 })

  const result = await handoverCustomer(auth.admin, stripeCustomerId)
  if (!result.ok) {
    const detail = result.missing?.length ? ` ${result.missing.join('; ')}` : ''
    return NextResponse.json({ error: `${result.message}${detail}`, missing: result.missing }, { status: 422 })
  }
  return NextResponse.json({ message: result.message })
}
