import { describe, expect, it } from 'vitest'
import { parsePhrase, parsePhraseEntries } from './parser'

const today = new Date(2026, 11, 21, 12)

describe('phrase parser', () => {
  it('parses an item and amount, defaulting to today and INR-compatible values', () => {
    expect(parsePhrase('tea for 25', today)).toMatchObject({
      item: 'Tea',
      amount: 25,
      occurred_on: '2026-12-21',
      category: 'Food',
    })
  })

  it('parses relative dates, Tamil transliteration, and payment mode', () => {
    expect(parsePhrase('paruppu 120 yesterday UPI', today)).toMatchObject({
      item: 'Lentils',
      amount: 120,
      occurred_on: '2026-12-20',
      category: 'Food',
      payment_mode: 'upi',
    })
  })

  it('returns a missing amount and category for clarification instead of guessing', () => {
    expect(parsePhrase('new thing', today)).toMatchObject({
      amount: null,
      category: null,
      needsReview: true,
    })
  })

  it('splits a phrase containing multiple entries', () => {
    expect(parsePhraseEntries('sip 5000, curd 10', today)).toHaveLength(2)
  })

  it('keeps savings and card-bill transfers separate from expenses and income', () => {
    expect(parsePhrase('savings 5000', today)).toMatchObject({ kind: 'savings', category: 'Savings' })
    expect(parsePhrase('credit bill 4000', today)).toMatchObject({ kind: 'transfer', category: null })
  })
})
