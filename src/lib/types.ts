export type TransactionKind = 'income' | 'expense' | 'investment' | 'savings' | 'withdrawal' | 'transfer'
export type PaymentMode = 'cash' | 'upi' | 'card' | 'bank' | 'other'

export interface CreditCard {
  id: string
  name: string
  credit_limit: number
  billing_day: number
  due_day: number
  /** What was owed before opening_date. */
  opening_balance: number
  opening_date: string
}

export interface ExpenseTransaction {
  id: string
  user_id?: string
  occurred_on: string
  item: string
  amount: number
  currency: string
  kind: TransactionKind
  category: string | null
  payment_mode: PaymentMode | null
  notes?: string | null
  source?: string
  import_batch_id?: string | null
  /** Credit card bought on, or whose bill this pays. A debit card has none. */
  card_id?: string | null
  created_at?: string
}

export interface ParsedEntry {
  item: string
  amount: number | null
  occurred_on: string
  kind: TransactionKind
  category: string | null
  payment_mode: PaymentMode | null
  needsReview: boolean
  card_id?: string | null
  originalPhrase: string
}
