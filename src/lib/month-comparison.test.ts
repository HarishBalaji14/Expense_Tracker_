import { describe, expect, it } from 'vitest'
import { compareMonthlySpending, getCalendarMonthKeys } from './month-comparison'
import type { ExpenseTransaction } from './types'

const transaction = (month: string, kind: ExpenseTransaction['kind'], amount: number, category: string | null): ExpenseTransaction => ({
  id: `${month}-${kind}-${amount}-${category}`,
  occurred_on: `${month}-12`,
  item: category ?? kind,
  amount,
  currency: 'INR',
  kind,
  category,
  payment_mode: 'upi',
})

describe('monthly comparison', () => {
  it('uses the entire previous calendar month, including year boundaries', () => {
    expect(getCalendarMonthKeys(new Date('2027-01-01T00:00:00Z'))).toEqual({ current: '2027-01', previous: '2026-12' })
  })

  it('compares expense categories and savings separately while ignoring transfers', () => {
    const result = compareMonthlySpending([
      transaction('2026-11', 'expense', 100, 'Food'),
      transaction('2026-11', 'expense', 200, 'Travel'),
      transaction('2026-11', 'savings', 50, 'Savings'),
      transaction('2026-12', 'expense', 150, 'Food'),
      transaction('2026-12', 'expense', 90, 'Home'),
      transaction('2026-12', 'savings', 100, 'Savings'),
      transaction('2026-12', 'transfer', 500, null),
    ], '2026-12', '2026-11')

    expect(result).toMatchObject({
      currentTotal: 240,
      previousTotal: 300,
      currentSavings: 100,
      previousSavings: 50,
    })
    expect(result.categories).toEqual([
      { category: 'Food', current: 150, previous: 100, change: 50, percentChange: 50 },
      { category: 'Home', current: 90, previous: 0, change: 90, percentChange: null },
      { category: 'Travel', current: 0, previous: 200, change: -200, percentChange: -100 },
    ])
  })
})
