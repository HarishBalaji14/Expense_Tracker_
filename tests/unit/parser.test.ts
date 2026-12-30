import { describe, expect, it } from 'vitest'
import { parsePhrase, parsePhraseEntries } from '../../src/lib/parser'

const now = new Date('2026-12-21T06:30:00Z') // noon in India

describe('amounts', () => {
  it.each([
    ['tea 25', 25], ['tea for 25.50', 25.5], ['₹250 tea', 250], ['rent 12000', 12000], ['Tea 25 INR', 25],
  ])('%s -> %d', (phrase, amount) => expect(parsePhrase(phrase, now).amount).toBe(amount))

  it.each(['tea', 'tea 0', ''])('does not invent an amount for %j', (phrase) => {
    expect(parsePhrase(phrase, now)).toMatchObject({ amount: null, needsReview: true })
  })
})

describe('dates', () => {
  it.each([
    ['tea 25', '2026-12-21'],
    ['tea 25 today', '2026-12-21'],
    ['tea 25 yesterday', '2026-12-20'],
    ['tea 25 day before yesterday', '2026-12-19'],
    ['tea 25 2 days ago', '2026-12-19'],
    ['tea 25 5-11-2025', '2025-11-05'],
    ['tea 25 31/02', '2026-12-21'],
  ])('%s -> %s', (phrase, date) => expect(parsePhrase(phrase, now).occurred_on).toBe(date))

  it('uses the Indian calendar day late in the UTC evening', () => {
    expect(parsePhrase('tea 25', new Date('2026-12-31T20:00:00Z')).occurred_on).toBe('2027-01-01')
  })
})

describe('type, category and payment mode', () => {
  it.each([
    ['salary 50000', 'income', null],
    ['sip 5000', 'investment', 'Investments'],
    ['redeem mutual fund 2000', 'withdrawal', 'Investments'],
    ['save 1000', 'savings', 'Savings'],
    ['card bill 4000', 'transfer', null],
    ['petrol 500', 'expense', 'Travel'],
    ['netflix 649', 'expense', 'Subscriptions'],
    ['amma 3000', 'expense', 'Family transfers'],
    ['emi 9000', 'expense', 'Debt and EMI'],
  ])('%s', (phrase, kind, category) => expect(parsePhrase(phrase, now)).toMatchObject({ kind, category }))

  it.each([
    ['cash', 'cash'], ['gpay', 'upi'], ['phonepe', 'upi'], ['paytm', 'upi'], ['card', 'card'], ['neft', 'bank'], ['', null],
  ])('payment word %j', (word, mode) => expect(parsePhrase(`tea 25 ${word}`, now).payment_mode).toBe(mode))
})

describe('multiple entries and hostile input', () => {
  it('splits on newlines and semicolons and ignores blank parts', () => {
    expect(parsePhraseEntries('tea 25;\n\ncurd 10\n', now).map((entry) => entry.amount)).toEqual([25, 10])
  })

  it.each(['<script>alert(1)</script> 5', "'; DROP TABLE transactions;-- 5", '🙂🙂 5', 'a'.repeat(5000), '---...', '9'.repeat(400)])(
    'never throws or yields a bad amount (%#)',
    (phrase) => {
      const entry = parsePhrase(phrase, now)
      expect(entry.amount === null || (Number.isFinite(entry.amount) && entry.amount > 0)).toBe(true)
      expect(entry.item.length).toBeGreaterThan(0)
    },
  )
})

describe('digit grouping', () => {
  it.each([
    ['tea 1,500', [1500]], ['rent 12,000', [12000]], ['car 1,50,000', [150000]], ['bonus 1,000,000', [1000000]],
    ['tea 1,500.50', [1500.5]], ['rent 12,000, tea 25', [12000, 25]], ['sip 5000,100 tea', [5000, 100]], ['tea 25,curd 10', [25, 10]],
  ])('%s', (phrase, amounts) => expect(parsePhraseEntries(phrase, now).map((entry) => entry.amount)).toEqual(amounts))
})

describe('slashes', () => {
  it('reads a leading date and leaves the amount alone', () => {
    expect(parsePhrase('05/11 tea 25', now)).toMatchObject({ item: 'Tea', amount: 25, occurred_on: '2026-11-05' })
  })
  it('still separates words joined by a slash', () => {
    expect(parsePhrase('tea/snacks 25', now)).toMatchObject({ item: 'Tea Snacks', category: 'Food' })
  })
})

describe('credit cards', () => {
  it.each(['groceries 500 credit card', 'petrol 900 by credit card', 'tea 25 credit card yesterday'])('%s is a purchase', (phrase) => {
    expect(parsePhrase(phrase, now)).toMatchObject({ kind: 'expense', payment_mode: 'card' })
  })
  it.each(['credit card 4330', 'paid credit card 4330', 'credit card bill 4000', 'card bill 4000', 'credit card payment 4000 upi'])('%s settles the card', (phrase) => {
    expect(parsePhrase(phrase, now).kind).toBe('transfer')
  })
})
