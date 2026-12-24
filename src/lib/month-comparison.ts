import type { ExpenseTransaction } from './types'

export interface CategoryMonthComparison {
  category: string
  current: number
  previous: number
  change: number
  percentChange: number | null
}

export interface MonthComparison {
  currentTotal: number
  previousTotal: number
  currentSavings: number
  previousSavings: number
  categories: CategoryMonthComparison[]
}

export function getCalendarMonthKeys(date: Date): { current: string; previous: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit',
  }).formatToParts(date)
  const year = Number(parts.find((part) => part.type === 'year')?.value)
  const month = Number(parts.find((part) => part.type === 'month')?.value)
  const current = `${year}-${String(month).padStart(2, '0')}`
  const previousDate = new Date(Date.UTC(year, month - 2, 1))
  return { current, previous: previousDate.toISOString().slice(0, 7) }
}

export function compareMonthlySpending(
  transactions: ExpenseTransaction[],
  currentMonth: string,
  previousMonth: string,
): MonthComparison {
  const currentCategories = new Map<string, number>()
  const previousCategories = new Map<string, number>()
  let currentSavings = 0
  let previousSavings = 0

  transactions.forEach((transaction) => {
    const month = transaction.occurred_on.slice(0, 7)
    if (transaction.kind === 'savings') {
      if (month === currentMonth) currentSavings += transaction.amount
      if (month === previousMonth) previousSavings += transaction.amount
    }
    if (transaction.kind !== 'expense') return
    const categories = month === currentMonth
      ? currentCategories
      : month === previousMonth
        ? previousCategories
        : null
    if (categories) {
      const category = transaction.category ?? 'Uncategorized'
      categories.set(category, (categories.get(category) ?? 0) + transaction.amount)
    }
  })

  const categoryNames = new Set([...currentCategories.keys(), ...previousCategories.keys()])
  const categories = [...categoryNames]
    .map((category) => {
      const current = currentCategories.get(category) ?? 0
      const previous = previousCategories.get(category) ?? 0
      return {
        category,
        current,
        previous,
        change: current - previous,
        percentChange: previous ? (current - previous) / previous * 100 : null,
      }
    })
    .filter((category) => category.current > 0 || category.previous > 0)
    .sort((a, b) => b.current - a.current || a.category.localeCompare(b.category))

  return {
    currentTotal: categories.reduce((total, category) => total + category.current, 0),
    previousTotal: categories.reduce((total, category) => total + category.previous, 0),
    currentSavings,
    previousSavings,
    categories,
  }
}
