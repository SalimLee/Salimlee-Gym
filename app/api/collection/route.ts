import { NextRequest, NextResponse } from 'next/server'
import { requireAdminClient } from '@/lib/admin-auth'
import { loadCustomerCase, overdueInvoicesByCustomer, summarize } from '@/lib/collection-server'
import { paywiseConfig } from '@/lib/paywise'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Inkasso-Übersicht: übergabereife Mitglieder (letzte Mahnung + Frist) und laufende Fälle. */
export async function GET(request: NextRequest) {
  const auth = await requireAdminClient(request)
  if (!auth.ok) return auth.response
  const db = auth.admin

  const overdue = await overdueInvoicesByCustomer()
  const candidates = []
  for (const [cid, invoices] of Array.from(overdue)) {
    const k = await loadCustomerCase(db, cid, invoices)
    const row = summarize(k)
    // Stufe 1–2 laufen noch im normalen Mahnwesen; gelöschte Kunden zeigen wir zur Klärung.
    if (row.level >= 3 || !k.customer) candidates.push(row)
  }

  const { data: cases, error } = await db
    .from('collection_cases')
    .select('*, members(name)')
    .order('created_at', { ascending: false })
  const config = paywiseConfig()

  return NextResponse.json({
    configured: !!config,
    environment: config?.environment ?? null,
    auto: process.env.PAYWISE_AUTO_HANDOVER === 'true',
    candidates: candidates.sort((a, b) => b.totalCents - a.totalCents),
    cases: (cases || []).map(({ members, ...c }) => ({ ...c, name: (members as { name?: string } | null)?.name ?? null })),
    note: error ? 'Tabelle collection_cases fehlt noch (Migration 012 ausführen).' : undefined,
  })
}
