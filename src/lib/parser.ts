import type { ParsedEntry, PaymentMode, TransactionKind } from './types'

const CATEGORY_ALIASES: Record<string, string> = {
  food: 'Food',
  tea: 'Food',
  coffee: 'Food',
  breakfast: 'Food',
  lunch: 'Food',
  dinner: 'Food',
  snack: 'Food',
  curd: 'Food',
  milk: 'Food',
  paruppu: 'Food',
  parupu: 'Food',
  kari: 'Food',
  curry: 'Food',
  sambar: 'Food',
  rice: 'Food',
  groceries: 'Food',
  rent: 'Rent and utilities',
  electricity: 'Rent and utilities',
  bill: 'Rent and utilities',
  petrol: 'Travel',
  fuel: 'Travel',
  bus: 'Travel',
  train: 'Travel',
  uber: 'Travel',
  ola: 'Travel',
  amma: 'Family transfers',
  appa: 'Family transfers',
  family: 'Family transfers',
  sip: 'Investments',
  mutual: 'Investments',
  investment: 'Investments',
  emi: 'Debt and EMI',
  loan: 'Debt and EMI',
  gift: 'Gifts',
  donation: 'Giving',
  subscription: 'Subscriptions',
  netflix: 'Subscriptions',
  medicine: 'Personal',
  haircut: 'Personal',
  household: 'Household',
}

const ITEM_ALIASES: Record<string, string> = {
  paruppu: 'Lentils',
  parupu: 'Lentils',
  kari: 'Curry',
  amma: 'Family transfer',
  appa: 'Family transfer',
  sip: 'SIP contribution',
  petrol: 'Petrol',
  tea: 'Tea',
  curd: 'Curd',
}

// A slash is kept only between digits, where it separates the parts of a date.
const normalize = (value: string) =>
  value.toLocaleLowerCase('en-IN').normalize('NFKD').replace(/[^\p{L}\p{N}\s./-]/gu, ' ').replace(/(?<!\d)\/|\/(?!\d)/g, ' ').replace(/\s+/g, ' ').trim()

// "1,500" and "1,50,000" are single numbers, not a list of entries.
const removeDigitGrouping = (value: string) =>
  value.replace(/(?<![\d.,])\d{1,3}(?:,\d{2,3})*,\d{3}(?!\d|,\d)/g, (number) => number.replace(/,/g, ''))

function extractDate(phrase: string, today: Date): string {
  const lowered = normalize(phrase)
  let baseDate = localDateString(today)
  if (/\bday before yesterday\b|\b2 days ago\b/.test(lowered)) {
    const date = new Date(`${baseDate}T00:00:00Z`)
    date.setUTCDate(date.getUTCDate() - 2)
    baseDate = date.toISOString().slice(0, 10)
  } else if (/\byesterday\b/.test(lowered)) {
    const date = new Date(`${baseDate}T00:00:00Z`)
    date.setUTCDate(date.getUTCDate() - 1)
    baseDate = date.toISOString().slice(0, 10)
  }

  const explicit = lowered.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/)
  if (explicit) {
    const [, dayOrMonth, monthOrDay, yearText] = explicit
    const day = Number(dayOrMonth)
    const month = Number(monthOrDay)
    const year = yearText ? Number(yearText.length === 2 ? `20${yearText}` : yearText) : today.getFullYear()
    const parsed = new Date(year, month - 1, day)
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day) {
      return localDateString(parsed)
    }
  }
  return baseDate
}

function localDateString(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date)
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

function inferKind(phrase: string): TransactionKind {
  const text = normalize(phrase)
  if (/\b(withdraw|redeem|redemption)\b/.test(text)) return 'withdrawal'
  if (/\b((?:card|cc) bill|credit bill|credit card (?:payment|bill))\b/.test(text)) return 'transfer'
  // "credit card 4330" alone settles the card; with something bought, the card is only how it was paid.
  const usesCreditCard = /\bcredit card\b/.test(text)
  if (usesCreditCard && /^(?:unspecified item|paid|pay|payment)$/i.test(inferItem(phrase))) return 'transfer'
  if (/\b(save|saved|savings)\b/.test(text)) return 'savings'
  if (/\b(salary|income|received|credit(?! card))\b/.test(text)) return 'income'
  if (/\b(sip|invest|investment|mutual fund|fd)\b/.test(text)) return 'investment'
  return 'expense'
}

function inferPaymentMode(phrase: string): PaymentMode | null {
  const text = normalize(phrase)
  if (/\b(cash)\b/.test(text)) return 'cash'
  if (/\b(upi|gpay|phonepe|paytm)\b/.test(text)) return 'upi'
  if (/\b(card|credit card|debit card|cc)\b/.test(text)) return 'card'
  if (/\b(bank|neft|imps|transfer)\b/.test(text)) return 'bank'
  return null
}

function inferCategory(item: string, kind: TransactionKind): string | null {
  if (kind === 'investment') return 'Investments'
  if (kind === 'savings') return 'Savings'
  if (kind === 'withdrawal') return 'Investments'
  if (kind === 'transfer') return null
  const words = normalize(item).split(' ')
  for (const word of words) {
    if (CATEGORY_ALIASES[word]) return CATEGORY_ALIASES[word]
  }
  return null
}

function inferItem(phrase: string): string {
  let text = normalize(phrase)
  text = text.replace(/\b(?:yesterday|today|day before yesterday|2 days ago|cash|upi|gpay|phonepe|paytm|card|credit card|debit card|cc|bank|neft|imps)\b/g, ' ')
  text = text.replace(/\bfor\b/g, ' ')
  text = text.replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, ' ')
  text = text.replace(/\b(?:rs\.?|inr|₹)\b/g, ' ')
  text = text.replace(/(?:^|\s)\d+(?:[,.]\d{1,2})?(?=\s|$)/g, ' ')
  text = text.replace(/\s+/g, ' ').trim()
  if (!text) return 'Unspecified item'
  return text.split(' ').map((word) => ITEM_ALIASES[word] ?? word[0].toLocaleUpperCase('en-IN') + word.slice(1)).join(' ')
}

export function parsePhrase(phrase: string, now = new Date()): ParsedEntry {
  const text = removeDigitGrouping(phrase)
  const normalized = normalize(text)
  const amountMatch = normalized.match(/(?:^|\s)(\d[\d,]*(?:\.\d{1,2})?)(?=\s|$)/)
  const amount = amountMatch ? Number(amountMatch[1].replace(/,/g, '')) : null
  const kind = inferKind(text)
  const item = inferItem(text)
  const category = inferCategory(normalized, kind)
  return {
    item,
    amount: amount !== null && Number.isFinite(amount) && amount > 0 ? amount : null,
    occurred_on: extractDate(text, now),
    kind,
    category,
    payment_mode: inferPaymentMode(text),
    needsReview: !amount || (!category && kind !== 'transfer'),
    originalPhrase: phrase,
  }
}

export function parsePhraseEntries(phrase: string, now = new Date()): ParsedEntry[] {
  return removeDigitGrouping(phrase).split(/[,;\n]+/).map((part) => part.trim()).filter(Boolean).map((part) => parsePhrase(part, now))
}
