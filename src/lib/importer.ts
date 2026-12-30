import ExcelJS from 'exceljs'
import { parseCsv, stripFormulaGuard } from './csv'
import type { ExpenseTransaction, PaymentMode, TransactionKind } from './types'

export interface ImportPreviewRow {
  id: string
  sheet: string
  sourceRow: number
  item: string
  amount: number
  occurred_on: string
  source_category: string | null
  category: string | null
  kind: TransactionKind
  payment_mode: PaymentMode | null
  /** Text that may name the card used. */
  card_hint: string
  card_id?: string | null
}

export interface WorkbookPreview {
  rows: ImportPreviewRow[]
  sourceTotal: number | null
}

const CATEGORY_NAMES: Record<string, string> = {
  grocery: 'Food',
  groceries: 'Food',
  food: 'Food',
  'food and dining': 'Food',
  'food dining': 'Food',
  meals: 'Food',
  dining: 'Food',
  restaurant: 'Food',
  tea: 'Food',
  household: 'Household',
  home: 'Household',
  'home supplies': 'Household',
  essentials: 'Household',
  family: 'Family transfers',
  transfer: 'Family transfers',
  relatives: 'Family transfers',
  parents: 'Family transfers',
  harish: 'Personal',
  rent: 'Rent and utilities',
  utilities: 'Rent and utilities',
  utility: 'Rent and utilities',
  electricity: 'Rent and utilities',
  bills: 'Rent and utilities',
  personal: 'Personal',
  medical: 'Personal',
  healthcare: 'Personal',
  lifestyle: 'Personal',
  'first expense': 'Personal',
  '1st expense': 'Personal',
  gift: 'Gifts',
  gifts: 'Gifts',
  travel: 'Travel',
  transport: 'Travel',
  transportation: 'Travel',
  commute: 'Travel',
  flights: 'Travel',
  vehicle: 'Vehicle',
  fuel: 'Vehicle',
  petrol: 'Vehicle',
  car: 'Vehicle',
  subscription: 'Subscriptions',
  subscriptions: 'Subscriptions',
  streaming: 'Subscriptions',
  charity: 'Giving',
  donation: 'Giving',
  donations: 'Giving',
  investment: 'Investments',
  investments: 'Investments',
  sip: 'Investments',
  save: 'Savings',
  savings: 'Savings',
  emi: 'Debt and EMI',
  loan: 'Debt and EMI',
  salary: 'Salary',
  income: 'Other income',
}

const cleanHeader = (value: string) => value.toLocaleLowerCase('en-IN').replace(/[^a-z]/g, '')
const normalizeCategory = (value: string): string | null => {
  const normalized = value.toLocaleLowerCase('en-IN').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!normalized) return null
  if (CATEGORY_NAMES[normalized]) return CATEGORY_NAMES[normalized]
  const alias = Object.keys(CATEGORY_NAMES).sort((a, b) => b.length - a.length).find((key) => normalized.includes(key))
  return alias ? CATEGORY_NAMES[alias] : null
}

// Earlier choices win, and an exact header beats a partial one.
function findHeader(headers: string[], choices: string[], exclude?: RegExp): number {
  const normalized = headers.map(cleanHeader).map((header) => exclude?.test(header) ? '' : header)
  for (const matches of [(header: string, choice: string) => header === choice, (header: string, choice: string) => header.includes(choice)]) {
    for (const choice of choices) {
      const index = normalized.findIndex((header) => matches(header, choice))
      if (index >= 0) return index
    }
  }
  return -1
}

const ITEM_HEADERS = ['item', 'description', 'merchant', 'particular', 'narration', 'details', 'name', 'note', 'product', 'transaction']
const AMOUNT_HEADERS = ['amount', 'debit', 'credit', 'value', 'spent', 'total']
// "Transaction Date", "Value Date" or "Transaction ID" must not be read as the item or amount.
const NOT_AN_ITEM = /date|type|category|mode|method|amount|^(?:transaction|txn|ref|reference)(?:id|no|number)$/
const NOT_AN_AMOUNT = /date|type|category|mode|method|(?:id|number)$/

function readCell(value: ExcelJS.CellValue | undefined): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text
    if ('result' in value) return String(value.result ?? '')
    if ('richText' in value && Array.isArray(value.richText)) return value.richText.map((item) => item.text).join('')
  }
  return String(value).trim()
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const monthNumber = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLocaleLowerCase('en-IN')) + 1

