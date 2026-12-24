ALTER TYPE transaction_kind ADD VALUE IF NOT EXISTS 'savings';

INSERT INTO categories (name, kind, sort_order)
VALUES ('Savings', 'savings', 12)
ON CONFLICT (name) DO UPDATE SET kind = EXCLUDED.kind;

UPDATE categories SET kind = 'investment' WHERE name = 'Investments';
UPDATE categories SET kind = 'income' WHERE name IN ('Salary', 'Other income');

UPDATE transactions
SET kind = 'investment'
WHERE kind = 'expense' AND category_name = 'Investments';

UPDATE transactions
SET kind = 'transfer', category_name = NULL
WHERE kind = 'income'
  AND occurred_on IN ('2026-12-01', '2026-12-22')
  AND (item, amount) IN (('Credit Bill', 4000), ('Credit Card', 4330));
