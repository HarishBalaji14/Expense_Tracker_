-- Adds credit cards. Safe to run more than once. Run as the database administrator.
CREATE TABLE IF NOT EXISTS credit_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (length(trim(name)) BETWEEN 1 AND 60),
  credit_limit numeric(14,2) NOT NULL CHECK (credit_limit > 0),
  billing_day smallint NOT NULL CHECK (billing_day BETWEEN 1 AND 28),
  due_day smallint NOT NULL CHECK (due_day BETWEEN 1 AND 28),
  opening_balance numeric(14,2) NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
  opening_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS card_id uuid REFERENCES credit_cards(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS transactions_card_idx ON transactions (card_id) WHERE card_id IS NOT NULL;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'paisa_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON credit_cards TO paisa_app;
  END IF;
END $$;
