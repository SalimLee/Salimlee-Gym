-- =====================================================
-- 012: Inkassofälle (paywise) und Webhook-Ereignisse
-- Additiv und idempotent. Nach 011 im Supabase SQL Editor ausführen.
-- =====================================================

-- Ein Fall = ein Mitglied (Stripe-Kunde) mit allen überfälligen Rechnungen, die an paywise gehen.
CREATE TABLE IF NOT EXISTS collection_cases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    member_id UUID REFERENCES members(id) ON DELETE SET NULL,
    stripe_customer_id TEXT NOT NULL,
    stripe_invoice_ids TEXT[] NOT NULL DEFAULT '{}',
    -- draft: angelegt, noch nicht abgeschlossen (z.B. fehlende Angaben) · submitted: bei paywise in Prüfung
    -- accepted: Mandat läuft · rejected/withdrawn/expired: zurück beim Gym · closed: erledigt (bezahlt)
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'submitted', 'accepted', 'rejected', 'withdrawn', 'expired', 'closed')),
    principal_cents INTEGER NOT NULL DEFAULT 0,
    paywise_debtor_id TEXT,
    paywise_guardian_debtor_id TEXT,
    paywise_order_id TEXT,
    paywise_claim_ids JSONB NOT NULL DEFAULT '{}'::jsonb,   -- { "<stripe_invoice_id>": "<paywise_claim_id>" }
    paywise_mandate_id TEXT,
    reference_number TEXT,
    balance JSONB,                                          -- letzter Stand des Mandats (Hauptforderung, offen)
    missing_fields JSONB,                                   -- 422 von paywise: was fehlt
    last_error TEXT,
    handed_over_at TIMESTAMPTZ,
    last_event_at TIMESTAMPTZ
);

-- Höchstens ein laufender Fall je Kunde.
CREATE UNIQUE INDEX IF NOT EXISTS idx_collection_cases_open_customer
    ON collection_cases(stripe_customer_id)
    WHERE status IN ('draft', 'submitted', 'accepted');
CREATE INDEX IF NOT EXISTS idx_collection_cases_order ON collection_cases(paywise_order_id);
CREATE INDEX IF NOT EXISTS idx_collection_cases_mandate ON collection_cases(paywise_mandate_id);

DROP TRIGGER IF EXISTS update_collection_cases_updated_at ON collection_cases;
CREATE TRIGGER update_collection_cases_updated_at
    BEFORE UPDATE ON collection_cases
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE collection_cases ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins lesen Inkassofälle" ON collection_cases;
CREATE POLICY "Admins lesen Inkassofälle" ON collection_cases
    FOR SELECT USING (auth.role() = 'authenticated');

-- Webhook-Ereignisse von paywise: Duplikate erkennen (gleiche Ereignis-ID) und nachvollziehen.
CREATE TABLE IF NOT EXISTS paywise_events (
    id TEXT PRIMARY KEY,
    received_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    type TEXT NOT NULL,
    payload JSONB NOT NULL
);
ALTER TABLE paywise_events ENABLE ROW LEVEL SECURITY;
