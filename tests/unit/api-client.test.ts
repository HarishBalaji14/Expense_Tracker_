import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../src/lib/api'

const reply = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
const mock = (status: number, body: unknown) => {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => reply(status, body))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => vi.unstubAllGlobals())

describe('browser API client', () => {
  it('sends same-origin JSON requests', async () => {
    const fetchMock = mock(200, { id: 'owner', email: 'a@b.c' })
    await api.signIn('a@b.c', 'pw')
    expect(fetchMock).toHaveBeenCalledWith('/api/session/login', expect.objectContaining({
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
    }))
  })

  it('shows the server error message', async () => {
    mock(409, { error: 'That value already exists.' })
    await expect(api.addCategory('Food')).rejects.toThrow('That value already exists.')
  })

  it('copes with a non-JSON error page', async () => {
    mock(502, '<html>bad gateway</html>')
    await expect(api.loadTransactions()).rejects.toThrow('Request failed (502).')
  })

  it('explains an unreachable server', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await expect(api.getCurrentUser()).rejects.toThrow('unreachable')
  })

  it('URL-encodes ids', async () => {
    const fetchMock = mock(200, { ok: true })
    await api.removeTransaction('../settings')
    expect(fetchMock.mock.calls[0][0]).toBe('/api/transactions/..%2Fsettings')
  })

  it('validates locally without calling the server', async () => {
    const fetchMock = mock(200, {})
    await expect(api.addCategory('   ')).rejects.toThrow()
    await expect(api.renameCategory('Food', 'x'.repeat(81))).rejects.toThrow()
    await expect(api.saveCycleStartDay(29)).rejects.toThrow()
    await api.renameCategory('Food', ' Food ')
    await expect(api.saveTransactions([])).resolves.toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('unwraps every list endpoint', async () => {
    mock(200, { transactions: [1], corrections: [2], rules: [3], categories: [4], budgets: [5], salary_cycle_start_day: 6, summary: [7], user: null })
    expect(await Promise.all([
      api.loadTransactions(), api.loadCorrections(), api.loadKeywordRules(), api.loadCategories(),
      api.loadBudgets(), api.loadCycleStartDay(), api.loadSummary('2026-01-01', '2026-01-31'), api.getCurrentUser(),
    ])).toEqual([[1], [2], [3], [4], [5], 6, [7], null])
  })

  it('calls every write endpoint with the right method', async () => {
    const fetchMock = mock(200, { ok: true, transactions: [{ id: '1' }] })
    const transaction = { id: '1', occurred_on: '2026-01-01', item: 'a', amount: 1, currency: 'INR', kind: 'expense' as const, category: null, payment_mode: null }
    await api.saveTransaction(transaction)
    await api.updateTransaction(transaction)
    await api.saveImportBatch('f.csv', [transaction], null)
    await api.saveCorrection({ original_phrase: 'a', normalized_item: 'a', item: 'A', category_name: null, kind: 'expense', payment_mode: null })
    await api.saveKeywordRule({ phrase: 'a', normalized_match: 'a', item: 'A', category_name: 'Food', kind: 'expense' })
    await api.saveBudget({ category_name: 'Food', period_type: 'calendar_month', amount: 1 })
    await api.saveCycleStartDay(5)
    await api.renameCategory('A', 'B')
    await api.parseUnknownPhrase('a', [])
    await api.signOut()
    expect(fetchMock.mock.calls.map(([url, init]) => `${init?.method} ${url}`)).toEqual([
      'POST /api/transactions', 'PUT /api/transactions/1', 'POST /api/import', 'POST /api/corrections', 'POST /api/rules',
      'PUT /api/budgets', 'PUT /api/settings', 'POST /api/categories/rename', 'POST /api/parse', 'POST /api/session/logout',
    ])
  })
})
