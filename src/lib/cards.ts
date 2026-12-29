import type { CreditCard, ExpenseTransaction, PaymentMode, TransactionKind } from './types'

/** A bill payment or refund lowers what is owed; anything else on the card raises it. */
export const reducesDues = (kind: TransactionKind) => kind === 'transfer' || kind === 'income'

/** Whether an entry was bought on a credit card (not a debit card, not a bill payment). */
export const isCreditPurchase = (entry: Pick<ExpenseTransaction, 'card_id' | 'kind'>) => Boolean(entry.card_id) && !reducesDues(entry.kind)

// Days are limited to 1-28, so every month has them.
const dayOfMonth = (year: number, monthIndex: number, day: number) => new Date(Date.UTC(year, monthIndex, day)).toISOString().slice(0, 10)

/** The latest billing date on or before `date`, moved by `offset` months. A cycle starts on it. */
export function billingDate(billingDay: number, date: string, offset = 0): string {
  const [year, month, day] = date.split('-').map(Number)
  return dayOfMonth(year, month - 1 - (day < billingDay ? 1 : 0) + offset, billingDay)
}

/** The first due day after a statement date. */
export function dueDateAfter(dueDay: number, statementDate: string): string {
  const [year, month, day] = statementDate.split('-').map(Number)
  return dayOfMonth(year, month - 1 + (dueDay > day ? 0 : 1), dueDay)
}

export interface CardSummary {
  /** Everything owed today. Negative means the card is in credit. */
  owed: number
  /** Still unpaid from statements already issued. */
  billed: number
  /** Spent in the current cycle, not yet on a statement. */
  unbilled: number
  overdue: number
  dueDate: string | null
  nextStatementDate: string
  available: number
}

export function cardSummary(card: CreditCard, transactions: ExpenseTransaction[], today: string): CardSummary {
  const entries = transactions.filter((item) => item.card_id === card.id && item.occurred_on >= card.opening_date && item.occurred_on <= today)
  // Whole paise, so repeated addition cannot leave a fraction of a paisa owed.
  const paise = (amount: number) => Math.round(amount * 100)
  const sum = (rows: ExpenseTransaction[]) => rows.reduce((total, row) => total + paise(row.amount), 0)
  const charges = entries.filter((item) => !reducesDues(item.kind))
  const credits = sum(entries.filter((item) => reducesDues(item.kind)))
  const opening = paise(card.opening_balance)

  const statement = billingDate(card.billing_day, today)
  const previous = billingDate(card.billing_day, today, -1)
  const owed = opening + sum(charges) - credits
  // Payments clear the oldest dues first.
  const billed = Math.max(0, opening + sum(charges.filter((item) => item.occurred_on < statement)) - credits)
  const dueDate = billed > 0 ? dueDateAfter(card.due_day, statement) : null
  const older = Math.max(0, (card.opening_date <= previous ? opening : 0) + sum(charges.filter((item) => item.occurred_on < previous)) - credits)
  const overdue = dueDate && today > dueDate ? billed : older

  return {
    owed: owed / 100,
    billed: billed / 100,
    unbilled: Math.max(0, owed - billed) / 100,
    overdue: Math.min(overdue, billed) / 100,
    dueDate,
    nextStatementDate: billingDate(card.billing_day, today, 1),
    available: (paise(card.credit_limit) - owed) / 100,
  }
}

const GENERIC_WORDS = new Set(['card', 'credit', 'bank', 'the'])

/** Works out which credit card a phrase or imported row refers to, if any. */
export function assignCard(
  text: string, kind: TransactionKind, paymentMode: PaymentMode | null, cards: CreditCard[],
): { card_id: string | null; payment_mode: PaymentMode | null } {
  const lowered = text.toLocaleLowerCase('en-IN')
  if (/\bdebit\b/.test(lowered)) return { card_id: null, payment_mode: paymentMode }
  const mentionsCard = paymentMode === 'card' || /\b(credit card|card bill|credit bill|cc)\b/.test(lowered)
  const words = new Set(lowered.split(/[^a-z0-9]+/))
  const card = cards.find((item) => lowered.includes(item.name.toLocaleLowerCase('en-IN')))
    // Part of a name ("sbi") counts only alongside "card", as banks are named for other things too.
    ?? (mentionsCard ? cards.find((item) => item.name.toLocaleLowerCase('en-IN').split(/[^a-z0-9]+/).some((word) => word.length > 2 && !GENERIC_WORDS.has(word) && words.has(word))) : undefined)
    ?? (mentionsCard && cards.length === 1 ? cards[0] : undefined)
  if (!card) return { card_id: null, payment_mode: paymentMode }
  // For a bill payment the mode says how the bill was paid, which is never by that card.
  if (kind === 'transfer') return { card_id: card.id, payment_mode: paymentMode === 'card' ? null : paymentMode }
  return { card_id: card.id, payment_mode: 'card' }
}