/** Returns YYYY-MM-DD, or '' for a date that does not exist. */
function calendarDate(year: string, month: number, day: string): string {
  const fullYear = year.length === 2 ? 2000 + Number(year) : Number(year)
  const date = new Date(Date.UTC(fullYear, month - 1, Number(day)))
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === Number(day) ? date.toISOString().slice(0, 10) : ''
}

// An empty cell means today. An unreadable date stays empty so the owner has to
// choose one; it is never guessed. Numeric dates are read day first.
function parseDate(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return todayInKolkata()
  const iso = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/)
  if (iso) return calendarDate(iso[1], Number(iso[2]), iso[3])
  const local = trimmed.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:[ T]\d{1,2}:.*)?$/)
  if (local) return calendarDate(local[3], Number(local[2]), local[1])
  const dayFirst = trimmed.match(/^(?:[a-z]{3,},? )?(\d{1,2})(?:st|nd|rd|th)?[ -]([a-z]{3,})[ ,-]+(\d{4}|\d{2})(?: \d{1,2}:.*)?$/i)
  if (dayFirst) return calendarDate(dayFirst[3], monthNumber(dayFirst[2]), dayFirst[1])
  const monthFirst = trimmed.match(/^(?:[a-z]{3,},? )?([a-z]{3,})[ -](\d{1,2})(?:st|nd|rd|th)?[ ,-]+(\d{4})(?: \d{1,2}:.*)?$/i)
  if (monthFirst) return calendarDate(monthFirst[3], monthNumber(monthFirst[1]), monthFirst[2])
  return ''
}

