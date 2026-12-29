import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { importPreviewTotal, previewCsv, previewCsvDetails, previewWorkbook, toImportedTransaction } from '../../src/lib/importer'

const csv = (...lines: string[]) => lines.join('\r\n')

async function workbookBuffer(build: (workbook: ExcelJS.Workbook) => void): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook()
  build(workbook)
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer())
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

describe('CSV parsing', () => {
  it('handles a BOM, CRLF, escaped quotes and preamble lines', () => {
    const [row] = previewCsv(`\uFEFF${csv('My bank', 'Exported', 'Date,Description,Amount', '2026-12-01,"The ""Good"" Cafe",120')}`)
    expect(row).toMatchObject({ item: 'The "Good" Cafe', amount: 120, occurred_on: '2026-12-01' })
  })

  it.each([
    ['"₹1,250.50"', 1250.5], ['Rs.500', 500], ['INR 75', 75], ['500 Rs', 500], ['(40)', 40], ['-40', 40],
  ])('reads amount %s', (cell, amount) => {
    expect(previewCsv(csv('Date,Description,Amount', `2026-12-01,X,${cell}`))[0].amount).toBe(amount)
  })

  it('skips rows without an item or a usable amount', () => {
    expect(previewCsv(csv('Date,Description,Amount', '2026-12-01,,10', '2026-12-01,Zero,0', '2026-12-01,Text,abc'))).toEqual([])
  })

  it.each(['', 'Date,Description,Amount', csv('foo,bar', '1,2')])('returns nothing for unusable input %#', (input) => {
    expect(previewCsvDetails(input)).toEqual({ rows: [], sourceTotal: null })
  })

  it('treats credit-only rows as income and debit rows as expense', () => {
    const rows = previewCsv(csv('Date,Description,Debit,Credit', '2026-12-01,Rent,100,', '2026-12-02,Refund,,50'))
    expect(rows.map((row) => [row.kind, row.amount])).toEqual([['expense', 100], ['income', 50]])
  })

  it('normalises day-first dates', () => {
    expect(previewCsv(csv('Date,Description,Amount', '5/3/26,X,1'))[0].occurred_on).toBe('2026-03-05')
  })

  it('handles the 5,000 row server limit quickly', () => {
    const rows = previewCsv(csv('Date,Description,Amount', ...Array.from({ length: 5000 }, (_, i) => `2026-12-01,Item ${i},1`)))
    expect(rows).toHaveLength(5000)
    expect(new Set(rows.map((row) => row.id)).size).toBe(5000)
    expect(importPreviewTotal(rows)).toBe(5000)
  })
})

describe('workbook parsing', () => {
  it('reads rich text, formula, hyperlink and date cells, and ignores unrelated sheets', async () => {
    const rows = await previewWorkbook(await workbookBuffer((workbook) => {
      workbook.addWorksheet('Notes').addRow(['hello'])
      const sheet = workbook.addWorksheet('Data')
      sheet.addRow(['Date', 'Description', 'Amount'])
      sheet.addRow([new Date('2026-12-05T00:00:00Z'), { richText: [{ text: 'Te' }, { text: 'a' }] }, { formula: '10+15', result: 25 }])
      sheet.addRow(['2026-12-06', { text: 'Shop', hyperlink: 'https://example.com' }, 5])
    }))
    expect(rows.map((row) => [row.item, row.amount, row.occurred_on])).toEqual([['Tea', 25, '2026-12-05'], ['Shop', 5, '2026-12-06']])
  })

  it('rejects a file that is not a workbook', async () => {
    await expect(previewWorkbook(new TextEncoder().encode('not a zip').buffer as ArrayBuffer)).rejects.toThrow()
  })
})

it('maps a preview row to an API transaction', () => {
  const [row] = previewCsv(csv('Date,Description,Amount,Category', '2026-12-01,Tea,25,Food'))
  expect(toImportedTransaction(row, 'batch-1')).toEqual({
    occurred_on: '2026-12-01', item: 'Tea', amount: 25, currency: 'INR', kind: 'expense',
    category: 'Food', payment_mode: 'upi', card_id: null, source: 'import', import_batch_id: 'batch-1',
  })
})

it.each([
  ['Groceries credit card', 'Food', 'expense'], ['Petrol by credit card', '', 'expense'],
  ['Credit Card', 'Household', 'transfer'], ['HDFC', 'Credit Card', 'transfer'], ['Credit card bill', '', 'transfer'],
])('classifies %s (%s) as %s', (item, category, kind) => {
  expect(previewCsv(csv('Date,Description,Amount,Category', `2026-12-01,${item},500,${category}`))[0].kind).toBe(kind)
})
