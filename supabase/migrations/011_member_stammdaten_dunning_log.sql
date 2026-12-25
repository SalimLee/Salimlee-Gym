-- =====================================================
-- 011: Stammdaten für das Inkasso (paywise) und Mahnprotokoll
-- Additiv und idempotent. Einmal im Supabase SQL Editor ausführen.
-- Der Code läuft auch ohne diese Migration: Fehlen Spalten oder Tabelle,
-- laufen nur die neuen Schreibvorgänge ins Leere (mit Warnung im Log).
-- =====================================================

-- Anschrift, Geburtsdatum und Erziehungsberechtigte standen bisher nur im Vertrags-PDF.
-- paywise verlangt je Schuldner eine vollständige Postanschrift, bei Minderjährigen
-- auch Geburtsdatum und die Erziehungsberechtigten.
ALTER TABLE members ADD COLUMN IF NOT EXISTS street TEXT;
ALTER TABLE members ADD COLUMN IF NOT EXISTS postal_code TEXT;
ALTER TABLE members ADD COLUMN IF NOT EXISTS city TEXT;
ALTER TABLE members ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT 'DE';
ALTER TABLE members ADD COLUMN IF NOT EXISTS birth_date DATE;
ALTER TABLE members ADD COLUMN IF NOT EXISTS guardian_first_name TEXT;
ALTER TABLE members ADD COLUMN IF NOT EXISTS guardian_last_name TEXT;
ALTER TABLE members ADD COLUMN IF NOT EXISTS guardian_street TEXT;
ALTER TABLE members ADD COLUMN IF NOT EXISTS guardian_postal_code TEXT;
ALTER TABLE members ADD COLUMN IF NOT EXISTS guardian_city TEXT;

-- Mahnprotokoll: jede verschickte Mahnung mit Datum und Frist. paywise übernimmt diese
-- Historie als Nachweis der vorgerichtlichen Mahnungen; in Stripe steht nur die letzte.
CREATE TABLE IF NOT EXISTS dunning_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    stripe_customer_id TEXT NOT NULL,
    member_id UUID REFERENCES members(id) ON DELETE SET NULL,
    level SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 3),
    sent_at DATE NOT NULL,
    deadline DATE NOT NULL,
    invoice_ids TEXT[] NOT NULL DEFAULT '{}',
    amount_cents INTEGER NOT NULL,
    resend_id TEXT,
    UNIQUE (stripe_customer_id, level, sent_at)
);

CREATE INDEX IF NOT EXISTS idx_dunning_events_customer ON dunning_events(stripe_customer_id);
CREATE INDEX IF NOT EXISTS idx_dunning_events_member ON dunning_events(member_id);

ALTER TABLE dunning_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins lesen Mahnprotokoll" ON dunning_events;
CREATE POLICY "Admins lesen Mahnprotokoll" ON dunning_events
    FOR SELECT USING (auth.role() = 'authenticated');
