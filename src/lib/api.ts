import type { CreditCard, ExpenseTransaction, PaymentMode, TransactionKind } from './types'

export interface User {
  id: string
  email: string
}

export interface Budget {
  category_name: string
  period_type: 'calendar_month' | 'salary_cycle'
  amount: number
}

export interface LearnedCorrection {
  original_phrase: string
  normalized_item: string
  item: string
  category_name: string | null
  kind: TransactionKind
  payment_mode: PaymentMode | null
}

export interface KeywordRule {
  normalized_match: string
  item: string | null
  category_name: string | null
  kind: TransactionKind | null
  payment_mode: PaymentMode | null
}

export const defaultCategories = [
  'Food', 'Household', 'Family transfers', 'Rent and utilities', 'Personal', 'Gifts',
  'Travel', 'Vehicle', 'Subscriptions', 'Giving', 'Investments', 'Savings', 'Debt and EMI',
  'Salary', 'Other income',
]

let onUnauthorized: (() => void) | null = null

/** Called whenever the server says the session is no longer valid. */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers },
    })
  } catch {
    throw new Error('The Paisa server is unreachable. Check that the Docker app is running and try again.')
  }

  const payload = await response.json().catch(() => ({})) as { error?: string }
  if (response.status === 401 && path !== '/api/session/login') onUnauthorized?.()
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`)
  return payload as T
}

export async function getCurrentUser(): Promise<User | null> {
  const { user } = await request<{ user: User | null }>('/api/session/me')
  return user
}

export function signIn(email: string, password: string): Promise<User> {
  return request<User>('/api/session/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
}

export async function signOut(): Promise<void> {
  await request<{ ok: boolean }>('/api/session/logout', { method: 'POST' })
}

export async function loadTransactions(_userId?: string): Promise<ExpenseTransaction[]> {
  const { transactions } = await request<{ transactions: ExpenseTransaction[] }>('/api/transactions')
  return transactions
}

export async function saveTransaction(transaction: Omit<ExpenseTransaction, 'id' | 'user_id' | 'created_at'>, userId?: string): Promise<ExpenseTransaction> {
  const [saved] = await saveTransactions([transaction], userId)
  return saved
}

export async function saveTransactions(transactions: Omit<ExpenseTransaction, 'id' | 'user_id' | 'created_at'>[], _userId?: string): Promise<ExpenseTransaction[]> {
  if (!transactions.length) return []
  const result = await request<{ transactions: ExpenseTransaction[] }>('/api/transactions', {
    method: 'POST',
    body: JSON.stringify({ transactions }),
  })
  return result.transactions
}

export async function saveImportBatch(filename: string, rows: Omit<ExpenseTransaction, 'id' | 'user_id' | 'created_at'>[], sourceTotal: number | null): Promise<void> {
  await request<{ imported: number }>('/api/import', {
    method: 'POST',
    body: JSON.stringify({ filename, rows, sourceTotal }),
  })
}

export async function updateTransaction(transaction: ExpenseTransaction, _userId?: string): Promise<void> {
  await request<{ ok: boolean }>(`/api/transactions/${encodeURIComponent(transaction.id)}`, {
    method: 'PUT',
    body: JSON.stringify(transaction),
  })
}

export async function removeTransaction(id: string, _userId?: string): Promise<void> {
  await request<{ ok: boolean }>(`/api/transactions/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function loadCorrections(_userId?: string): Promise<LearnedCorrection[]> {
  const { corrections } = await request<{ corrections: LearnedCorrection[] }>('/api/corrections')
  return corrections
}

export async function saveCorrection(correction: LearnedCorrection, _userId?: string): Promise<void> {
  await request<{ ok: boolean }>('/api/corrections', { method: 'POST', body: JSON.stringify(correction) })
}

export async function loadKeywordRules(_userId?: string): Promise<KeywordRule[]> {
  const { rules } = await request<{ rules: KeywordRule[] }>('/api/rules')
  return rules
}

export async function saveKeywordRule(rule: { phrase: string; normalized_match: string; item: string; category_name: string; kind: TransactionKind }, _userId?: string): Promise<void> {
  await request<{ ok: boolean }>('/api/rules', { method: 'POST', body: JSON.stringify(rule) })
}

export async function loadCategories(_userId?: string): Promise<string[]> {
  const { categories } = await request<{ categories: string[] }>('/api/categories')
  return categories
}

export async function addCategory(name: string, _userId?: string): Promise<void> {
  const normalized = name.trim()
  if (!normalized) throw new Error('Category name cannot be empty.')
  await request<{ ok: boolean }>('/api/categories', { method: 'POST', body: JSON.stringify({ name: normalized }) })
}

export async function renameCategory(oldName: string, newName: string, _userId?: string): Promise<void> {
  const normalized = newName.trim()
  if (!normalized || normalized.length > 80) throw new Error('Category name must contain 1 to 80 characters.')
  if (oldName === normalized) return
  await request<{ ok: boolean }>('/api/categories/rename', {
    method: 'POST',
    body: JSON.stringify({ oldName, newName: normalized }),
  })
}

export async function deleteCategory(name: string, moveTo: string | null): Promise<void> {
  await request<{ ok: boolean }>('/api/categories/delete', { method: 'POST', body: JSON.stringify({ name, moveTo }) })
}

export async function loadCards(): Promise<CreditCard[]> {
  const { cards } = await request<{ cards: CreditCard[] }>('/api/cards')
  return cards
}

/** Creates the card, or updates it when it already has an id. */
export async function saveCard(card: Omit<CreditCard, 'id'> & { id?: string }): Promise<void> {
  await request('/api/cards', { method: card.id ? 'PUT' : 'POST', body: JSON.stringify(card) })
}

export async function deleteCard(id: string): Promise<void> {
  await request('/api/cards', { method: 'DELETE', body: JSON.stringify({ id }) })
}

export async function assignToCard(cardId: string, ids: string[]): Promise<void> {
  await request('/api/card-assignments', { method: 'POST', body: JSON.stringify({ card_id: cardId, ids }) })
}

export async function loadBudgets(_userId?: string): Promise<Budget[]> {
  const { budgets } = await request<{ budgets: Budget[] }>('/api/budgets')
  return budgets
}

export async function saveBudget(budget: Budget, _userId?: string): Promise<void> {
  await request<{ ok: boolean }>('/api/budgets', { method: 'PUT', body: JSON.stringify(budget) })
}

export async function loadCycleStartDay(_userId?: string): Promise<number> {
  const { salary_cycle_start_day: day } = await request<{ salary_cycle_start_day: number }>('/api/settings')
  return day
}

export async function saveCycleStartDay(day: number, _userId?: string): Promise<void> {
  if (!Number.isInteger(day) || day < 1 || day > 28) throw new Error('Salary cycle start day must be between 1 and 28.')
  await request<{ ok: boolean }>('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({ salary_cycle_start_day: day }),
  })
}

export async function loadSummary(startDate: string, endDate: string): Promise<Array<{
  kind: TransactionKind
  category_name: string
  total: number
  transaction_count: number
}>> {
  const { summary } = await request<{ summary: Array<{
    kind: TransactionKind
    category_name: string
    total: number
    transaction_count: number
  }> }>('/api/summary', {
    method: 'POST',
    body: JSON.stringify({ startDate, endDate }),
  })
  return summary
}

export async function parseUnknownPhrase(phrase: string, categories: string[]): Promise<{
  item: string | null
  category: string | null
  kind: TransactionKind | null
  payment_mode: PaymentMode | null
}> {
  return request('/api/parse', {
    method: 'POST',
    body: JSON.stringify({ phrase, categories }),
  })
}
