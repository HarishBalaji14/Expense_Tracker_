import { describe, expect, it } from 'vitest'
import { calculateTotals } from '../../src/lib/accounting'
import { assignCard, billingDate, cardSummary, dueDateAfter } from '../../src/lib/cards'
import { previewCsv } from '../../src/lib/importer'
import { parsePhrase } from '../../src/lib/parser'
import type { CreditCard, ExpenseTransaction, TransactionKind } from '../../src/lib/types'

const sbi: CreditCard = { id: 'sbi', name: 'SBI SimplyClick', credit_limit: 20000, billing_day: 21, due_day: 10, opening_balance: 0, opening_date: '2026-10-21' }
let id = 0
const tx = (occurred_on: string, amount: number, kind: TransactionKind = 'expense', card_id: string | null = 'sbi'): ExpenseTransaction =>
  ({ id: String(id++), item: 'x', occurred_on, amount, kind, currency: 'INR', category: null, payment_mode: 'card', card_id })

describe('billing cycle', () => {
  it.each([
    ['2026-12-20', '2026-11-21'], ['2026-12-21', '2026-12-21'], ['2026-12-31', '2026-12-21'], ['2027-01-20', '2026-12-21'], ['2027-01-21', '2027-01-21'],
  ])('on %s the cycle started %s', (date, start) => expect(billingDate(21, date)).toBe(start))

  it('is due on the first due day after the statement', () => {
    expect(dueDateAfter(10, '2026-12-21')).toBe('2027-01-10')
    expect(dueDateAfter(20, '2026-12-01')).toBe('2026-12-20')
    expect(dueDateAfter(21, '2026-12-21')).toBe('2027-01-21')
  })

  it('bills the 21st to the 20th together and leaves later spending unbilled', () => {
    const summary = cardSummary(sbi, [tx('2026-11-21', 1000), tx('2026-12-20', 2000), tx('2026-12-21', 500)], '2026-12-29')
    expect(summary).toMatchObject({ owed: 3500, billed: 3000, unbilled: 500, overdue: 0, dueDate: '2027-01-10', nextStatementDate: '2027-01-21', available: 16500 })
  })

  it('a payment clears the billed amount first', () => {
    const rows = [tx('2026-12-01', 3000), tx('2026-12-22', 500), tx('2026-12-25', 3200, 'transfer')]
    expect(cardSummary(sbi, rows, '2026-12-29')).toMatchObject({ owed: 300, billed: 0, unbilled: 300, dueDate: null })
  })

  it('marks an unpaid statement overdue after its due date, even once the next is issued', () => {
    const rows = [tx('2026-11-01', 1000), tx('2026-12-01', 2000)]
    expect(cardSummary(sbi, rows, '2026-12-10').overdue).toBe(0)
    expect(cardSummary(sbi, rows, '2026-12-11').overdue).toBe(1000)
    expect(cardSummary(sbi, rows, '2026-12-25')).toMatchObject({ billed: 3000, overdue: 1000 })
    expect(cardSummary(sbi, rows, '2027-01-11').overdue).toBe(3000)
  })

  it('counts the opening balance, ignores entries before tracking, other cards, debit and the future', () => {
    const card = { ...sbi, opening_balance: 750, opening_date: '2026-12-21' }
    const rows = [tx('2026-12-01', 999), tx('2026-12-22', 100), tx('2026-12-22', 50, 'expense', 'other'), tx('2026-12-22', 60, 'expense', null), tx('2027-02-01', 70)]
    expect(cardSummary(card, rows, '2026-12-29')).toMatchObject({ owed: 850, billed: 750, unbilled: 100 })
  })

  it('shows an overpayment as credit and adds paise exactly', () => {
    expect(cardSummary(sbi, [tx('2026-12-22', 100), tx('2026-12-23', 150, 'transfer')], '2026-12-29').owed).toBe(-50)
    expect(cardSummary(sbi, [tx('2026-12-22', 0.1), tx('2026-12-22', 0.2), tx('2026-12-23', 0.3, 'transfer')], '2026-12-29').owed).toBe(0)
  })

  it('treats money back onto the card as a refund, not income', () => {
    expect(calculateTotals([tx('2026-12-22', 500), tx('2026-12-23', 100, 'income')])).toMatchObject({ spent: 400, income: 0 })
  })
})

describe('which card', () => {
  const other: CreditCard = { ...sbi, id: 'hdfc', name: 'HDFC Regalia' }
  const assign = (phrase: string, cards = [sbi]) => {
    const parsed = parsePhrase(phrase)
    return { kind: parsed.kind, ...assignCard(phrase, parsed.kind, parsed.payment_mode, cards) }
  }

  it.each(['groceries 500 card', 'groceries 500 credit card', 'groceries 500 cc', 'groceries 500 simplyclick card'])('%s is bought on the card', (phrase) => {
    expect(assign(phrase)).toEqual({ kind: 'expense', card_id: 'sbi', payment_mode: 'card' })
  })

  it.each(['groceries 500 debit card', 'groceries 500 upi', 'sbi sip 5000'])('%s is not', (phrase) => {
    expect(assign(phrase).card_id).toBeNull()
  })

  it.each(['credit card 4330', 'credit card bill 4000', 'sbi card bill 4000', 'cc bill 4000'])('%s pays the card', (phrase) => {
    expect(assign(phrase)).toMatchObject({ kind: 'transfer', card_id: 'sbi' })
    expect(assign(phrase).payment_mode).not.toBe('card')
  })

  it('needs a name when there are several cards', () => {
    expect(assign('tea 20 card', [sbi, other]).card_id).toBeNull()
    expect(assign('tea 20 hdfc card', [sbi, other]).card_id).toBe('hdfc')
  })

  it('does nothing without a card set up', () => {
    expect(assign('tea 20 card', [])).toMatchObject({ card_id: null, payment_mode: 'card' })
  })

  it('counts a utility bill payment as spending', () => {
    expect(parsePhrase('electricity bill payment 900')).toMatchObject({ kind: 'expense', category: 'Rent and utilities' })
  })

  it('an exported debit card row is not moved to a credit card on import', () => {
    const [debit, credit] = previewCsv('Date,Item,Amount,Payment mode,Card\n2026-12-01,A,1,card,\n2026-12-01,B,2,card,SBI SimplyClick')
    expect(assignCard(`${debit.item} ${debit.card_hint}`, debit.kind, debit.payment_mode, [sbi]).card_id).toBeNull()
    expect(assignCard(`${credit.item} ${credit.card_hint}`, credit.kind, credit.payment_mode, [sbi]).card_id).toBe('sbi')
  })
})
