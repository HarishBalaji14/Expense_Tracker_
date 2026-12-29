\getenv app_db_password APP_DB_PASSWORD
CREATE ROLE paisa_app LOGIN PASSWORD :'app_db_password';

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE transaction_kind AS ENUM ('income', 'expense', 'investment', 'savings', 'withdrawal', 'transfer');
CREATE TYPE payment_mode AS ENUM ('cash', 'upi', 'card', 'bank', 'other');

CREATE TABLE app_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  salary_cycle_start_day smallint NOT NULL DEFAULT 1 CHECK (salary_cycle_start_day BETWEEN 1 AND 28),
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  currency text NOT NULL DEFAULT 'INR',
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO app_settings (id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (length(trim(name)) BETWEEN 1 AND 80),
  kind transaction_kind NOT NULL DEFAULT 'expense',
  active boolean NOT NULL DEFAULT true,
  sort_order smallint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO categories (name, sort_order, kind) VALUES
  ('Food', 1, 'expense'), ('Household', 2, 'expense'), ('Family transfers', 3, 'expense'), ('Rent and utilities', 4, 'expense'),
  ('Personal', 5, 'expense'), ('Gifts', 6, 'expense'), ('Travel', 7, 'expense'), ('Vehicle', 8, 'expense'),
  ('Subscriptions', 9, 'expense'), ('Giving', 10, 'expense'), ('Investments', 11, 'investment'), ('Savings', 12, 'savings'), ('Debt and EMI', 13, 'expense'),
  ('Salary', 14, 'income'), ('Other income', 15, 'income')
ON CONFLICT (name) DO NOTHING;

CREATE TABLE import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  filename text NOT NULL,
  status text NOT NULL DEFAULT 'imported' CHECK (status IN ('imported', 'failed')),
  row_count integer NOT NULL CHECK (row_count >= 0),
  imported_count integer NOT NULL CHECK (imported_count >= 0),
  source_total numeric(14,2),
  imported_total numeric(14,2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE credit_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (length(trim(name)) BETWEEN 1 AND 60),
  credit_limit numeric(14,2) NOT NULL CHECK (credit_limit > 0),
  billing_day smallint NOT NULL CHECK (billing_day BETWEEN 1 AND 28),
  due_day smallint NOT NULL CHECK (due_day BETWEEN 1 AND 28),
  opening_balance numeric(14,2) NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
  opening_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_on date NOT NULL,
  item text NOT NULL CHECK (length(trim(item)) BETWEEN 1 AND 160),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  kind transaction_kind NOT NULL,
  category_name text,
  payment_mode payment_mode,
  notes text,
  source text NOT NULL DEFAULT 'manual',
  card_id uuid REFERENCES credit_cards(id) ON DELETE SET NULL,
  import_batch_id uuid REFERENCES import_batches(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX transactions_date_idx ON transactions (occurred_on DESC, created_at DESC);
CREATE INDEX transactions_kind_date_idx ON transactions (kind, occurred_on DESC);
CREATE INDEX transactions_import_batch_idx ON transactions (import_batch_id) WHERE import_batch_id IS NOT NULL;

CREATE INDEX transactions_card_idx ON transactions (card_id) WHERE card_id IS NOT NULL;

CREATE TABLE keyword_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phrase text NOT NULL,
  normalized_match text NOT NULL UNIQUE CHECK (length(trim(normalized_match)) > 0),
  item text,
  category_name text,
  kind transaction_kind,
  payment_mode payment_mode,
  priority smallint NOT NULL DEFAULT 100,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  original_phrase text NOT NULL,
  normalized_item text NOT NULL UNIQUE CHECK (length(trim(normalized_item)) > 0),
  item text NOT NULL,
  category_name text,
  kind transaction_kind NOT NULL,
  payment_mode payment_mode,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE budgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_name text NOT NULL,
  period_type text NOT NULL CHECK (period_type IN ('calendar_month', 'salary_cycle')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (category_name, period_type)
);

CREATE TABLE app_sessions (
  token_hash char(64) PRIMARY KEY,
  email text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX app_sessions_expiry_idx ON app_sessions (expires_at);

SELECT format('GRANT CONNECT ON DATABASE %I TO paisa_app', current_database()) \gexec
GRANT USAGE ON SCHEMA public TO paisa_app;
GRANT USAGE ON TYPE transaction_kind, payment_mode TO paisa_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO paisa_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO paisa_app;
