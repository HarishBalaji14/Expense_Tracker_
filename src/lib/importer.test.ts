import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { importPreviewTotal, previewCsvDetails, previewWorkbookDetails } from './importer'

describe('import preview', () => {
  it('inspects inconsistent sheets and reconciles workbook total rows', async () => {
    const workbook = new ExcelJS.Workbook()
    const first = workbook.addWorksheet('December')
    first.addRow(['Date', 'Description', 'Debit', 'Credit', 'Category', 'Payment Method'])
    first.addRow(['2026-12-19', 'Tea', 25, '', 'Dining', 'UPI'])
    first.addRow(['', 'Grand total', 25, '', '', ''])
    const second = workbook.addWorksheet('Cycle 2')
    second.addRow(['When', 'Note', 'Value', 'Group'])
    second.addRow(['20/12/2026', 'Curd', 10, 'Groceries'])

    const result = await workbook.xlsx.writeBuffer()
    const bytes = new Uint8Array(result)
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    const preview = await previewWorkbookDetails(buffer)

    expect(preview.rows).toHaveLength(2)
    expect(preview.rows[0]).toMatchObject({ item: 'Tea', amount: 25, category: 'Food', payment_mode: 'upi' })
    expect(preview.rows[1]).toMatchObject({ item: 'Curd', amount: 10, category: 'Food', occurred_on: '2026-12-20', payment_mode: 'upi' })
    expect(preview.sourceTotal).toBe(25)
    expect(importPreviewTotal(preview.rows)).toBe(35)
  })

  it('reads quoted CSV cells and uses a reported total for reconciliation', () => {
    const preview = previewCsvDetails('Date,Description,Amount,Category\n2026-12-01,"Tea, masala",25,Food\n,Grand total,25,')
    expect(preview.rows).toHaveLength(1)
    expect(preview.rows[0].item).toBe('Tea, masala')
    expect(preview.rows[0].payment_mode).toBe('upi')
    expect(preview.sourceTotal).toBe(25)
  })

  it('preserves an explicitly detected payment mode', () => {
    const preview = previewCsvDetails('Date,Description,Amount,Payment\n2026-12-01,Tea,25,Cash')
    expect(preview.rows[0].payment_mode).toBe('cash')
  })

  it('maps common personal category labels to the tracker categories', () => {
    const preview = previewCsvDetails([
      'Date,Description,Amount,Category',
      '2026-12-01,Transfer to Harish,2000,Harish',
      '2026-12-02,Clothes,1500,Lifestyle',
      '2026-12-03,Groceries,500,Essentials',
      '2026-12-04,Petrol,300,Petrol',
      '2026-12-05,House rent,12000,Rent',
      '2026-12-06,Tea,25,Tea',
      '2026-12-07,Savings,5000,Save',
      '2026-12-10,Credit Bill,4000,Household',
      '2026-12-08,Other purchase,100,1st expense',
      '2026-12-09,Unrecognized item,100,Some new label',
    ].join('\n'))

    expect(preview.rows.map((row) => row.category)).toEqual([
      'Personal',
      'Personal',
      'Household',
      'Vehicle',
      'Rent and utilities',
      'Food',
      'Savings',
      'Household',
      'Personal',
      null,
    ])
    expect(preview.rows[6].kind).toBe('savings')
    expect(preview.rows[7].kind).toBe('transfer')
  })
})
