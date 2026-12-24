import { describe, expect, it } from 'vitest'
import { calculateTotals, duplicateCandidates } from './accounting'
import type { ExpenseTransaction } from './types'

const transaction = (kind: ExpenseTransaction['kind'], amount: number, item: string): ExpenseTransaction => ({
  id: item,
  occurred_on: '2026-12-21',
  item,
  amount,
  currency: 'INR',
  kind,
  category: kind === 'transfer' ? null : 'Food',
  payment_mode: kind === 'transfer' ? 'bank' : 'card',
})

describe('accounting rules', () => {
  it('keeps expense, investment, savings, withdrawal, income and card bill transfer totals separate', () => {
    expect(calculateTotals([
      transaction('expense', 200, 'Fuel'),
      transaction('investment', 5000, 'SIP'),
      transaction('savings', 1000, 'Savings'),
      transaction('withdrawal', 400, 'Fund redemption'),
      transaction('income', 30000, 'Salary'),
      transaction('transfer', 5000, 'Card bill'),
    ])).toEqual({ income: 30000, spent: 200, invested: 5000, saved: 1000, withdrawn: 400 })
  })

  it('identifies same-day, same-amount, same-item duplicates', () => {
    const existing = transaction('expense', 25, 'Tea')
    expect(duplicateCandidates([existing], { occurred_on: existing.occurred_on, amount: 25, item: 'tea' })).toEqual([existing])
  })
})
