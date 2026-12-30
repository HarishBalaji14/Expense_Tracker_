import { afterEach, describe, expect, it, vi } from 'vitest'
import { questionFilter } from '../../src/lib/accounting'
import { parseCsv, stripFormulaGuard, toCsv } from '../../src/lib/csv'
import { previewCsv } from '../../src/lib/importer'

const csv = (...lines: string[]) => lines.join('\n')
afterEach(() => vi.useRealTimers())

describe('import columns', () => {
  it('uses the Description column, not "Transaction Date", as the item', () => {
    expect(previewCsv(csv('Transaction Date,Description,Amount', '2026-12-01,Tea,25'))[0]).toMatchObject({ item: 'Tea', occurred_on: '2026-12-01' })
  })

  it('does not read "Value Date" or "Transaction ID" as the amount or item', () => {
    const [row] = previewCsv(csv('Value Date,Transaction ID,Transaction Type,Narration,Withdrawal Amount', '01/12/2026,9981,expense,Tea,25'))
    expect(row).toMatchObject({ item: 'Tea', amount: 25, occurred_on: '2026-12-01' })
  })
})

describe('import dates', () => {
  const date = (cell: string) => previewCsv(csv('Date,Description,Amount', `"${cell}",Tea,25`))[0].occurred_on

  it.each([
    ['5 Dec 2026', '2026-12-05'], ['05-Dec-26', '2026-12-05'], ['December 5, 2026', '2026-12-05'], ['Sat, 5th Dec 2026', '2026-12-05'],
    ['05.12.2026', '2026-12-05'], ['05/12/2026 10:30', '2026-12-05'], ['2026/12/05', '2026-12-05'], ['2026-12-05T23:00:00Z', '2026-12-05'],
  ])('reads %s', (cell, expected) => expect(date(cell)).toBe(expected))

  it.each(['31/02/2026', '2026-13-01', '31 Feb 2026', 'yesterday', '12345'])('leaves %s empty for the owner to fix', (cell) => {
    expect(date(cell)).toBe('')
  })

  it('dates an undated row with today in India, even before 05:30', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-20T20:00:00Z')) // 01:30 on the 21st in India
    expect(previewCsv(csv('Description,Amount', 'Tea,25'))[0].occurred_on).toBe('2026-12-21')
  })
})

describe('CSV text', () => {
  it('keeps a quoted cell that contains a line break', () => {
    expect(previewCsv(csv('Date,Description,Amount', '2026-12-01,"Tea\nand snacks",25', '2026-12-02,Bus,40')).map((row) => row.item)).toEqual(['Tea\nand snacks', 'Bus'])
  })

  it('treats a quote inside a cell as text', () => {
    expect(parseCsv('5" pipe,10\nBus,40')).toEqual([['5" pipe', '10'], ['Bus', '40']])
  })

  it('refuses a file with an unclosed quote instead of dropping rows', () => {
    expect(() => parseCsv('a,b\n"Tea,25\nBus,40')).toThrow(/never closed/)
  })

  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\tx'])('neutralises the formula %j and restores it on import', (value) => {
    expect(toCsv([[value]])).toBe(`"'${value}"`)
    expect(stripFormulaGuard(`'${value}`)).toBe(value)
  })

  it('leaves numbers and ordinary text alone', () => {
    expect(toCsv([["'quoted' tea", -5]])).toBe(`"'quoted' tea","-5"`)
  })
})

describe('ask your data', () => {
  const categories = ['Food', 'Savings', 'Investments', 'Salary', 'Other income']
  it.each([
    ['how much did I save', 'savings', null], ['total savings this month', 'savings', null],
    ['how much did I spend on food', 'expense', 'Food'], ['food last month', 'expense', 'Food'], ['total last month', 'expense', null],
    ['how much did I invest', 'investment', null], ['my salary', 'income', 'Salary'], ['what did I earn', 'income', null],
    ['how much did I withdraw', 'withdrawal', null],
  ])('%s', (question, kind, category) => {
    expect(questionFilter(question, categories)).toEqual({ kind, category })
  })
})
