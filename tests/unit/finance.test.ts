import { describe, expect, it } from 'vitest'
import { calculateTotals, duplicateCandidates, isSpending } from '../../src/lib/accounting'
import { compareMonthlySpending, getCalendarMonthKeys } from '../../src/lib/month-comparison'
import type { ExpenseTransaction } from '../../src/lib/types'

const tx = (over: Partial<ExpenseTransaction> = {}): ExpenseTransaction => ({
  id: 'x', occurred_on: '2026-12-10', item: 'Tea', amount: 10, currency: 'INR', kind: 'expense',
  category: 'Food', payment_mode: 'upi', ...over,
})

describe('accounting', () => {
  it('is zero for an empty ledger', () => {
    expect(calculateTotals([])).toEqual({ income: 0, spent: 0, invested: 0, saved: 0, withdrawn: 0 })
  })
  it('counts only expenses as spending', () => {
    expect(['income', 'expense', 'investment', 'savings', 'withdrawal', 'transfer'].filter((kind) => isSpending(tx({ kind: kind as ExpenseTransaction['kind'] })))).toEqual(['expense'])
  })
  it('matches duplicates only on date AND amount AND item', () => {
    const list = [tx()]
    expect(duplicateCandidates(list, { occurred_on: '2026-12-10', amount: 10, item: '  TEA ' })).toHaveLength(1)
    for (const change of [{ occurred_on: '2026-12-11' }, { amount: 11 }, { item: 'Coffee' }]) {
      expect(duplicateCandidates(list, { occurred_on: '2026-12-10', amount: 10, item: 'Tea', ...change })).toHaveLength(0)
    }
  })
})

describe('month comparison', () => {
  it('is empty without data', () => {
    expect(compareMonthlySpending([], '2026-12', '2026-11')).toEqual({ currentTotal: 0, previousTotal: 0, currentSavings: 0, previousSavings: 0, categories: [] })
  })
  it('labels a missing category and ignores other months', () => {
    const result = compareMonthlySpending([tx({ category: null }), tx({ occurred_on: '2026-09-01' })], '2026-12', '2026-11')
    expect(result.categories).toEqual([{ category: 'Uncategorized', current: 10, previous: 0, change: 10, percentChange: null }])
  })
  it('switches month at Indian midnight', () => {
    expect(getCalendarMonthKeys(new Date('2026-11-30T18:29:59Z')).current).toBe('2026-11')
    expect(getCalendarMonthKeys(new Date('2026-11-30T18:30:00Z')).current).toBe('2026-12')
  })
})
