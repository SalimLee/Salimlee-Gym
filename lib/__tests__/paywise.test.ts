import { describe, expect, it } from 'vitest'
import { verifyWebhookSignature } from '../paywise'
import { claimPayload, debtorPayload, money, phoneE164, readinessErrors } from '../collection'

// Bekannter Testvektor aus der paywise-Doku (Webhooks)
const vector = {
  id: 'msg_2b5c1e9d4f8a',
  timestamp: '1756800000',
  body: '{"id":"msg_2b5c1e9d4f8a","type":"order.accepted"}',
  secrets: ['whsec_test_0123456789abcdef'],
  nowSeconds: 1756800010,
}

describe('verifyWebhookSignature', () => {
  it('akzeptiert die Signatur aus der Doku', () => {
    expect(verifyWebhookSignature({ ...vector, signature: 'v1,cePL6RRZ5U5l9c1ik1KH+BCyH0Zd+CO0Rj2dZej25No=' })).toBe(true)
  })
  it('akzeptiert, wenn eine von zwei Signaturen passt (Rotation)', () => {
    expect(verifyWebhookSignature({ ...vector, signature: 'v1,AAAA v1,cePL6RRZ5U5l9c1ik1KH+BCyH0Zd+CO0Rj2dZej25No=' })).toBe(true)
  })
  it('lehnt veränderten Body ab', () => {
    expect(verifyWebhookSignature({ ...vector, body: vector.body.replace('accepted', 'rejected'), signature: 'v1,cePL6RRZ5U5l9c1ik1KH+BCyH0Zd+CO0Rj2dZej25No=' })).toBe(false)
  })
  it('lehnt alte Zeitstempel ab (Replay)', () => {
    expect(verifyWebhookSignature({ ...vector, nowSeconds: 1756800000 + 301, signature: 'v1,cePL6RRZ5U5l9c1ik1KH+BCyH0Zd+CO0Rj2dZej25No=' })).toBe(false)
  })
})

describe('Abbildung auf paywise', () => {
  it('Geld als Dezimal-String', () => {
    expect(money(5500)).toEqual({ currency: 'EUR', value: '55.00' })
  })
  it('Rufnummer nach E.164', () => {
    expect(phoneE164('0151 234 567 89')).toBe('+4915123456789')
    expect(phoneE164('123')).toBeNull()
  })
  it('Schuldner mit Anschrift und Kontakt', () => {
    const d = debtorPayload({ id: 'm1', name: 'Mia Muster', email: 'mia@example.test', phone: '0151 23456789', street: 'Beispielstr. 1', postal_code: '72764', city: 'Reutlingen', birth_date: '2010-04-02' }, 'member')
    expect(d.person).toEqual({ first_name: 'Mia', last_name: 'Muster', birth_date: '2010-04-02' })
    expect(d.addresses).toEqual([{ street: 'Beispielstr. 1', postal_code: '72764', city: 'Reutlingen', country: 'DE', primary: true }])
    expect(d.communication_channels).toEqual([{ type: 'email', value: 'mia@example.test' }, { type: 'mobile_phone', value: '+4915123456789' }])
  })
  it('Erziehungsberechtigte ohne eigene Anschrift wohnen beim Mitglied', () => {
    const g = debtorPayload({ id: 'm1', name: 'Mia Muster', street: 'Beispielstr. 1', postal_code: '72764', city: 'Reutlingen', guardian_first_name: 'Eva', guardian_last_name: 'Muster' }, 'guardian')
    expect(g.person).toEqual({ first_name: 'Eva', last_name: 'Muster' })
    expect(g.addresses[0].street).toBe('Beispielstr. 1')
  })
  it('Forderung: Mahngebühr getrennt, Mahnungen und Verzug', () => {
    const created = Date.parse('2026-11-01T06:00:00Z') / 1000
    const c = claimPayload(
      {
        id: 'in_1', number: 'DIS5-0476', created, amount_remaining: 5900, billing_reason: 'subscription_cycle',
        lines: { data: [{ amount: 5500, period: { start: created } }, { amount: 400, metadata: { type: 'dunning_fee' } }] },
      },
      {
        contractDate: '2025-03-01',
        contractDescription: 'Mitgliedsvertrag Erwachsene 12 Monate seit 2025-03-01',
        dunning: [
          { level: 2, sent_at: '2026-11-15', deadline: '2026-11-22', invoice_ids: ['in_1'] },
          { level: 1, sent_at: '2026-11-08', deadline: '2026-11-15', invoice_ids: ['in_1'] },
          { level: 1, sent_at: '2026-10-08', deadline: '2026-10-15', invoice_ids: ['in_0'] },
        ],
        documents: [],
      },
    )
    expect(c.principal_amount).toEqual({ currency: 'EUR', value: '55.00' })
    expect(c.additional_charges).toEqual([{ type: 'reminder_fee', amount: { currency: 'EUR', value: '4.00' }, occurrence_date: '2026-11-01', subject_matter: 'Mahngebühr' }])
    expect(c.reminders).toEqual([{ date: '2026-11-08', due_date: '2026-11-15' }, { date: '2026-11-15', due_date: '2026-11-22' }])
    expect(c.document_date).toBe('2026-11-01')
    expect(c.due_date).toBe('2026-11-01')
    expect(c.delay_date).toBe('2026-11-16')
    expect(c.legal_basis.claim_type_code).toBe('H22')
    expect(c.subject_matter).toBe('Beitrag November 2026')
  })
  it('422 wird lesbar', () => {
    expect(readinessErrors({ errors: [{ field: 'additional_debtor_ids', code: 'legal_guardian_required', message: 'A legal guardian is required.' }] }))
      .toEqual(['additional_debtor_ids: A legal guardian is required.'])
  })
})

describe('paywiseConfig', () => {
  it('nimmt PAYWISE_SANDBOX_KEY als Sandbox, PAYWISE_API_KEY hat Vorrang', async () => {
    const { paywiseConfig } = await import('../paywise')
    const old = { ...process.env }
    delete process.env.PAYWISE_API_KEY; delete process.env.PAYWISE_API_URL
    process.env.PAYWISE_SANDBOX_KEY = 'test-key'
    expect(paywiseConfig()).toMatchObject({ environment: 'sandbox', baseUrl: 'https://api-sandbox.paywise.de' })
    process.env.PAYWISE_API_KEY = 'live-key'
    expect(paywiseConfig()).toMatchObject({ apiKey: 'live-key', environment: 'production', baseUrl: 'https://api.paywise.de' })
    process.env = old
  })
})