function todayInKolkata(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

// An exported file has a Card column, and an empty cell there means no credit card.
function cardHint(cardCell: string | null, paymentText: string): string {
  if (cardCell === null) return paymentText
  return cardCell || (/card/i.test(paymentText) ? 'debit card' : paymentText)
}

const CARD_HEADERS = ['creditcard', 'card']
const NOT_A_CARD = /date|amount|limit|bill|number|no$/

function parseAmount(value: string): number {
  const cleaned = value.replace(/[₹,\s]/g, '').replace(/^(?:INR|Rs\.?)/i, '').replace(/(?:INR|Rs\.?)$/i, '').replace(/[()]/g, '')
  const amount = Number(cleaned)
  return Number.isFinite(amount) ? Math.abs(amount) : 0
}

function inferKind(category: string, value: string): TransactionKind {
  const text = `${category} ${value}`.toLocaleLowerCase('en-IN')
  if (/\bwithdrawal\b|\bredeem\b|\bredemption\b/.test(text)) return 'withdrawal'
  if (/\b((?:card|cc) bill|credit bill|credit card (?:payment|bill))\b/.test(text)) return 'transfer'
  // A row that is only "Credit Card" settles the card; a purchase paid by card is not a transfer.
  if ([category, value].some((part) => /^(?:(?:paid|pay|payment) )?credit card$/i.test(part.trim()))) return 'transfer'
  if (/\b(savings|saved|save)\b/.test(text)) return 'savings'
  if (/^(income|expense|investment|savings|withdrawal|transfer)$/.test(category.trim().toLocaleLowerCase('en-IN'))) {
    return category.trim().toLocaleLowerCase('en-IN') as TransactionKind
  }
  if (/\b(salary|income|credit(?! card))\b/.test(text)) return 'income'
  if (/\b(sip|investment|invest)\b/.test(text)) return 'investment'
  return 'expense'
}

function inferPaymentMode(value: string): PaymentMode | null {
  const text = value.toLocaleLowerCase('en-IN')
  if (text.includes('cash')) return 'cash'
  if (/\b(upi|gpay|phonepe|paytm)\b/.test(text)) return 'upi'
  if (text.includes('card')) return 'card'
  if (/\b(bank|neft|imps)\b/.test(text)) return 'bank'
  return 'upi'
}

export async function previewWorkbookDetails(buffer: ArrayBuffer): Promise<WorkbookPreview> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer)
  const preview: ImportPreviewRow[] = []
  const reportedTotals = new Map<string, number>()

  workbook.eachSheet((sheet) => {
    let headerRowNumber = 0
    let headers: string[] = []
    let itemIndex = -1
    let amountIndex = -1
    for (let rowNumber = 1; rowNumber <= Math.min(5, sheet.rowCount); rowNumber += 1) {
      const row = sheet.getRow(rowNumber)
      const candidateHeaders = Array.from({ length: row.cellCount }, (_, index) => readCell(row.getCell(index + 1).value))
      const candidateItemIndex = findHeader(candidateHeaders, ITEM_HEADERS, NOT_AN_ITEM)
      const candidateAmountIndex = findHeader(candidateHeaders, AMOUNT_HEADERS, NOT_AN_AMOUNT)
      if (candidateItemIndex >= 0 && candidateAmountIndex >= 0) {
        headerRowNumber = rowNumber
        headers = candidateHeaders
        itemIndex = candidateItemIndex
        amountIndex = candidateAmountIndex
        break
      }
    }
    if (headerRowNumber === 0) return
    const debitIndex = findHeader(headers, ['debit', 'withdrawal', 'expense'], NOT_AN_AMOUNT)
    const creditIndex = findHeader(headers, ['credit', 'deposit', 'income'], NOT_AN_AMOUNT)
    const dateIndex = findHeader(headers, ['date', 'transactiondate', 'transactedon', 'when'])
    const categoryIndex = findHeader(headers, ['category', 'group'])
    const kindIndex = findHeader(headers, ['transactiontype', 'kind', 'type'])
    const modeIndex = findHeader(headers, ['paymentmode', 'paymentmethod', 'mode', 'method'])
    const cardIndex = findHeader(headers, CARD_HEADERS, NOT_A_CARD)

    sheet.eachRow((row, rowNumber) => {
      if (rowNumber <= headerRowNumber) return
      const cells = Array.from({ length: row.cellCount }, (_, index) => readCell(row.getCell(index + 1).value))
      const item = stripFormulaGuard(cells[itemIndex]?.trim() ?? '')
      const label = `${item ?? ''} ${cells.slice(0, 2).join(' ')}`.trim()
      const regularAmount = parseAmount(cells[amountIndex] ?? '')
      const debitAmount = debitIndex >= 0 ? parseAmount(cells[debitIndex] ?? '') : 0
      const creditAmount = creditIndex >= 0 ? parseAmount(cells[creditIndex] ?? '') : 0
      const amount = regularAmount || debitAmount || creditAmount
      if (/^(?:grand\s+)?total\b|^subtotal\b/i.test(label) && amount > 0) {
        reportedTotals.set(sheet.name, amount)
        return
      }
      if (!item || amount <= 0) return

      const rawCategory = categoryIndex >= 0 ? cells[categoryIndex] ?? '' : ''
      const rawKind = kindIndex >= 0 ? cells[kindIndex] ?? '' : ''
      const kind = inferKind(rawKind || (creditAmount > 0 && !debitAmount ? 'income' : rawCategory), item)
      const rawDate = dateIndex >= 0 ? cells[dateIndex] ?? '' : ''
      const occurred_on = parseDate(rawDate)
      const paymentText = modeIndex >= 0 ? cells[modeIndex] ?? '' : `${cells.join(' ')}`
      const normalizedCategory = rawCategory.toLocaleLowerCase('en-IN').trim()
      preview.push({
        id: `${sheet.name}:${rowNumber}`,
        sheet: sheet.name,
        sourceRow: rowNumber,
        item,
        amount,
        occurred_on,
        source_category: rawCategory || null,
        category: normalizeCategory(normalizedCategory),
        kind,
        payment_mode: inferPaymentMode(paymentText),
        card_hint: cardHint(cardIndex >= 0 ? cells[cardIndex] ?? '' : null, paymentText),
      })
    })
  })
  return {
    rows: preview,
    sourceTotal: reportedTotals.size ? [...reportedTotals.values()].reduce((total, amount) => total + amount, 0) : null,
  }
}

export async function previewWorkbook(buffer: ArrayBuffer): Promise<ImportPreviewRow[]> {
  return (await previewWorkbookDetails(buffer)).rows
}

