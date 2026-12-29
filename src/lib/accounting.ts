import type { ExpenseTransaction, TransactionKind } from './types'

export interface PeriodTotals {
  income: number
  spent: number
  invested: number
  saved: number
  withdrawn: number
}

export function calculateTotals(transactions: ExpenseTransaction[]): PeriodTotals {
  return transactions.reduce<PeriodTotals>((totals, transaction) => {
    // Money back onto a credit card is a refund of spending, not earnings.
    if (transaction.kind === 'income' && transaction.card_id) totals.spent -= transaction.amount
    else if (transaction.kind === 'income') totals.income += transaction.amount
    if (transaction.kind === 'expense') totals.spent += transaction.amount
    if (transaction.kind === 'investment') totals.invested += transaction.amount
    if (transaction.kind === 'savings') totals.saved += transaction.amount
    if (transaction.kind === 'withdrawal') totals.withdrawn += transaction.amount
    return totals
  }, { income: 0, spent: 0, invested: 0, saved: 0, withdrawn: 0 })
}

export function isSpending(transaction: ExpenseTransaction): boolean {
  return transaction.kind === 'expense'
}

/** Which entries an "Ask your data" question is about. It never adds different types together. */
export function questionFilter(question: string, categories: string[]): { kind: TransactionKind; category: string | null } {
  const text = question.toLocaleLowerCase('en-IN')
  const named = categories.find((category) => text.includes(category.toLocaleLowerCase('en-IN'))) ?? null
  const kind: TransactionKind = /invest/.test(text) ? 'investment'
    : /income|earn|salary/.test(text) ? 'income'
      : /withdr[ae]w/.test(text) ? 'withdrawal'
        : /\bsav(?:e|ed|ing|ings)\b/.test(text) ? 'savings'
          : /card bill|transferred/.test(text) ? 'transfer'
            : named === 'Other income' ? 'income' : 'expense'
  // "How much did I save" means the savings type, whatever category each entry has.
  const category = (kind === 'savings' && named === 'Savings') || (kind === 'investment' && named === 'Investments') ? null : named
  return { kind, category }
}

export function duplicateCandidates(transactions: ExpenseTransaction[], candidate: Pick<ExpenseTransaction, 'occurred_on' | 'amount' | 'item'>): ExpenseTransaction[] {
  const item = candidate.item.trim().toLocaleLowerCase('en-IN')
  return transactions.filter((transaction) =>
    transaction.occurred_on === candidate.occurred_on &&
    transaction.amount === candidate.amount &&
    transaction.item.trim().toLocaleLowerCase('en-IN') === item,
  )
}
