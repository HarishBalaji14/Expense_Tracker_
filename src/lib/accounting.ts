import type { ExpenseTransaction } from './types'

export interface PeriodTotals {
  income: number
  spent: number
  invested: number
  saved: number
  withdrawn: number
}

export function calculateTotals(transactions: ExpenseTransaction[]): PeriodTotals {
  return transactions.reduce<PeriodTotals>((totals, transaction) => {
    if (transaction.kind === 'income') totals.income += transaction.amount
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

export function duplicateCandidates(transactions: ExpenseTransaction[], candidate: Pick<ExpenseTransaction, 'occurred_on' | 'amount' | 'item'>): ExpenseTransaction[] {
  const item = candidate.item.trim().toLocaleLowerCase('en-IN')
  return transactions.filter((transaction) =>
    transaction.occurred_on === candidate.occurred_on &&
    transaction.amount === candidate.amount &&
    transaction.item.trim().toLocaleLowerCase('en-IN') === item,
  )
}