export function previewCsvDetails(contents: string, sheetName = 'CSV'): WorkbookPreview {
  const lines = parseCsv(contents)
  if (lines.length < 2) return { rows: [], sourceTotal: null }
  let headerLineIndex = -1
  let headers: string[] = []
  let itemIndex = -1
  let amountIndex = -1
  for (let lineIndex = 0; lineIndex < Math.min(5, lines.length); lineIndex += 1) {
    const candidateHeaders = lines[lineIndex]
    const candidateItemIndex = findHeader(candidateHeaders, ITEM_HEADERS, NOT_AN_ITEM)
    const candidateAmountIndex = findHeader(candidateHeaders, AMOUNT_HEADERS, NOT_AN_AMOUNT)
    if (candidateItemIndex >= 0 && candidateAmountIndex >= 0) {
      headerLineIndex = lineIndex
      headers = candidateHeaders
      itemIndex = candidateItemIndex
      amountIndex = candidateAmountIndex
      break
    }
  }
  if (headerLineIndex < 0) return { rows: [], sourceTotal: null }
  const debitIndex = findHeader(headers, ['debit', 'withdrawal', 'expense'], NOT_AN_AMOUNT)
  const creditIndex = findHeader(headers, ['credit', 'deposit', 'income'], NOT_AN_AMOUNT)
  const dateIndex = findHeader(headers, ['date', 'transactiondate', 'transactedon', 'when'])
  const categoryIndex = findHeader(headers, ['category', 'group'])
  const kindIndex = findHeader(headers, ['transactiontype', 'kind', 'type'])
  const modeIndex = findHeader(headers, ['paymentmode', 'paymentmethod', 'mode', 'method'])
  const cardIndex = findHeader(headers, CARD_HEADERS, NOT_A_CARD)
  const reportedTotalRows: number[] = []
  const rows = lines.slice(headerLineIndex + 1).flatMap((cells, index) => {
    const item = stripFormulaGuard(cells[itemIndex]?.trim() ?? '')
    const label = `${item ?? ''} ${cells.slice(0, 2).join(' ')}`.trim()
    const regularAmount = parseAmount(cells[amountIndex] ?? '')
    const debitAmount = debitIndex >= 0 ? parseAmount(cells[debitIndex] ?? '') : 0
    const creditAmount = creditIndex >= 0 ? parseAmount(cells[creditIndex] ?? '') : 0
    const amount = regularAmount || debitAmount || creditAmount
    if (/^(?:grand\s+)?total\b|^subtotal\b/i.test(label) && amount > 0) {
      reportedTotalRows.push(amount)
      return []
    }
    if (!item || amount <= 0) return []
    const rawCategory = categoryIndex >= 0 ? cells[categoryIndex] ?? '' : ''
    const rawKind = kindIndex >= 0 ? cells[kindIndex] ?? '' : ''
    const kind = inferKind(rawKind || (creditAmount > 0 && !debitAmount ? 'income' : rawCategory), item)
    const occurred_on = parseDate(dateIndex >= 0 ? cells[dateIndex] ?? '' : '')
    const paymentText = modeIndex >= 0 ? cells[modeIndex] ?? '' : cells.join(' ')
    const normalizedCategory = rawCategory.toLocaleLowerCase('en-IN').trim()
    return [{
      id: `${sheetName}:${index + 2}`,
      sheet: sheetName,
      sourceRow: index + 2,
      item,
      amount,
      occurred_on,
      source_category: rawCategory || null,
      category: normalizeCategory(normalizedCategory),
      kind,
      payment_mode: inferPaymentMode(paymentText),
      card_hint: cardHint(cardIndex >= 0 ? cells[cardIndex] ?? '' : null, paymentText),
    }]
  })
  return { rows, sourceTotal: reportedTotalRows.at(-1) ?? null }
}

export function previewCsv(contents: string, sheetName = 'CSV'): ImportPreviewRow[] {
  return previewCsvDetails(contents, sheetName).rows
}

export function importPreviewTotal(rows: Pick<ImportPreviewRow, 'amount'>[]): number {
  return rows.reduce((total, row) => total + row.amount, 0)
}

export function toImportedTransaction(row: ImportPreviewRow, batchId?: string): Omit<ExpenseTransaction, 'id' | 'user_id' | 'created_at'> {
  return {
    occurred_on: row.occurred_on,
    item: row.item,
    amount: row.amount,
    currency: 'INR',
    kind: row.kind,
    category: row.category,
    payment_mode: row.payment_mode,
    card_id: row.card_id ?? null,
    source: 'import',
    import_batch_id: batchId ?? null,
  }
}
