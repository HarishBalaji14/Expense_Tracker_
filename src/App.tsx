import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, FormEvent, ReactNode } from 'react'
import 'react-pivottable/pivottable.css'
import {
  ArrowDownLeft, ArrowUpRight, BarChart3, CalendarDays, Check, ChevronDown, CircleHelp,
  Cloud, FileDown, FileSpreadsheet, Home, LoaderCircle, LogOut, Plus,
  Pencil, Search, Settings2, ShieldCheck, Sparkles, Trash2, Upload, Wallet, X,
} from 'lucide-react'
import './App.css'
import './motion.css'
import './design.css'
import {
  addCategory, defaultCategories, deleteCategory, getCurrentUser, loadBudgets, loadCategories, loadCorrections,
  loadCycleStartDay, loadKeywordRules, loadSummary, loadTransactions, parseUnknownPhrase,
  assignToCard, deleteCard, loadCards, saveCard, removeTransaction, renameCategory, saveBudget, saveCorrection, saveCycleStartDay,
  saveImportBatch, saveKeywordRule, saveTransactions, setUnauthorizedHandler, signIn, signOut, updateTransaction,
} from './lib/api'
import type { Budget, LearnedCorrection, User } from './lib/api'
import { calculateTotals, duplicateCandidates, questionFilter } from './lib/accounting'
import { assignCard, cardSummary, isCreditPurchase } from './lib/cards'
import { toCsv } from './lib/csv'
import { daysLeftInPeriod, formatDate } from './lib/dates'
import { CountUp } from './CountUp'
import { reducedMotion, useScrolled, useSwipeRows } from './lib/motion'
import { CardSettings, CreditBadge, DuesPanel, PaymentSelect } from './CreditCards'
import { DeleteCategoryDialog } from './DeleteCategoryDialog'
import { DuplicateDialog } from './DuplicateDialog'
import type { DuplicateMatch } from './DuplicateDialog'
import { compareMonthlySpending, getCalendarMonthKeys } from './lib/month-comparison'
import { parsePhrase, parsePhraseEntries } from './lib/parser'
import type { ImportPreviewRow } from './lib/importer'
import type { CreditCard, ExpenseTransaction, ParsedEntry, PaymentMode, TransactionKind } from './lib/types'
import type { PivotTableUIProps } from 'react-pivottable/PivotTableUI'

const ReactECharts = lazy(async () => {
  const module = await import('echarts-for-react')
  const exported = module.default as unknown as typeof module.default | { default?: typeof module.default }
  const component = typeof exported === 'function' ? exported : exported.default
  if (!component) throw new Error('echarts-for-react did not provide a React component.')
  return { default: component }
})
const PivotTableUI = lazy(async () => {
  const [component, renderers] = await Promise.all([
    import('react-pivottable/PivotTableUI'),
    import('react-pivottable/TableRenderers'),
  ])
  const exported = component.default as unknown as typeof component.default | { default?: typeof component.default }
  const Pivot = typeof exported === 'function' ? exported : exported.default
  if (!Pivot) throw new Error('react-pivottable did not provide a React component.')
  return {
    default: (props: PivotTableUIProps) => <Pivot {...props} renderers={renderers.default} />,
  }
})
type Page = 'overview' | 'transactions' | 'analysis' | 'import' | 'rules' | 'settings'
type PreviewEntry = ParsedEntry & { corrected?: boolean }
type DuplicatePrompt = {
  matches: DuplicateMatch[]
  newLabel: string
  duplicateLabel: string
  onNew: () => void
  onDuplicate: () => void
  onCancel?: () => void
}
const SESSION_CHECK_MS = 60_000
const isCalendarDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
const duplicateKey = (entry: { occurred_on: string; item: string; amount: number | null }) => `${entry.occurred_on}|${entry.item.trim().toLocaleLowerCase('en-IN')}|${entry.amount}`

const CATEGORY_COLORS = ['#286c50', '#df9650', '#789c79', '#9c7658', '#b9c9b8', '#426b87', '#d2bd89']

const money = (amount: number) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 0,
}).format(amount)

const normalize = (value: string) => value.toLocaleLowerCase('en-IN').normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()
const importPreviewTotal = (rows: Pick<ImportPreviewRow, 'amount'>[]) => rows.reduce((total, row) => total + row.amount, 0)

function getPeriodRange(mode: 'month' | 'cycle', cycleStart: number, date = new Date()): [string, string] {
  const [year, month, day] = toLocalDate(date).split('-').map(Number)
  const end = new Date(Date.UTC(year, month - 1, day))
  let start: Date
  if (mode === 'month') start = new Date(Date.UTC(year, month - 1, 1))
  else if (day >= cycleStart) start = new Date(Date.UTC(year, month - 1, cycleStart))
  else start = new Date(Date.UTC(year, month - 2, cycleStart))
  return [start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)]
}

function toLocalDate(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date)
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

// Nothing of the tracker is rendered without a signed-in owner. All ledger data
// lives inside Tracker, so it is discarded as soon as the session ends.
function App() {
  const [user, setUser] = useState<User | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    let active = true
    void getCurrentUser()
      .then((authenticatedUser) => { if (active) setUser(authenticatedUser) })
      .catch((error: unknown) => {
        if (active) setErrorMessage(error instanceof Error ? error.message : 'Unable to connect to the Paisa server.')
      })
      .finally(() => { if (active) setAuthReady(true) })
    return () => { active = false }
  }, [])

  const endSession = useCallback((message: string) => {
    setUser(null)
    setAuthPassword('')
    setErrorMessage(message)
  }, [])

  // Sign out as soon as the server rejects a request, and re-check while idle and
  // on return, so a session ended elsewhere does not leave data on screen.
  useEffect(() => {
    if (!user) return
    const expire = () => endSession('Your session has ended. Sign in again.')
    setUnauthorizedHandler(expire)
    const check = () => {
      if (document.visibilityState !== 'visible') return
      // An unreachable server is not proof that the session ended.
      void getCurrentUser().then((current) => { if (!current) expire() }).catch(() => {})
    }
    const timer = window.setInterval(check, SESSION_CHECK_MS)
    window.addEventListener('focus', check)
    window.addEventListener('pageshow', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      setUnauthorizedHandler(null)
      window.clearInterval(timer)
      window.removeEventListener('focus', check)
      window.removeEventListener('pageshow', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [user, endSession])

  const handleSignIn = async (event: FormEvent) => {
    event.preventDefault()
    setErrorMessage('')
    try {
      setUser(await signIn(authEmail, authPassword))
      setAuthPassword('')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to sign in.')
    }
  }

  if (!authReady) return <div className="loading-screen"><LoaderCircle className="spin" /> Preparing your private tracker…</div>

  if (!user) return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="brand-lockup"><div className="brand-mark">P</div><span>Paisa</span></div>
        <h1>Welcome back.</h1>
        <p>Sign in with the owner email and password configured for your private tracker. Your entries stay on your PostgreSQL server and sync across devices.</p>
        <form onSubmit={(event) => void handleSignIn(event)} className="auth-form">
          <label htmlFor="auth-email">Owner email</label>
          <input id="auth-email" type="email" required autoComplete="username" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} placeholder="you@example.com" />
          <label htmlFor="auth-password">Password</label>
          <input id="auth-password" type="password" required autoComplete="current-password" value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} />
          <button type="submit" className="button button-dark full-button">Sign in <ArrowUpRight size={16} /></button>
        </form>
        {errorMessage && <p className="error-text" role="alert">{errorMessage}</p>}
        <div className="auth-privacy"><ShieldCheck size={15} /> Only the configured owner credentials can access this tracker.</div>
      </div>
    </main>
  )

  return <Tracker key={user.email} user={user} onSignedOut={() => endSession('')} />
}

function Tracker({ user, onSignedOut }: { user: User; onSignedOut: () => void }) {
  const [now] = useState(() => new Date())
  const [transactions, setTransactions] = useState<ExpenseTransaction[]>([])
  const [corrections, setCorrections] = useState<LearnedCorrection[]>([])
  const [rules, setRules] = useState<Array<{ normalized_match: string; item: string | null; category_name: string | null; kind: TransactionKind | null; payment_mode: PaymentMode | null }>>([])
  const [categories, setCategories] = useState<string[]>(defaultCategories)
  const [cards, setCards] = useState<CreditCard[]>([])
  const [budgets, setBudgets] = useState<Budget[]>([])
  const [cycleStart, setCycleStart] = useState(1)
  const [page, setPage] = useState<Page>('overview')
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }) }, [page])
  // Which side the new page arrives from.
  const [turn, setTurn] = useState<{ page: Page; dir?: 'forward' | 'back' }>({ page: 'overview' })
  if (turn.page !== page) {
    const order: Page[] = ['overview', 'transactions', 'analysis', 'import', 'rules', 'settings']
    setTurn({ page, dir: order.indexOf(page) > order.indexOf(turn.page) ? 'forward' : 'back' })
  }
  const scrolled = useScrolled(44)
  useSwipeRows()
  const [period, setPeriod] = useState<'month' | 'cycle'>('month')
  const [phrase, setPhrase] = useState('')
  const [preview, setPreview] = useState<PreviewEntry[]>([])
  const [isParsing, setIsParsing] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [activeMessage, setActiveMessage] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [editId, setEditId] = useState<string | null>(null)
  const [duplicatePrompt, setDuplicatePrompt] = useState<DuplicatePrompt | null>(null)
  const [searchText, setSearchText] = useState('')
  const [transactionFilters, setTransactionFilters] = useState({
    from: '', to: '', createdFrom: '', createdTo: '', minAmount: '', maxAmount: '', item: '', kind: '', category: '',
    paymentMode: '', currency: '', source: '', notes: '', transactionId: '',
    importBatchId: '', currentMonthSpending: true,
  })
  const [analysisRange, setAnalysisRange] = useState<'1' | '2' | '3' | 'all'>('1')
  const [analysisKind, setAnalysisKind] = useState('')
  const [analysisCategory, setAnalysisCategory] = useState('')
  const [analysisFrom, setAnalysisFrom] = useState('')
  const [analysisTo, setAnalysisTo] = useState('')
  const [showSalaryForm, setShowSalaryForm] = useState(false)
  const [salaryAmount, setSalaryAmount] = useState('')
  const [salaryMonth, setSalaryMonth] = useState(toLocalDate(now).slice(0, 7))
  const [salaryPromptDismissed, setSalaryPromptDismissed] = useState(false)
  const [importRows, setImportRows] = useState<ImportPreviewRow[]>([])
  const [importName, setImportName] = useState('')
  const [importSourceTotal, setImportSourceTotal] = useState<number | null>(null)
  const [importError, setImportError] = useState('')
  const [importInvalidRowIds, setImportInvalidRowIds] = useState<Set<string>>(() => new Set())
  const [isImporting, setIsImporting] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [keywordCategory, setKeywordCategory] = useState('Food')
  const [keywordItem, setKeywordItem] = useState('')
  const [newCategory, setNewCategory] = useState('')
  const [editingCategory, setEditingCategory] = useState<string | null>(null)
  const [categoryDraft, setCategoryDraft] = useState('')
  const [deletingCategory, setDeletingCategory] = useState<string | null>(null)
  const [budgetCategory, setBudgetCategory] = useState('Food')
  const [budgetAmount, setBudgetAmount] = useState('')
  const [askQuestion, setAskQuestion] = useState('')
  const [askAnswer, setAskAnswer] = useState('')
  const [isAsking, setIsAsking] = useState(false)
  const [cycleBudgetInput, setCycleBudgetInput] = useState('')
  const [pivotSelection, setPivotSelection] = useState<Record<string, string>>({})
  const [pivotState, setPivotState] = useState<Partial<PivotTableUIProps>>({
    rows: ['category'], cols: ['kind'], vals: ['amount'], aggregatorName: 'Sum', rendererName: 'Table',
  })

  const setMessage = (message: string) => {
    setActiveMessage(message)
    window.setTimeout(() => setActiveMessage(''), 3500)
  }

  const refresh = useCallback(async (activeUser: User) => {
    setIsLoading(true)
    setErrorMessage('')
    try {
      const [rows, learned, savedRules, savedCategories, savedBudgets, savedCycle, savedCards] = await Promise.all([
        loadTransactions(activeUser.id),
        loadCorrections(activeUser.id),
        loadKeywordRules(activeUser.id),
        loadCategories(activeUser.id),
        loadBudgets(activeUser.id),
        loadCycleStartDay(activeUser.id),
        loadCards(),
      ])
      setCards(savedCards)
      setTransactions(rows)
      setCorrections(learned)
      setRules(savedRules)
      setCategories(savedCategories)
      setBudgets(savedBudgets)
      setCycleStart(savedCycle)
      setCycleBudgetInput(String(savedBudgets.find((budget) => budget.period_type === 'salary_cycle')?.amount ?? ''))
      setBudgetCategory(savedCategories[0] ?? 'Food')
      setKeywordCategory((current) => savedCategories.includes(current) ? current : savedCategories[0] ?? '')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to load your tracker data.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(user), 0)
    return () => window.clearTimeout(timer)
  }, [refresh, user])

  const ledgerTransactions = transactions
  const [periodStart, periodEnd] = useMemo(() => getPeriodRange(period, cycleStart, now), [period, cycleStart, now])
  const currentTransactions = useMemo(
    () => ledgerTransactions.filter((item) => item.occurred_on >= periodStart && item.occurred_on <= periodEnd),
    [ledgerTransactions, periodStart, periodEnd],
  )
  const totals = useMemo(() => calculateTotals(currentTransactions), [currentTransactions])
  const remaining = Math.max(0, totals.income - totals.spent - totals.invested - totals.saved)
  const savingsRate = totals.income > 0 ? Math.max(0, (totals.income - totals.spent - totals.invested - totals.saved) / totals.income * 100) : 0
  const monthKeys = useMemo(() => getCalendarMonthKeys(now), [now])
  const currentMonthKey = monthKeys.current
  const previousMonthKey = monthKeys.previous
  const analysisMonthKeys = useMemo(() => {
    if (analysisRange === 'all') {
      const firstTransactionMonth = ledgerTransactions
        .map((item) => item.occurred_on.slice(0, 7))
        .sort()[0] ?? currentMonthKey
      const [firstYear, firstMonth] = firstTransactionMonth.split('-').map(Number)
      const [currentYear, currentMonth] = currentMonthKey.split('-').map(Number)
      const count = Math.max(1, (currentYear - firstYear) * 12 + currentMonth - firstMonth + 1)
      return Array.from({ length: count }, (_, index) =>
        new Date(Date.UTC(firstYear, firstMonth - 1 + index, 1)).toISOString().slice(0, 7),
      )
    }
    const count = Number(analysisRange)
    return Array.from({ length: count }, (_, index) => {
      const [year, month] = currentMonthKey.split('-').map(Number)
      return new Date(Date.UTC(year, month - 1 - index, 1)).toISOString().slice(0, 7)
    }).reverse()
  }, [analysisRange, currentMonthKey, ledgerTransactions])
  const analysisTransactions = useMemo(() => ledgerTransactions.filter((item) => {
    if (analysisRange !== 'all' && item.occurred_on.slice(0, 7) < (analysisMonthKeys[0] ?? currentMonthKey)) return false
    if (analysisFrom && item.occurred_on < analysisFrom) return false
    if (analysisTo && item.occurred_on > analysisTo) return false
    if (analysisKind && item.kind !== analysisKind) return false
    if (analysisCategory && (item.category ?? 'Uncategorized') !== analysisCategory) return false
    return true
  }), [ledgerTransactions, analysisRange, analysisMonthKeys, currentMonthKey, analysisKind, analysisCategory, analysisFrom, analysisTo])
  const monthComparison = useMemo(
    () => compareMonthlySpending(ledgerTransactions, currentMonthKey, previousMonthKey),
    [ledgerTransactions, currentMonthKey, previousMonthKey],
  )
  const hasCurrentMonthIncome = ledgerTransactions.some((item) =>
    item.kind === 'income'
      && item.occurred_on.startsWith(currentMonthKey)
      && (item.category === 'Salary' || normalize(item.item).includes('salary')),
  )
  const daysRemaining = daysLeftInPeriod(period, cycleStart, toLocalDate(now))
  const safePerDay = remaining / daysRemaining
  const latest = [...currentTransactions].sort((a, b) => b.occurred_on.localeCompare(a.occurred_on)).slice(0, 6)

  const handleParse = async (event?: FormEvent) => {
    event?.preventDefault()
    if (!phrase.trim()) return
    setIsParsing(true)
    setErrorMessage('')
    setActiveMessage('')
    try {
      const parsedEntries = parsePhraseEntries(phrase).map((entry) => {
        const category = entry.category && categories.includes(entry.category) ? entry.category : null
        return { ...entry, category, needsReview: !entry.amount || (!category && entry.kind !== 'transfer') }
      })
      const transformed: PreviewEntry[] = []
      for (const parsed of parsedEntries) {
        const key = normalize(parsed.item)
        const learned = corrections.find((item) => item.normalized_item === key)
        if (learned) {
          transformed.push({
            ...parsed,
            item: learned.item,
            category: learned.category_name,
            kind: learned.kind,
            payment_mode: learned.payment_mode,
            needsReview: !parsed.amount || !learned.category_name,
          })
          continue
        }
        const matchedRule = rules.find((rule) => rule.normalized_match && normalize(parsed.originalPhrase).includes(rule.normalized_match))
        if (matchedRule) {
          transformed.push({
            ...parsed,
            item: matchedRule.item || parsed.item,
            category: matchedRule.category_name || parsed.category,
            kind: matchedRule.kind || parsed.kind,
            payment_mode: matchedRule.payment_mode || parsed.payment_mode,
            needsReview: !parsed.amount || !(matchedRule.category_name || parsed.category),
          })
          continue
        }
        if (!parsed.category) {
          try {
            const result = await parseUnknownPhrase(parsed.originalPhrase, categories)
            transformed.push({
              ...parsed,
              item: result.item || parsed.item,
              category: result.category || parsed.category,
              kind: result.kind || parsed.kind,
              payment_mode: result.payment_mode || parsed.payment_mode,
              needsReview: !parsed.amount || !(result.category || parsed.category),
            })
          } catch (error) {
            transformed.push(parsed)
            setMessage(error instanceof Error ? error.message : 'AI is unavailable; complete the entry manually.')
          }
        } else {
          transformed.push(parsed)
        }
      }
      setPreview(transformed.map((entry) => ({ ...entry, ...assignCard(entry.originalPhrase, entry.kind, entry.payment_mode, cards) })))
    } finally {
      setIsParsing(false)
    }
  }

  const updatePreview = (index: number, field: keyof ParsedEntry, value: string | number | null) => updatePreviewFields(index, { [field]: value })

  const updatePreviewFields = (index: number, changes: Partial<ParsedEntry>) => {
    setPreview((current) => current.map((entry, entryIndex) => {
      if (entryIndex !== index) return entry
      const updated = { ...entry, ...changes, corrected: true }
      // Changing to or from a bill payment changes what the card and mode mean.
      if (changes.kind && (changes.kind === 'transfer') !== (entry.kind === 'transfer')) {
        if (changes.kind === 'transfer' && updated.payment_mode === 'card') updated.payment_mode = null
        else if (changes.kind !== 'transfer' && updated.card_id) updated.payment_mode = 'card'
      }
      updated.needsReview = !updated.amount || (!updated.category && updated.kind !== 'transfer')
      return updated
    }))
  }

  // Saved entries that match a preview row. The row being edited never matches itself,
  // and an edit that leaves date, item and amount alone needs no confirmation.
  const savedMatches = (entry: PreviewEntry): ExpenseTransaction[] => {
    if (!entry.amount) return []
    const edited = editId ? transactions.find((item) => item.id === editId) : undefined
    if (edited && duplicateKey(edited) === duplicateKey(entry)) return []
    return duplicateCandidates(transactions.filter((item) => item.id !== editId), { ...entry, amount: entry.amount })
  }

  const clearPreview = () => {
    setPreview([])
    setPhrase('')
    setEditId(null)
  }

  const savePreview = () => {
    if (!preview.length) return
    if (preview.some((entry) => !entry.item.trim() || !entry.amount || entry.amount <= 0 || !isCalendarDate(entry.occurred_on) || (!entry.category && entry.kind !== 'transfer'))) {
      setErrorMessage('Add an item, date, valid amount, and category to every entry before saving. Transfers do not require a category.')
      return
    }
    setErrorMessage('')
    const matches: DuplicateMatch[] = []
    const duplicated = new Set<PreviewEntry>()
    const seen = new Map<string, PreviewEntry>()
    preview.forEach((entry) => {
      const saved = savedMatches(entry)[0]
      const earlier = seen.get(duplicateKey(entry))
      const existing = saved ?? earlier
      if (existing) {
        duplicated.add(entry)
        matches.push({ incoming: { ...entry, amount: entry.amount! }, existing: { ...existing, amount: existing.amount! }, where: saved ? 'Already saved' : 'Also in this entry' })
      }
      seen.set(duplicateKey(entry), entry)
    })
    if (!matches.length) {
      void commitPreview(preview)
      return
    }
    setDuplicatePrompt({
      matches,
      newLabel: 'It is new — save it',
      duplicateLabel: 'It is a duplicate — don’t save',
      onNew: () => void commitPreview(preview),
      onDuplicate: () => {
        const remaining = preview.filter((entry) => !duplicated.has(entry))
        if (remaining.length) void commitPreview(remaining)
        else {
          clearPreview()
          setMessage('Duplicate discarded. Nothing was saved.')
        }
      },
    })
  }

  const commitPreview = async (accepted: PreviewEntry[]) => {
    setIsSaving(true)
    setErrorMessage('')
    try {
      const entries = accepted.map((entry) => ({
          occurred_on: entry.occurred_on,
          item: entry.item.trim(),
          amount: Number(entry.amount),
          currency: 'INR',
          kind: entry.kind,
          category: entry.kind === 'transfer' ? null : entry.kind === 'savings' ? entry.category || 'Savings' : entry.category,
          payment_mode: entry.payment_mode,
          card_id: entry.card_id ?? null,
          notes: null,
          source: 'manual',
          import_batch_id: null,
        }))
      if (editId && entries.length === 1) {
        const existing = transactions.find((item) => item.id === editId)
        // The form does not show notes, currency or origin, so keep what is stored.
        if (existing) await updateTransaction({ ...existing, ...entries[0], notes: existing.notes, currency: existing.currency, source: existing.source, import_batch_id: existing.import_batch_id }, user?.id)
      } else {
        await saveTransactions(entries, user?.id)
      }
      for (const entry of accepted) {
        if (entry.corrected) {
          const learned: LearnedCorrection = {
            original_phrase: entry.originalPhrase,
            normalized_item: normalize(parsePhrase(entry.originalPhrase).item),
            item: entry.item,
            category_name: entry.category,
            kind: entry.kind,
            payment_mode: entry.payment_mode,
          }
          if (entry.originalPhrase) await saveCorrection(learned, user?.id)
        }
      }
      await refresh(user)
      clearPreview()
      setMessage(accepted.length > 1 ? `${accepted.length} entries saved.` : 'Transaction saved.')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to save the transaction.')
    } finally {
      setIsSaving(false)
    }
  }

  const handleEdit = (transaction: ExpenseTransaction) => {
    setEditId(transaction.id)
    setPhrase('')
    setPreview([{
      item: transaction.item,
      amount: transaction.amount,
      occurred_on: transaction.occurred_on,
      category: transaction.category,
      kind: transaction.kind,
      payment_mode: transaction.payment_mode,
      card_id: transaction.card_id ?? null,
      needsReview: false,
      originalPhrase: transaction.item,
    }])
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleSaveTransactionRow = async (transaction: ExpenseTransaction) => {
    const before = transactions.find((item) => item.id === transaction.id)
    const matches = before && duplicateKey(before) === duplicateKey(transaction)
      ? []
      : duplicateCandidates(transactions.filter((item) => item.id !== transaction.id), transaction)
    if (matches.length) {
      const confirmed = await new Promise<boolean | null>((resolve) => setDuplicatePrompt({
        matches: matches.map((existing) => ({ incoming: transaction, existing, where: 'Already saved' })),
        newLabel: 'It is new — save it',
        duplicateLabel: 'It is a duplicate — don’t save',
        onNew: () => resolve(true),
        onDuplicate: () => resolve(false),
        onCancel: () => resolve(null),
      }))
      if (confirmed === null) return false
      if (!confirmed) {
        setMessage('Duplicate discarded. The row was not changed.')
        return true
      }
    }
    try {
      await updateTransaction(transaction, user?.id)
      await refresh(user)
      setMessage('Transaction updated.')
      return true
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to update the transaction.')
      throw error
    }
  }

  const handleDelete = async (transaction: ExpenseTransaction) => {
    if (!window.confirm(`Delete “${transaction.item}” for ${money(transaction.amount)}?`)) return
    try {
      await removeTransaction(transaction.id, user?.id)
      await refresh(user)
      setMessage('Transaction deleted.')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to delete the transaction.')
    }
  }

  const addSalary = async (event: FormEvent) => {
    event.preventDefault()
    const amount = Number(salaryAmount)
    if (!Number.isFinite(amount) || amount <= 0) {
      setErrorMessage('Enter a salary amount greater than zero.')
      return
    }
    setIsSaving(true)
    setErrorMessage('')
    try {
      const salaryEntry: Omit<ExpenseTransaction, 'id' | 'created_at' | 'user_id'> = {
        occurred_on: `${salaryMonth}-01`,
        item: 'Salary',
        amount,
        currency: 'INR',
        kind: 'income',
        category: 'Salary',
        payment_mode: null,
        notes: null,
        source: 'manual',
        import_batch_id: null,
      }
      const existingSalary = ledgerTransactions.find((item) =>
        item.kind === 'income'
        && item.occurred_on.startsWith(salaryMonth)
        && (item.category === 'Salary' || normalize(item.item).includes('salary')),
      )
      if (existingSalary) {
        await updateTransaction({ ...existingSalary, ...salaryEntry, notes: existingSalary.notes }, user?.id)
      } else {
        await saveTransactions([salaryEntry], user?.id)
      }
      await refresh(user)
      setSalaryAmount('')
      setShowSalaryForm(false)
      setSalaryPromptDismissed(salaryMonth === currentMonthKey)
      setMessage('Salary recorded.')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to record salary.')
    } finally {
      setIsSaving(false)
    }
  }

  const handleImportFile = async (file?: File) => {
    if (!file) return
    setImportName(file.name)
    setImportSourceTotal(null)
    setImportError('')
    setImportInvalidRowIds(new Set())
    setIsImporting(true)
    try {
      const { previewCsvDetails, previewWorkbookDetails } = await import('./lib/importer')
      const result = file.name.toLowerCase().endsWith('.csv')
        ? previewCsvDetails(await file.text())
        : await previewWorkbookDetails(await file.arrayBuffer())
      const rows = result.rows.map((row) => ({
        ...row,
        // An alias can point at a category that was renamed or deleted.
        category: (row.category && categories.includes(row.category) ? row.category : null) ?? categories.find((category) => normalize(category) === normalize(row.source_category ?? '')) ?? null,
        ...assignCard(`${row.item} ${row.card_hint}`, row.kind, row.payment_mode, cards),
      }))
      if (!rows.length) throw new Error('No usable rows found. Each sheet needs an item/description and amount column.')
      setImportRows(rows)
      setImportSourceTotal(result.sourceTotal)
    } catch (error) {
      setImportRows([])
      setImportError(error instanceof Error ? error.message : 'Unable to read this workbook.')
    } finally {
      setIsImporting(false)
    }
  }

  const updateImportRow = (id: string, field: keyof ImportPreviewRow, value: string | number) => updateImportRowFields(id, { [field]: value })

  const updateImportRowFields = (id: string, changes: Partial<ImportPreviewRow>) => {
    setImportRows((rows) => rows.map((row) => row.id === id ? { ...row, ...changes } : row))
    setImportInvalidRowIds((invalidRows) => new Set([...invalidRows].filter((rowId) => rowId !== id)))
    setImportError('')
  }

  const commitImport = () => {
    if (!importRows.length) return
    const invalidRows = importRows.filter((row) =>
      !row.item.trim()
      || row.amount <= 0
      || !Number.isFinite(row.amount)
      || !isCalendarDate(row.occurred_on)
      || (!row.category && row.kind !== 'transfer'),
    )
    if (invalidRows.length) {
      setImportInvalidRowIds(new Set(invalidRows.map((row) => row.id)))
      setImportError('Complete each date, item, amount, and category before importing. Transfers do not require a category.')
      return
    }
    setImportError('')
    setImportInvalidRowIds(new Set())
    const matches: DuplicateMatch[] = []
    const seen = new Map<string, ImportPreviewRow>()
    importRows.forEach((row) => {
      const saved = duplicateCandidates(ledgerTransactions, row)[0]
      const existing = saved ?? seen.get(duplicateKey(row))
      if (existing) matches.push({ incoming: row, existing, where: saved ? 'Already saved' : 'Also in this file' })
      seen.set(duplicateKey(row), row)
    })
    if (!matches.length) {
      void saveImport(importRows)
      return
    }
    setDuplicatePrompt({
      matches,
      newLabel: `All are new — import ${importRows.length} rows`,
      duplicateLabel: `Skip ${importDuplicateIds.size} duplicate(s)`,
      onNew: () => void saveImport(importRows),
      onDuplicate: () => void saveImport(importRows.filter((row) => !importDuplicateIds.has(row.id))),
    })
  }

  const saveImport = async (rows: ImportPreviewRow[]) => {
    if (!rows.length) {
      setImportRows([])
      setImportName('')
      setMessage('Every row was a duplicate. Nothing was imported.')
      return
    }
    setIsSaving(true)
    try {
      const { toImportedTransaction } = await import('./lib/importer')
      await saveImportBatch(importName, rows.map((row) => toImportedTransaction(row)), importSourceTotal)
      await refresh(user)
      setImportRows([])
      setImportName('')
      setImportSourceTotal(null)
      setMessage(`${rows.length} transactions imported (${money(importPreviewTotal(rows))}).`)
    } catch (error) {
      setImportError(error instanceof Error ? error.message : 'Import could not be completed.')
    } finally {
      setIsSaving(false)
    }
  }

  const cardName = (id: string | null | undefined) => cards.find((card) => card.id === id)?.name ?? ''

  const saveCreditCard = async (card: Omit<CreditCard, 'id'> & { id?: string }) => {
    try {
      await saveCard(card)
      await refresh(user)
      setMessage('Credit card saved.')
      return true
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to save the card.')
      return false
    }
  }

  const removeCreditCard = async (card: CreditCard) => {
    const linked = transactions.filter((item) => item.card_id === card.id).length
    if (!window.confirm(`Remove ${card.name}? Its ${linked} entries are kept but no longer count as credit card dues.`)) return
    try {
      await deleteCard(card.id)
      await refresh(user)
      setMessage('Credit card removed.')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to remove the card.')
    }
  }

  const linkToCard = async (cardId: string, ids: string[]) => {
    try {
      await assignToCard(cardId, ids)
      await refresh(user)
      setMessage(`${ids.length} entries linked to ${cardName(cardId)}.`)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to link the entries.')
    }
  }

  const payCardBill = (card: CreditCard, amount: number) => {
    setEditId(null)
    setPreview([{ item: `${card.name} bill`, amount, occurred_on: toLocalDate(now), kind: 'transfer', category: null, payment_mode: 'upi', card_id: card.id, needsReview: false, originalPhrase: '' }])
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const exportCsv = () => {
    const headers = ['Date', 'Item', 'Amount', 'Currency', 'Type', 'Category', 'Payment mode', 'Notes', 'Card']
    const rows = transactions.map((item) => [item.occurred_on, item.item, item.amount, item.currency, item.kind, item.category ?? '', item.payment_mode ?? '', item.notes ?? '', cardName(item.card_id)])
    downloadBlob(new Blob([toCsv([headers, ...rows])], { type: 'text/csv;charset=utf-8' }), 'paisa-transactions.csv')
  }

  const exportExcel = async () => {
    const ExcelJS = await import('exceljs')
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Transactions')
    sheet.columns = [
      { header: 'Date', key: 'occurred_on', width: 14 },
      { header: 'Item', key: 'item', width: 24 },
      { header: 'Amount', key: 'amount', width: 14 },
      { header: 'Currency', key: 'currency', width: 12 },
      { header: 'Type', key: 'kind', width: 16 },
      { header: 'Category', key: 'category', width: 22 },
      { header: 'Payment mode', key: 'payment_mode', width: 16 },
      { header: 'Notes', key: 'notes', width: 30 },
      { header: 'Card', key: 'card', width: 22 },
    ]
    transactions.forEach((item) => sheet.addRow({ ...item, card: cardName(item.card_id) }))
    const buffer = await workbook.xlsx.writeBuffer()
    downloadBlob(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'paisa-transactions.xlsx')
  }

  const addUserCategory = async (event: FormEvent) => {
    event.preventDefault()
    try {
      await addCategory(newCategory, user?.id)
      setNewCategory('')
      await refresh(user)
      setMessage('Category added.')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to add category.')
    }
  }

  const renameUserCategory = async (event: FormEvent) => {
    event.preventDefault()
    if (!editingCategory) return
    try {
      await renameCategory(editingCategory, categoryDraft, user?.id)
      setEditingCategory(null)
      setCategoryDraft('')
      await refresh(user)
      setMessage('Category renamed. Existing transactions and rules were updated too.')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to rename category.')
    }
  }

  const deleteUserCategory = async (name: string, moveTo: string | null) => {
    setDeletingCategory(null)
    try {
      await deleteCategory(name, moveTo)
      setEditingCategory(null)
      // A filter on the removed name would silently hide everything.
      setAnalysisCategory((current) => current === name ? '' : current)
      setTransactionFilters((current) => current.category === name ? { ...current, category: '' } : current)
      await refresh(user)
      setMessage(`Category “${name}” deleted.`)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to delete the category.')
    }
  }

  const addUserBudget = async (event: FormEvent) => {
    event.preventDefault()
    const amount = Number(budgetAmount)
    if (!Number.isFinite(amount) || amount <= 0) {
      setErrorMessage('Enter a budget amount greater than zero.')
      return
    }
    try {
      await saveBudget({ category_name: budgetCategory, period_type: period === 'month' ? 'calendar_month' : 'salary_cycle', amount }, user?.id)
      setBudgetAmount('')
      await refresh(user)
      setMessage('Budget saved.')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to save budget.')
    }
  }

  const saveCycleBudget = async (event: FormEvent) => {
    event.preventDefault()
    try {
      await saveBudget({ category_name: 'All categories', period_type: 'salary_cycle', amount: Number(cycleBudgetInput) }, user?.id)
      await refresh(user)
      setMessage('Salary-cycle budget saved.')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to save the budget.')
    }
  }

  const addRule = async (event: FormEvent) => {
    event.preventDefault()
    const text = keyword.trim()
    if (!text) return
    try {
      await saveKeywordRule({
        phrase: text,
        normalized_match: normalize(text),
        item: keywordItem.trim() || text,
        category_name: keywordCategory,
        kind: keywordCategory === 'Investments' ? 'investment' : keywordCategory === 'Savings' ? 'savings' : ['Salary', 'Other income'].includes(keywordCategory) ? 'income' : 'expense',
      }, user?.id)
      setKeyword('')
      setKeywordItem('')
      await refresh(user)
      setMessage('Keyword rule saved. It will be matched before AI.')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to save the keyword rule.')
    }
  }

  const askData = async (event: FormEvent) => {
    event.preventDefault()
    if (!askQuestion.trim()) return
    setIsAsking(true)
    setAskAnswer('')
    try {
      const normalizedQuestion = askQuestion.toLocaleLowerCase('en-IN')
      const currentDate = toLocalDate(now)
      const [currentYear, currentMonth] = currentDate.split('-').map(Number)
      let start = new Date(Date.UTC(currentYear, currentMonth - 1, 1))
      let end = new Date(Date.UTC(currentYear, currentMonth, 0))
      if (normalizedQuestion.includes('last month')) {
        start = new Date(Date.UTC(currentYear, currentMonth - 2, 1))
        end = new Date(Date.UTC(currentYear, currentMonth - 1, 0))
      } else if (normalizedQuestion.includes('last 7 days') || normalizedQuestion.includes('past week')) {
        end = new Date(`${currentDate}T00:00:00Z`)
        start = new Date(end)
        start.setUTCDate(start.getUTCDate() - 6)
      } else if (period === 'cycle') {
        ;[start, end] = [new Date(`${periodStart}T00:00:00Z`), new Date(`${periodEnd}T00:00:00Z`)]
      }
      const startDate = toLocalDate(start)
      const endDate = toLocalDate(end)
      if (/credit card|\bcard (?:spend|due)/.test(normalizedQuestion)) {
        // The server summary has no card detail, so this is worked out from the loaded entries.
        const bought = ledgerTransactions.filter((item) => isCreditPurchase(item) && item.occurred_on >= startDate && item.occurred_on <= endDate)
        setAskAnswer(`From ${startDate} to ${endDate}, you spent ${money(bought.reduce((sum, item) => sum + item.amount, 0))} on credit cards across ${bought.length} transactions. Current dues are under “Cash and card dues” on Overview.`)
        return
      }
      const grouped = await loadSummary(startDate, endDate)
      const { kind, category } = questionFilter(askQuestion, categories)
      const matched = grouped.filter((row) => row.kind === kind && (!category || row.category_name === category))
      const total = matched.reduce((sum, row) => sum + row.total, 0)
      const count = matched.reduce((sum, row) => sum + row.transaction_count, 0)
      const label = { investment: 'invested', income: 'received as income', withdrawal: 'withdrawn', savings: 'saved', transfer: 'transferred', expense: 'spent' }[kind]
      const breakdown = matched.slice(0, 5).map((row) => `${row.category_name}: ${money(row.total)}`).join(' · ')
      setAskAnswer(`From ${startDate} to ${endDate}, you ${label} ${money(total)} across ${count} transactions.${breakdown ? ` Breakdown: ${breakdown}.` : ''}`)
    } catch (error) {
      setAskAnswer(error instanceof Error ? error.message : 'Unable to query your data.')
    } finally {
      setIsAsking(false)
    }
  }

  const handleLogout = async () => {
    try {
      await signOut()
      onSignedOut()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to sign out.')
    }
  }

  const pageTitle: Record<Page, string> = {
    overview: 'Your money, in focus',
    transactions: 'Transactions',
    analysis: 'Your spending patterns',
    import: 'Bring your history',
    rules: 'Teach Paisa your language',
    settings: 'Your preferences',
  }

  const filteredTransactions = useMemo(() => ledgerTransactions.filter((item) => {
    const search = searchText.trim().toLocaleLowerCase('en-IN')
    const searchFields = [
      item.id, item.occurred_on, item.item, String(item.amount), item.currency, item.kind,
      item.category ?? '', item.payment_mode ?? '', item.notes ?? '', item.source,
      item.import_batch_id ?? '', item.created_at ?? '',
    ]
    if (search && !searchFields.some((value) => (value ?? '').toLocaleLowerCase('en-IN').includes(search))) return false
    if (transactionFilters.from && item.occurred_on < transactionFilters.from) return false
    if (transactionFilters.to && item.occurred_on > transactionFilters.to) return false
    if (transactionFilters.createdFrom && (!item.created_at || item.created_at.slice(0, 10) < transactionFilters.createdFrom)) return false
    if (transactionFilters.createdTo && (!item.created_at || item.created_at.slice(0, 10) > transactionFilters.createdTo)) return false
    if (transactionFilters.item && !item.item.toLocaleLowerCase('en-IN').includes(transactionFilters.item.toLocaleLowerCase('en-IN'))) return false
    if (transactionFilters.minAmount && item.amount < Number(transactionFilters.minAmount)) return false
    if (transactionFilters.maxAmount && item.amount > Number(transactionFilters.maxAmount)) return false
    if (transactionFilters.kind && item.kind !== transactionFilters.kind) return false
    if (transactionFilters.category === '__uncategorized' && item.category !== null) return false
    if (transactionFilters.category && transactionFilters.category !== '__uncategorized' && item.category !== transactionFilters.category) return false
    if (transactionFilters.paymentMode === '__none' && item.payment_mode !== null) return false
    if (transactionFilters.paymentMode === '__credit') { if (!item.card_id) return false }
    else if (transactionFilters.paymentMode === 'card') { if (item.payment_mode !== 'card' || item.card_id) return false }
    else if (transactionFilters.paymentMode && transactionFilters.paymentMode !== '__none' && item.payment_mode !== transactionFilters.paymentMode) return false
    if (transactionFilters.currency && item.currency !== transactionFilters.currency) return false
    if (transactionFilters.source && item.source !== transactionFilters.source) return false
    if (transactionFilters.notes && !(item.notes ?? '').toLocaleLowerCase('en-IN').includes(transactionFilters.notes.toLocaleLowerCase('en-IN'))) return false
    if (transactionFilters.transactionId && !item.id.toLocaleLowerCase('en-IN').includes(transactionFilters.transactionId.toLocaleLowerCase('en-IN'))) return false
    if (transactionFilters.importBatchId && !(item.import_batch_id ?? '').toLocaleLowerCase('en-IN').includes(transactionFilters.importBatchId.toLocaleLowerCase('en-IN'))) return false
    if (transactionFilters.currentMonthSpending && (item.kind !== 'expense' || !item.occurred_on.startsWith(currentMonthKey))) return false
    return true
  }).sort((a, b) => b.occurred_on.localeCompare(a.occurred_on)
    || (b.created_at ?? '').localeCompare(a.created_at ?? '')), [ledgerTransactions, searchText, transactionFilters, currentMonthKey])
  const resetTransactionFilters = () => {
    setSearchText('')
    setTransactionFilters({
      from: '', to: '', createdFrom: '', createdTo: '', minAmount: '', maxAmount: '', item: '', kind: '', category: '',
      paymentMode: '', currency: '', source: '', notes: '', transactionId: '',
      importBatchId: '', currentMonthSpending: false,
    })
  }
  const importDuplicateIds = (() => {
    const duplicates = new Set<string>()
    const seen = new Set<string>()
    importRows.forEach((row) => {
      const key = `${row.occurred_on}|${normalize(row.item)}|${row.amount}`
      if (duplicateCandidates(ledgerTransactions, row).length || seen.has(key)) duplicates.add(row.id)
      seen.add(key)
    })
    return duplicates
  })()

  const chartTransactions = currentTransactions.filter((item) => item.kind === 'expense')
  const analysisChartTransactions = analysisTransactions.filter((item) => item.kind === 'expense')
  const categoryChart = useMemo(() => {
    const totalsByCategory = new Map<string, number>()
    chartTransactions.forEach((item) => totalsByCategory.set(item.category ?? 'Uncategorized', (totalsByCategory.get(item.category ?? 'Uncategorized') ?? 0) + item.amount))
    return [...totalsByCategory].map(([name, value]) => ({ name, value }))
  }, [chartTransactions])
  const analysisCategoryChart = useMemo(() => {
    const totalsByCategory = new Map<string, number>()
    analysisChartTransactions.forEach((item) => totalsByCategory.set(item.category ?? 'Uncategorized', (totalsByCategory.get(item.category ?? 'Uncategorized') ?? 0) + item.amount))
    return [...totalsByCategory].map(([name, value]) => ({ name, value }))
  }, [analysisChartTransactions])
  const analysisTotals = useMemo(() => calculateTotals(analysisTransactions), [analysisTransactions])
  const categoryOption = {
    tooltip: { trigger: 'item', formatter: '{b}<br/>{c} · {d}%' },
    animation: !reducedMotion(),
    color: CATEGORY_COLORS,
    series: [{ type: 'pie', radius: ['55%', '78%'], avoidLabelOverlap: true, label: { show: false }, data: categoryChart }],
  }
  const analysisCategoryOption = {
    ...categoryOption,
    series: [{ ...categoryOption.series[0], data: analysisCategoryChart }],
  }
  const trendOption = useMemo(() => {
    const [currentYear, currentMonth] = toLocalDate(now).split('-').map(Number)
    const months = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(Date.UTC(currentYear, currentMonth - 1 - (5 - index), 1))
      return { key: date.toISOString().slice(0, 7), label: date.toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' }) }
    })
    const values = months.map(({ key }) => ledgerTransactions.filter((item) => item.occurred_on.startsWith(key) && item.kind === 'expense').reduce((sum, item) => sum + item.amount, 0))
    return {
      tooltip: { trigger: 'axis', valueFormatter: (value: number) => money(value) },
      grid: { left: 44, right: 12, top: 18, bottom: 24 },
      xAxis: { type: 'category', data: months.map(({ label }) => label), axisLine: { lineStyle: { color: '#e2e8e1' } }, axisTick: { show: false } },
      yAxis: { type: 'value', axisLabel: { formatter: (value: number) => value >= 1000 ? `${value / 1000}k` : value }, splitLine: { lineStyle: { color: '#eff1ed' } } },
      series: [{ data: values, type: 'line', smooth: true, symbolSize: 7, lineStyle: { color: '#286c50', width: 3 }, itemStyle: { color: '#286c50' }, areaStyle: { color: 'rgba(40,108,80,0.10)' } }],
    }
  }, [ledgerTransactions, now])
  const analysisTrendOption = useMemo(() => {
    const values = analysisMonthKeys.map((key) => analysisTransactions
      .filter((item) => item.occurred_on.startsWith(key) && item.kind === 'expense')
      .reduce((sum, item) => sum + item.amount, 0))
    return {
      tooltip: { trigger: 'axis', valueFormatter: (value: number) => money(value) },
      grid: { left: 56, right: 18, top: 24, bottom: 36, containLabel: true },
      xAxis: { type: 'category', data: analysisMonthKeys.map((key) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' })), axisLine: { lineStyle: { color: '#e2e8e1' } }, axisTick: { show: false } },
      yAxis: { type: 'value', axisLabel: { formatter: (value: number) => value >= 1000 ? `${value / 1000}k` : value }, splitLine: { lineStyle: { color: '#eff1ed' } } },
      series: [{ data: values, type: 'bar', barMaxWidth: 42, itemStyle: { color: '#477e5c', borderRadius: [5, 5, 0, 0] } }],
    }
  }, [analysisMonthKeys, analysisTransactions])

  const creditSplitOption = (() => {
    const monthly = (credit: boolean) => analysisMonthKeys.map((key) => analysisChartTransactions
      .filter((item) => item.occurred_on.startsWith(key) && isCreditPurchase(item) === credit)
      .reduce((sum, item) => sum + item.amount, 0))
    return {
      ...analysisTrendOption,
      legend: { top: 0 },
      grid: { ...analysisTrendOption.grid, top: 34 },
      series: [
        { name: 'Cash, UPI and debit', type: 'bar', stack: 'spend', barMaxWidth: 42, itemStyle: { color: '#477e5c' }, data: monthly(false) },
        { name: 'Credit card', type: 'bar', stack: 'spend', barMaxWidth: 42, itemStyle: { color: '#c98a1e' }, data: monthly(true) },
      ],
    }
  })()

  const insights = useMemo(() => {
    const result: Array<{ title: string; description: string; tone: 'amber' | 'green' | 'blue' }> = []
    const spendingDays = new Map<string, number>()
    ledgerTransactions.filter((item) => item.kind === 'expense').forEach((item) => spendingDays.set(item.occurred_on, (spendingDays.get(item.occurred_on) ?? 0) + item.amount))
    const dailyValues = [...spendingDays.values()]
    const average = dailyValues.length ? dailyValues.reduce((sum, amount) => sum + amount, 0) / dailyValues.length : 0
    const spike = [...spendingDays].sort((a, b) => b[1] - a[1])[0]
    if (spike && average > 0 && spike[1] > average * 2.4) result.push({ title: 'Spending spike', description: `${spike[0]} was ${Math.round(spike[1] / average)}× your average spending day.`, tone: 'amber' })
    const recurring = new Map<string, Set<string>>()
    ledgerTransactions.filter((item) => item.kind === 'expense').forEach((item) => {
      const key = normalize(item.item)
      const months = recurring.get(key) ?? new Set<string>()
      months.add(item.occurred_on.slice(0, 7))
      recurring.set(key, months)
    })
    const repeating = [...recurring].filter(([, months]) => months.size >= 3).slice(0, 3)
    repeating.forEach(([item]) => result.push({ title: 'Recurring payment', description: `${item.replace(/\b\w/g, (letter) => letter.toUpperCase())} appears in at least 3 months.`, tone: 'blue' }))
    const recentNoEntry = Array.from({ length: 7 }, (_, index) => {
      const day = new Date(`${toLocalDate(now)}T00:00:00Z`)
      day.setUTCDate(day.getUTCDate() - index)
      return toLocalDate(day)
    }).filter((day) => !ledgerTransactions.some((item) => item.occurred_on === day))
    if (recentNoEntry.length > 0) result.push({ title: 'Days with no entries', description: `${recentNoEntry.length} of the last 7 days have no transaction records.`, tone: 'green' })
    const currentDuplicates = ledgerTransactions.filter((item) => duplicateCandidates(ledgerTransactions.filter((other) => other.id !== item.id), item).length > 0)
    if (currentDuplicates.length) result.push({ title: 'Possible duplicates', description: `${currentDuplicates.length} transaction${currentDuplicates.length === 1 ? '' : 's'} match another by date, item, and amount.`, tone: 'amber' })
    budgets.filter((budget) => budget.period_type === (period === 'month' ? 'calendar_month' : 'salary_cycle')).forEach((budget) => {
      const actual = budget.category_name === 'All categories'
        ? totals.spent
        : currentTransactions.filter((item) => item.kind === 'expense' && item.category === budget.category_name).reduce((sum, item) => sum + item.amount, 0)
      if (actual > budget.amount) result.push({ title: 'Budget exceeded', description: `${budget.category_name} is ${money(actual - budget.amount)} over its ${money(budget.amount)} budget.`, tone: 'amber' })
    })
    return result
  }, [ledgerTransactions, budgets, period, totals.spent, currentTransactions, now])

  const pivotRows = useMemo(() => analysisTransactions.map((item) => ({
    date: item.occurred_on,
    item: item.item,
    category: item.category ?? 'Uncategorized',
    kind: item.kind,
    payment_mode: item.payment_mode ?? '—',
    amount: String(item.amount),
  })), [analysisTransactions])
  const drillRows = analysisTransactions.filter((item) => Object.entries(pivotSelection).every(([key, value]) => {
    const field = key as 'date' | 'item' | 'category' | 'kind' | 'payment_mode'
    if (!['date', 'item', 'category', 'kind', 'payment_mode'].includes(field)) return true
    const values: Record<string, string> = {
      date: item.occurred_on,
      item: item.item,
      category: item.category ?? 'Uncategorized',
      kind: item.kind,
      payment_mode: item.payment_mode ?? '—',
    }
    return values[field] === value
  }))

  const downloadReport = () => {
    const categoriesReport = categoryChart.map((item) => `- ${item.name}: ${money(item.value)}`).join('\n') || '- No expenses recorded'
    const report = [
      'PAISA PERSONAL FINANCE REPORT',
      `${period === 'month' ? 'Calendar month' : 'Salary cycle'}: ${periodStart} to ${periodEnd}`,
      '',
      `Income: ${money(totals.income)}`,
      `Expenses: ${money(totals.spent)}`,
      `Investments: ${money(totals.invested)}`,
      `Savings: ${money(totals.saved)}`,
      `Withdrawals: ${money(totals.withdrawn)}`,
      `Remaining: ${money(remaining)}`,
      `Savings rate: ${Math.round(savingsRate)}%`,
      `Safe to spend per day: ${money(safePerDay)}`,
      '',
      ...cards.flatMap((card) => {
        const due = cardSummary(card, ledgerTransactions, toLocalDate(now))
        return [`${card.name}: owed ${money(Math.max(0, due.owed))} (billed ${money(due.billed)}${due.dueDate ? `, due ${due.dueDate}` : ''}; not yet billed ${money(due.unbilled)})`]
      }),
      ...(cards.length ? [''] : []),
      'EXPENSES BY CATEGORY',
      categoriesReport,
      '',
      `Transactions recorded: ${currentTransactions.length}`,
      'Transfers such as credit-card bill payments are excluded from spending totals.',
      'Generated from your Paisa transaction records.',
    ].join('\n')
    downloadBlob(new Blob([report], { type: 'text/plain;charset=utf-8' }), `paisa-report-${periodStart}.txt`)
  }

  const entryForm = (
    <section className="entry-card">
      <div className="entry-heading">
        <div className="entry-icon"><Sparkles size={18} /></div>
        <div>
          <h2>{editId ? 'Edit transaction' : 'Quick entry'}</h2>
          <p>Write it naturally. We’ll show a preview.</p>
        </div>
      </div>
      <form onSubmit={handleParse}>
        <label className="sr-only" htmlFor="phrase-input">Describe a transaction</label>
        <textarea
          id="phrase-input"
          value={phrase}
          onChange={(event) => setPhrase(event.target.value)}
          placeholder={'tea for 25\npetrol 200 yesterday\nsip 5000, curd 10'}
          rows={3}
          disabled={Boolean(editId)}
        />
        <div className="entry-controls">
          <span><CalendarDays size={14} /> Today · INR</span>
          <button className="button button-dark" type="submit" disabled={isParsing || !phrase.trim()}>
            {isParsing ? <LoaderCircle className="spin" size={15} /> : <Sparkles size={15} />}
            {isParsing ? 'Reading…' : 'Review entry'}
          </button>
        </div>
      </form>
      <div className="manual-link">Need a blank form? <button onClick={() => {
        setEditId(null)
        setPreview([{ item: '', amount: null, occurred_on: toLocalDate(now), kind: 'expense', category: null, payment_mode: null, needsReview: true, originalPhrase: '', corrected: true }])
      }}>Add manually</button></div>
      {preview.length > 0 && (
        <div className="preview-list">
          <div className="preview-title"><span>Check before saving</span><button aria-label="Close preview" onClick={() => { setPreview([]); setEditId(null) }}><X size={15} /></button></div>
          {preview.map((entry, index) => {
            const found = savedMatches(entry)
            return (
              <div className="preview-entry" key={`${entry.originalPhrase}-${index}`}>
                <div className="form-grid">
                  <label>Item<input value={entry.item} onChange={(event) => updatePreview(index, 'item', event.target.value)} placeholder="What was it?" /></label>
                  <label>Amount (₹)<input type="number" min="0.01" step="0.01" value={entry.amount ?? ''} onChange={(event) => updatePreview(index, 'amount', event.target.value ? Number(event.target.value) : null)} placeholder="Required" /></label>
                  <label>Date<input type="date" value={entry.occurred_on} onChange={(event) => updatePreview(index, 'occurred_on', event.target.value)} /></label>
                  <label>Type<select value={entry.kind} onChange={(event) => updatePreview(index, 'kind', event.target.value as TransactionKind)}>
                    {(['expense', 'income', 'investment', 'savings', 'withdrawal', 'transfer'] as TransactionKind[]).map((kind) => <option key={kind} value={kind}>{kind}</option>)}
                  </select></label>
                  {entry.kind !== 'transfer' && <label>Category<select value={entry.category ?? ''} onChange={(event) => updatePreview(index, 'category', event.target.value || null)}>
                    <option value="">Choose category</option>
                    {categories.map((category) => <option key={category} value={category}>{category}</option>)}
                  </select></label>}
                  <label>Payment<PaymentSelect mode={entry.payment_mode} cardId={entry.card_id} kind={entry.kind} cards={cards} emptyLabel="Not specified" onChange={(value) => updatePreviewFields(index, value)} /></label>
                  {entry.kind === 'transfer' && cards.length > 0 && <label>Bill paid to card<select value={entry.card_id ?? ''} onChange={(event) => updatePreview(index, 'card_id', event.target.value || null)}>
                    <option value="">Not a card bill</option>
                    {cards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}
                  </select></label>}
                </div>
                {found.length > 0 && <p className="duplicate-warning">Possible duplicate: {found[0].item}, {found[0].occurred_on}, {money(found[0].amount)}.</p>}
                {entry.needsReview && <p className="field-note">An amount and category are required before saving. Unclear values are not guessed.</p>}
              </div>
            )
          })}
          <button className="button button-dark save-button" onClick={savePreview} disabled={isSaving}>
            {isSaving ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />}
            {editId ? 'Update transaction' : 'Save transaction'}
          </button>
        </div>
      )}
    </section>
  )

  const navItems: Array<{ id: Page; label: string; short: string; icon: typeof Home }> = [
    { id: 'overview', label: 'Overview', short: 'Home', icon: Home },
    { id: 'transactions', label: 'Transactions', short: 'Ledger', icon: Wallet },
    { id: 'analysis', label: 'Analysis', short: 'Analysis', icon: BarChart3 },
    { id: 'import', label: 'Import', short: 'Import', icon: FileSpreadsheet },
    { id: 'rules', label: 'Rules & learning', short: 'Rules', icon: Sparkles },
    { id: 'settings', label: 'Settings', short: 'Settings', icon: Settings2 },
  ]

  function startEntry() {
    if (page !== 'overview') setPage('overview')
    // The entry box mounts with the page, so wait for it before moving there.
    window.setTimeout(() => {
      const box = document.getElementById('phrase-input')
      box?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
      box?.focus({ preventScroll: true })
    }, 60)
  }

  return (
    <div className={scrolled ? 'app-shell scrolled' : 'app-shell'}>
      <aside className="sidebar">
        <div className="sidebar-inner">
        <div className="brand-lockup"><div className="brand-mark">P</div><span>Paisa</span><span className="brand-dot" /></div>
        <button className="new-entry" onClick={startEntry}><Plus size={17} /> New entry</button>
        <nav className="side-nav" style={{ '--tab': navItems.findIndex((item) => item.id === page) } as CSSProperties}>
          <span className="nav-indicator" aria-hidden="true" />
          {navItems.map(({ id, label, short, icon: Icon }) => (
            <button className={page === id ? 'nav-item active' : 'nav-item'} key={id} aria-label={label} title={label} aria-current={page === id ? 'page' : undefined} onClick={() => page === id ? window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' }) : setPage(id)}>
              <Icon size={18} strokeWidth={1.8} /><span className="nav-label">{label}</span><span className="nav-short" aria-hidden="true">{short}</span>{id === 'rules' && corrections.length > 0 && <span className="nav-count">{corrections.length}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="glance">
            <span className="glance-label">{period === 'month' ? 'Left this month' : 'Left this cycle'}</span>
            {totals.income > 0 ? <>
              <strong className={remaining < 0 ? 'glance-figure over' : 'glance-figure'}>{money(remaining)}</strong>
              <div className="glance-bar" aria-hidden="true">
                {([['spent', totals.spent], ['kept', totals.invested + totals.saved], ['left', Math.max(remaining, 0)]] as const).map(([part, amount]) => <span key={part} className={`flow-${part}`} style={{ flexGrow: amount }} />)}
              </div>
              <span className="glance-note">of {money(totals.income)} income</span>
            </> : <span className="glance-note">Add your salary to see what is left.</span>}
          </div>
          <div className="account-chip">
            <div className="avatar">{(user.email[0] ?? 'Y').toLocaleUpperCase()}</div>
            <div><strong title={user.email}>{user.email}</strong><span>Synced to your server</span></div>
            <button className="signout-button" aria-label="Sign out" title="Sign out" onClick={() => void handleLogout()}><LogOut size={16} /></button>
          </div>
        </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb"><div className="brand-mark" aria-hidden="true">P</div><strong className="title-full">{pageTitle[page]}</strong><strong className="title-short">{navItems.find((item) => item.id === page)?.label}</strong></div>
          <div className="topbar-actions">
            <label className="period-select"><CalendarDays size={15} /><select value={period} onChange={(event) => setPeriod(event.target.value as 'month' | 'cycle')} aria-label="Reporting period">
              <option value="month">Calendar month</option><option value="cycle">Salary cycle</option>
            </select><ChevronDown size={13} /></label>
            <button className="icon-button mobile-signout" aria-label="Sign out" title="Sign out" onClick={() => void handleLogout()}><LogOut size={17} /></button>
          </div>
        </header>

        <div className="content-wrap" key={page} data-page={page} data-dir={turn.dir}>
          {(activeMessage || errorMessage) && <div className={errorMessage ? 'toast toast-error' : 'toast'} role="status">{errorMessage || activeMessage}<button onClick={() => { setErrorMessage(''); setActiveMessage('') }} aria-label="Dismiss"><X size={14} /></button></div>}
          <div className="page-heading">
            <div><h1>{pageTitle[page]}</h1><p>{period === 'month' ? 'This month' : 'This salary cycle'}: {formatDate(periodStart)} to {formatDate(periodEnd)}</p></div>
            {page === 'overview' && <div className="heading-actions"><button className="button button-dark" onClick={() => setShowSalaryForm((visible) => !visible)}><Plus size={15} /> Add salary</button><button className="button button-outline" onClick={downloadReport}><FileDown size={15} /> Download report</button></div>}
          </div>

          {showSalaryForm && <section className="salary-editor">
            <div className="salary-editor-heading"><strong>Add salary for a month</strong><span>Saved as income dated on the first of the selected month.</span></div>
            <form onSubmit={(event) => void addSalary(event)}>
              <label>Month<input aria-label="Salary month" type="month" required value={salaryMonth} onChange={(event) => setSalaryMonth(event.target.value)} /></label>
              <label>Salary received (₹)<input aria-label="Salary amount" type="number" min="0.01" step="0.01" required value={salaryAmount} onChange={(event) => setSalaryAmount(event.target.value)} placeholder="e.g. 50000" /></label>
              <button className="button button-dark compact" type="submit" disabled={isSaving}>{isSaving ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />} Save salary</button>
              <button className="button button-outline compact" type="button" onClick={() => setShowSalaryForm(false)}>Cancel</button>
            </form>
          </section>}

          {page === 'overview' && (
            <>
              <section className="statement" aria-label="This period at a glance">
              <div className="metric-grid">
                <MetricCard label="Spent" value={<CountUp value={totals.spent} format={money} />} detail={`${currentTransactions.filter((item) => item.kind === 'expense').length} expenses`} icon={<ArrowUpRight size={17} />} tone="rose" />
                <MetricCard label="Investments + savings" value={<CountUp value={totals.invested + totals.saved} format={money} />} detail={`${money(totals.invested)} invested · ${money(totals.saved)} saved`} icon={<ArrowDownLeft size={17} />} tone="violet" />
                <MetricCard label="Remaining" value={<CountUp value={remaining} format={money} />} detail="Income − spending − investments − savings" icon={<Wallet size={17} />} tone="green" />
                <MetricCard label="Savings rate" value={<CountUp value={savingsRate} format={(rate) => `${Math.round(rate)}%`} />} detail={totals.income ? `Of ${money(totals.income)} income` : 'Add income to calculate'} icon={<BarChart3 size={17} />} tone="sand" />
              </div>
                <div className="flow-bar" role="img" aria-label={totals.income ? `Of ${money(totals.income)} income: ${money(totals.spent)} spent, ${money(totals.invested + totals.saved)} invested or saved, ${money(remaining)} remaining` : 'No income recorded yet'}>
                  {totals.income > 0 && ([['spent', totals.spent], ['kept', totals.invested + totals.saved], ['left', remaining]] as const).map(([part, amount]) => <span key={part} className={`flow-${part}`} style={{ flexGrow: amount }} />)}
                </div>
                <div className="pace">
                  <h2>Safe to spend</h2>
                  <p className="safe-number"><CountUp value={safePerDay} format={money} /><span>a day</span></p>
                  <p className="pace-note">For the {daysRemaining} {daysRemaining === 1 ? 'day' : 'days'} left, from the income recorded in this period.</p>
                </div>
              </section>
              {entryForm}
              {!hasCurrentMonthIncome && !salaryPromptDismissed && <section className="salary-prompt">
                <div><strong>No salary recorded for {monthKeys.current}</strong><p>If salary is missing from this month’s imports, add it now or later using “Add salary” on this page.</p></div>
                <button className="button button-dark compact" onClick={() => { setSalaryMonth(currentMonthKey); setShowSalaryForm(true) }}><Plus size={14} /> Add this month’s salary</button>
                <button className="salary-dismiss" aria-label="Dismiss salary reminder" title="Dismiss" onClick={() => setSalaryPromptDismissed(true)}><X size={15} /></button>
              </section>}
              {cards.length > 0 && <DuesPanel cards={cards} transactions={ledgerTransactions} today={toLocalDate(now)} free={totals.income - totals.spent - totals.invested - totals.saved} hasIncome={totals.income > 0} onPay={payCardBill} />}
              <div className="dashboard-grid">
                <section className="panel trend-panel">
                  <PanelHeading title="Spending trend" subtitle="Your monthly expenses" />
                  {ledgerTransactions.some((item) => item.kind === 'expense') ? <Suspense fallback={<EmptyState title="Loading chart" detail="Preparing the trend view." />}><ReactECharts option={trendOption} style={{ height: 245 }} notMerge /></Suspense> : <EmptyState title="Your trend starts here" detail="Add a few transactions to see your spending over time." />}
                </section>
              </div>
              <div className="dashboard-grid second-row">
                <section className="panel">
                  <PanelHeading title="Where it goes" subtitle="Expense categories" />
                  {categoryChart.length ? <Suspense fallback={<EmptyState title="Loading chart" detail="Preparing the category view." />}><ReactECharts option={categoryOption} style={{ height: 230 }} notMerge /><CategoryLegend items={categoryChart} /></Suspense> : <EmptyState title="No expenses yet" detail="Your category split will appear once you log spending." />}
                </section>
                <section className="panel">
                  <PanelHeading title="Recent activity" subtitle="Latest entries in this period" action={<button className="text-button" onClick={() => setPage('transactions')}>View all <ArrowUpRight size={13} /></button>} />
                  {latest.length ? <TransactionRows cards={cards} items={latest} onEdit={handleEdit} onDelete={(item) => void handleDelete(item)} /> : <EmptyState title="A fresh start" detail="Your transactions will show up here." />}
                </section>
              </div>
              <AskData question={askQuestion} setQuestion={setAskQuestion} answer={askAnswer} loading={isAsking} onSubmit={askData} />
            </>
          )}

          {page === 'transactions' && (
            <>
              {entryForm}
              <section className="panel transactions-panel">
                <div className="panel-toolbar"><PanelHeading title="All transactions" subtitle={`${filteredTransactions.length} records · newest first`} />
                  <div className="toolbar-actions"><label className="search-field"><Search size={15} /><input value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder="Search all fields" /></label><button className="button button-outline compact" onClick={() => void exportCsv()}>CSV</button><button className="button button-outline compact" onClick={() => void exportExcel()}>Excel</button></div>
                </div>
                <div className="ledger-filter-bar">
                  <span>Show</span>
                  <button className={transactionFilters.currentMonthSpending ? 'filter-chip active' : 'filter-chip'} onClick={() => setTransactionFilters({ ...transactionFilters, from: '', to: '', currentMonthSpending: true })}>Current month spending</button>
                  <button className={!transactionFilters.currentMonthSpending && !transactionFilters.from && !transactionFilters.to ? 'filter-chip active' : 'filter-chip'} onClick={() => setTransactionFilters({ ...transactionFilters, from: '', to: '', currentMonthSpending: false })}>All transactions</button>
                  {cards.length > 0 && <button className={transactionFilters.paymentMode === '__credit' ? 'filter-chip active' : 'filter-chip'} aria-pressed={transactionFilters.paymentMode === '__credit'} onClick={() => setTransactionFilters({ ...transactionFilters, currentMonthSpending: false, paymentMode: transactionFilters.paymentMode === '__credit' ? '' : '__credit' })}>Credit card</button>}
                  <button className="filter-chip" onClick={() => { setTransactionFilters({ ...transactionFilters, currentMonthSpending: false }); document.querySelector('.transaction-filters')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }}>Choose dates below</button>
                  <strong>{filteredTransactions.length} shown</strong>
                </div>
                <details className="transaction-filters">
                  <summary><Search size={13} /> More filters <span>Date range, item, amount, type, category, payment and source</span></summary>
                  <div className="filter-grid">
                    <label>From<input type="date" value={transactionFilters.from} onChange={(event) => setTransactionFilters({ ...transactionFilters, from: event.target.value })} /></label>
                    <label>To<input type="date" value={transactionFilters.to} onChange={(event) => setTransactionFilters({ ...transactionFilters, to: event.target.value })} /></label>
                    <label>Created from<input type="date" value={transactionFilters.createdFrom} onChange={(event) => setTransactionFilters({ ...transactionFilters, createdFrom: event.target.value })} /></label>
                    <label>Created to<input type="date" value={transactionFilters.createdTo} onChange={(event) => setTransactionFilters({ ...transactionFilters, createdTo: event.target.value })} /></label>
                    <label>Item contains<input value={transactionFilters.item} onChange={(event) => setTransactionFilters({ ...transactionFilters, item: event.target.value })} /></label>
                    <label>Min amount<input type="number" min="0" value={transactionFilters.minAmount} onChange={(event) => setTransactionFilters({ ...transactionFilters, minAmount: event.target.value })} /></label>
                    <label>Max amount<input type="number" min="0" value={transactionFilters.maxAmount} onChange={(event) => setTransactionFilters({ ...transactionFilters, maxAmount: event.target.value })} /></label>
                    <label>Type<select value={transactionFilters.kind} onChange={(event) => setTransactionFilters({ ...transactionFilters, kind: event.target.value })}><option value="">All types</option>{(['expense', 'income', 'investment', 'savings', 'withdrawal', 'transfer'] as TransactionKind[]).map((kind) => <option key={kind}>{kind}</option>)}</select></label>
                    <label>Category<select value={transactionFilters.category} onChange={(event) => setTransactionFilters({ ...transactionFilters, category: event.target.value })}><option value="">All categories</option><option value="__uncategorized">Uncategorized / none</option>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
                    <label>Payment mode<select value={transactionFilters.paymentMode} onChange={(event) => setTransactionFilters({ ...transactionFilters, paymentMode: event.target.value })}><option value="">All modes</option><option value="__none">Not specified</option><option value="__credit">Credit card</option>{(['cash', 'upi', 'card', 'bank', 'other'] as PaymentMode[]).map((mode) => <option key={mode} value={mode}>{mode === 'card' ? 'debit card' : mode}</option>)}</select></label>
                    <label>Currency<select value={transactionFilters.currency} onChange={(event) => setTransactionFilters({ ...transactionFilters, currency: event.target.value })}><option value="">All currencies</option>{[...new Set(ledgerTransactions.map((item) => item.currency))].sort().map((currency) => <option key={currency}>{currency}</option>)}</select></label>
                    <label>Source<select value={transactionFilters.source} onChange={(event) => setTransactionFilters({ ...transactionFilters, source: event.target.value })}><option value="">All sources</option><option value="manual">Manual</option><option value="import">Import</option></select></label>
                    <label>Notes contains<input value={transactionFilters.notes} onChange={(event) => setTransactionFilters({ ...transactionFilters, notes: event.target.value })} /></label>
                    <label>Transaction ID<input value={transactionFilters.transactionId} onChange={(event) => setTransactionFilters({ ...transactionFilters, transactionId: event.target.value })} /></label>
                    <label>Import batch ID<input value={transactionFilters.importBatchId} onChange={(event) => setTransactionFilters({ ...transactionFilters, importBatchId: event.target.value })} /></label>
                    <button className="text-button clear-filters" onClick={resetTransactionFilters}>Clear filters and show all</button>
                  </div>
                </details>
                {isLoading ? <EmptyState title="Loading transactions" detail="Syncing your private data." /> : filteredTransactions.length ? <EditableTransactionTable cards={cards} items={filteredTransactions} categories={categories} onSave={handleSaveTransactionRow} onDelete={(item) => void handleDelete(item)} /> : <EmptyState title="No matching transactions" detail="Choose another view or clear filters to see the full ledger." />}
              </section>
            </>
          )}

          {page === 'analysis' && (
            <>
              <section className="analysis-controls">
                <div className="analysis-controls-title"><strong>Analysis view</strong><span>Current month is selected by default. Patterns noticed below still use your full history.</span></div>
                <label>Time range<select value={analysisRange} onChange={(event) => setAnalysisRange(event.target.value as '1' | '2' | '3' | 'all')}><option value="1">Current month</option><option value="2">Last 2 months</option><option value="3">Last 3 months</option><option value="all">All history</option></select></label>
                <label>Transaction type<select value={analysisKind} onChange={(event) => setAnalysisKind(event.target.value)}><option value="">All types</option>{(['expense', 'income', 'investment', 'savings', 'withdrawal', 'transfer'] as TransactionKind[]).map((kind) => <option key={kind}>{kind}</option>)}</select></label>
                <label>Category<select value={analysisCategory} onChange={(event) => setAnalysisCategory(event.target.value)}><option value="">All categories</option><option>Uncategorized</option>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
                <label>From date<input type="date" value={analysisFrom} onChange={(event) => setAnalysisFrom(event.target.value)} /></label>
                <label>To date<input type="date" value={analysisTo} onChange={(event) => setAnalysisTo(event.target.value)} /></label>
                <button className="text-button analysis-clear" onClick={() => { setAnalysisRange('1'); setAnalysisKind(''); setAnalysisCategory(''); setAnalysisFrom(''); setAnalysisTo('') }}>Reset</button>
              </section>
              <section className="metric-grid compact-metrics">
                <MetricCard label="Expenses" value={money(analysisTotals.spent)} detail="Card purchases counted once" icon={<ArrowUpRight size={17} />} tone="rose" />
                <MetricCard label="Investments + savings" value={money(analysisTotals.invested + analysisTotals.saved)} detail={`${money(analysisTotals.invested)} invested · ${money(analysisTotals.saved)} saved`} icon={<ArrowDownLeft size={17} />} tone="violet" />
                <MetricCard label="Withdrawals" value={money(analysisTotals.withdrawn)} detail="Tracked separately" icon={<Wallet size={17} />} tone="green" />
                <MetricCard label="Income" value={money(analysisTotals.income)} detail="Recorded in the selected range" icon={<BarChart3 size={17} />} tone="sand" />
              </section>
              <section className="panel month-comparison-panel">
                <PanelHeading title="Month-over-month changes" subtitle={`Current month to date (${monthKeys.current}) vs the full previous month (${monthKeys.previous}) · positive spending changes are red`} />
                <div className="comparison-totals">
                  <div><span>Expenses</span><strong>{money(monthComparison.currentTotal)}</strong><small>Previous: {money(monthComparison.previousTotal)}</small><ChangePill current={monthComparison.currentTotal} previous={monthComparison.previousTotal} spending /></div>
                  <div><span>Savings</span><strong>{money(monthComparison.currentSavings)}</strong><small>Previous: {money(monthComparison.previousSavings)}</small><ChangePill current={monthComparison.currentSavings} previous={monthComparison.previousSavings} /></div>
                </div>
                <div className="comparison-table">
                  <div className="comparison-row comparison-header"><span>Category</span><span>This month</span><span>Previous month</span><span>Change</span></div>
                  {monthComparison.categories.length ? monthComparison.categories.map((row) => <div className="comparison-row" key={row.category}>
                    <strong>{row.category}</strong><span>{money(row.current)}</span><span>{money(row.previous)}</span>
                    <ChangePill current={row.current} previous={row.previous} spending />
                  </div>) : <div className="empty-inline">No current or previous month expense categories to compare yet.</div>}
                </div>
              </section>
              <div className="dashboard-grid">
                <section className="panel"><PanelHeading title="Category split" subtitle="Expenses within the selected analysis filters" />
                  {analysisCategoryChart.length ? <Suspense fallback={<EmptyState title="Loading chart" detail="Preparing the category view." />}><ReactECharts option={analysisCategoryOption} style={{ height: 275 }} notMerge /></Suspense> : <EmptyState title="Nothing to chart yet" detail="Your category split will populate as you add expenses." />}
                  {analysisCategoryChart.length > 0 && <CategoryLegend items={analysisCategoryChart} />}
                </section>
                <section className="panel"><PanelHeading title="Budget vs actual" subtitle={period === 'month' ? 'Calendar month budgets' : 'Salary-cycle budgets'} />
                  <BudgetActual transactions={analysisTransactions} budgets={budgets.filter((budget) => budget.period_type === (period === 'month' ? 'calendar_month' : 'salary_cycle'))} />
                </section>
              </div>
              <section className="panel chart-wide"><PanelHeading title="Monthly expense trend" subtitle="Expenses for the selected analysis range and filters." />
                {analysisChartTransactions.length ? <Suspense fallback={<EmptyState title="Loading chart" detail="Preparing the monthly trend." />}><ReactECharts option={analysisTrendOption} style={{ height: 245 }} notMerge /></Suspense> : <EmptyState title="Nothing to chart yet" detail="Your monthly expenses will appear here." />}
              </section>
              {cards.length > 0 && <section className="panel chart-wide"><PanelHeading title="Cash and credit spending" subtitle="Expenses each month, split by whether a credit card paid." />
                {analysisChartTransactions.length ? <Suspense fallback={<EmptyState title="Loading chart" detail="Preparing the split." />}><ReactECharts option={creditSplitOption} style={{ height: 245 }} notMerge /></Suspense> : <EmptyState title="Nothing to chart yet" detail="Your monthly expenses will appear here." />}
              </section>}
              <section className="panel chart-wide"><PanelHeading title="Daily spending heatmap" subtitle="Calendar days are aligned Sunday to Saturday; darker cells indicate higher spending." />
                {analysisChartTransactions.length ? <MonthlyHeatmap transactions={analysisChartTransactions} months={analysisRange === 'all' ? analysisMonthKeys.slice(-6) : analysisMonthKeys} /> : <EmptyState title="No daily entries yet" detail="The calendar will fill in as you record expenses." />}
              </section>
              <section className="panel pivot-panel"><PanelHeading title="Pivot analysis" subtitle="Drag fields into rows, columns, and values. Click a total to drill into transactions." />
                {pivotRows.length ? <PivotAccessibility><Suspense fallback={<EmptyState title="Loading pivot table" detail="Preparing interactive analysis." />}><PivotTableUI
                  data={pivotRows}
                  onChange={(next) => setPivotState(next)}
                  {...pivotState}
                  tableOptions={{ clickCallback: (_event, _value, filters) => setPivotSelection(filters as Record<string, string>) }}
                /></Suspense></PivotAccessibility> : <EmptyState title="No transactions for analysis" detail="Add or import transactions to use the pivot table." />}
                {Object.keys(pivotSelection).length > 0 && <div className="drilldown"><div className="drilldown-heading">Matching transactions <button className="text-button" onClick={() => setPivotSelection({})}>Clear filters <X size={12} /></button></div><TransactionRows cards={cards} items={drillRows} onEdit={handleEdit} onDelete={(item) => void handleDelete(item)} /></div>}
              </section>
              <section className="insights-section"><PanelHeading title="Patterns noticed" subtitle="Signals from your transaction history" />
                <div className="insight-grid">{insights.length ? insights.map((insight, index) => <div className={`insight-card ${insight.tone}`} key={`${insight.title}-${index}`}><div className="insight-dot" /><div><strong>{insight.title}</strong><p>{insight.description}</p></div></div>) : <div className="empty-inline"><CircleHelp size={17} /> Add more transaction history and we’ll surface recurring payments, spikes, duplicates, and budget overruns here.</div>}</div>
              </section>
              <AskData question={askQuestion} setQuestion={setAskQuestion} answer={askAnswer} loading={isAsking} onSubmit={askData} />
            </>
          )}

          {page === 'import' && (
            <section className="panel import-panel">
              <PanelHeading title="Import from Excel or CSV" subtitle="Each worksheet is inspected independently; review every row before it touches your ledger." />
              <label className="drop-zone">
                <input type="file" accept=".xlsx,.csv" onChange={(event) => void handleImportFile(event.target.files?.[0])} />
                {isImporting ? <LoaderCircle size={25} className="spin" /> : <Upload size={24} />}
                <strong>{isImporting ? 'Reading your workbook…' : 'Choose a workbook or CSV file'}</strong>
                <span>Multiple sheets, inconsistent headers, and category aliases are supported.</span>
              </label>
              {importError && <p className="error-text">{importError}</p>}
              {importRows.length > 0 && <>
                <div className="reconciliation"><div><span>File</span><strong>{importName}</strong></div><div><span>Rows ready</span><strong>{importRows.length}</strong></div><div><span>Source-reported total</span><strong>{importSourceTotal === null ? 'Not found' : money(importSourceTotal)}</strong></div><div><span>Preview total</span><strong>{money(importPreviewTotal(importRows))}</strong></div><div><span>Sheets</span><strong>{new Set(importRows.map((row) => row.sheet)).size}</strong></div><div><span>Difference</span><strong>{importSourceTotal === null ? '—' : money(importSourceTotal - importPreviewTotal(importRows))}</strong></div></div>
                <p className="import-note">Recognized category aliases are mapped automatically. Choose a category for any unrecognized or blank category; transfers do not require one. Header totals in your source file are not treated as transactions.</p>
                {importDuplicateIds.size > 0 && <p className="duplicate-warning">{importDuplicateIds.size} possible duplicate row(s). You will be asked to confirm before they are imported.</p>}
                <div className="table-scroll"><table className="data-table"><thead><tr><th>Sheet</th><th>Date</th><th>Item</th><th>Amount</th><th>Type</th><th>Source category</th><th>Category</th><th>Payment</th></tr></thead><tbody>
                  {importRows.slice(0, 100).map((row) => <tr className={importInvalidRowIds.has(row.id) ? 'import-row-invalid' : undefined} key={row.id}><td>{row.sheet}</td><td><input type="date" value={row.occurred_on} onChange={(event) => updateImportRow(row.id, 'occurred_on', event.target.value)} /></td><td><input value={row.item} onChange={(event) => updateImportRow(row.id, 'item', event.target.value)} />{importDuplicateIds.has(row.id) && <small className="duplicate-cell">Possible duplicate</small>}</td><td><input type="number" min="0.01" step="0.01" value={row.amount} onChange={(event) => updateImportRow(row.id, 'amount', Number(event.target.value))} /></td><td><select value={row.kind} onChange={(event) => updateImportRow(row.id, 'kind', event.target.value)}>{(['expense', 'income', 'investment', 'savings', 'withdrawal', 'transfer'] as TransactionKind[]).map((kind) => <option key={kind}>{kind}</option>)}</select></td><td>{row.source_category ?? '—'}</td><td><select value={row.category ?? ''} onChange={(event) => updateImportRow(row.id, 'category', event.target.value)}><option value="">Choose category</option>{categories.map((category) => <option key={category}>{category}</option>)}</select></td><td><PaymentSelect mode={row.payment_mode} cardId={row.card_id} kind={row.kind} cards={cards} emptyLabel="—" label="Payment" onChange={(value) => updateImportRowFields(row.id, value)} />{row.kind === 'transfer' && cards.length > 0 && <select aria-label="Bill paid to card" value={row.card_id ?? ''} onChange={(event) => updateImportRowFields(row.id, { card_id: event.target.value || null })}><option value="">Not a card bill</option>{cards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}</select>}</td></tr>)}
                </tbody></table></div>
                {importRows.length > 100 && <p className="import-note">Showing the first 100 rows for preview; all {importRows.length} rows will be imported.</p>}
                <div className="import-actions"><strong>Reconciled total: {money(importPreviewTotal(importRows))}</strong><button className="button button-dark" onClick={commitImport} disabled={isSaving}>{isSaving ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />} Import {importRows.length} rows</button></div>
              </>}
              <div className="privacy-callout"><ShieldCheck size={18} /><p><strong>Your file is only processed in this browser.</strong><span>Only reviewed transaction rows are saved to your account. The original workbook is not uploaded.</span></p></div>
            </section>
          )}

          {page === 'rules' && (
            <div className="settings-layout">
              <section className="panel settings-panel">
                <PanelHeading title="Add a phrase rule" subtitle="A saved rule is matched locally before any AI call." />
                <form className="settings-form" onSubmit={(event) => void addRule(event)}>
                  <label>Phrase or keyword<input value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="e.g. amma" required /></label>
                  <label>Item label<input value={keywordItem} onChange={(event) => setKeywordItem(event.target.value)} placeholder="e.g. Family transfer" /></label>
                  <label>Category<select value={keywordCategory} onChange={(event) => setKeywordCategory(event.target.value)}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
                  <button type="submit" className="button button-dark"><Plus size={15} /> Save rule</button>
                </form>
                <p className="hint-text">Examples: paruppu → Food · amma → Family transfers · sip → Investments. Your rules and corrections are private to your account.</p>
              </section>
              <section className="panel settings-panel"><PanelHeading title="Learned corrections" subtitle={`${corrections.length} saved correction${corrections.length === 1 ? '' : 's'}`} />
                {corrections.length ? <div className="learned-list">{corrections.map((item) => <div key={item.normalized_item}><div><strong>{item.original_phrase}</strong><span>→ {item.item} · {item.category_name ?? 'No category'}</span></div><Check size={15} /></div>)}</div> : <EmptyState title="Nothing learned yet" detail="When you edit a parsed entry before saving, the correction is remembered for next time." />}
                <div className="saved-rule-list"><strong>Saved phrase rules</strong>{rules.length ? rules.map((rule) => <div key={rule.normalized_match}><span>“{rule.normalized_match}” → {rule.category_name}</span><ArrowUpRight size={14} /></div>) : <p>No custom rules added.</p>}</div>
              </section>
            </div>
          )}

          {page === 'settings' && (
            <div className="settings-layout">
              <section className="panel settings-panel"><PanelHeading title="Categories" subtitle="Edit the list used in transaction entry and reports." />
                <div className="category-chips">{categories.map((category) => <span key={category}>{category}<button aria-label={`Rename ${category}`} title={`Rename ${category}`} onClick={() => { setEditingCategory(category); setCategoryDraft(category) }}><Pencil size={10} /></button>{category !== 'Salary' && category !== 'Savings' && <button aria-label={`Delete ${category}`} title={`Delete ${category}`} onClick={() => setDeletingCategory(category)}><Trash2 size={10} /></button>}</span>)}</div>
                {editingCategory && <form className="inline-form category-rename-form" onSubmit={(event) => void renameUserCategory(event)}><input aria-label="New category name" value={categoryDraft} onChange={(event) => setCategoryDraft(event.target.value)} /><button className="button button-dark" type="submit"><Check size={14} /> Rename</button><button className="button button-outline" type="button" onClick={() => setEditingCategory(null)}>Cancel</button></form>}
                <form className="inline-form" onSubmit={(event) => void addUserCategory(event)}><input value={newCategory} onChange={(event) => setNewCategory(event.target.value)} placeholder="New category name" /><button className="button button-dark" type="submit"><Plus size={15} /> Add</button></form>
              </section>
              <CardSettings cards={cards} transactions={ledgerTransactions} today={toLocalDate(now)} onSave={saveCreditCard} onDelete={(card) => void removeCreditCard(card)} onAssign={(cardId, ids) => void linkToCard(cardId, ids)} />
              <section className="panel settings-panel"><PanelHeading title="Salary cycle" subtitle="Choose the day your monthly cycle begins (1–28)." />
                <div className="inline-form"><label>Start day <select value={cycleStart} onChange={async (event) => {
                  const day = Number(event.target.value)
                  try { await saveCycleStartDay(day, user?.id); setCycleStart(day); setMessage('Salary cycle updated.') }
                  catch (error) { setErrorMessage(error instanceof Error ? error.message : 'Unable to update salary cycle.') }
                }}>{Array.from({ length: 28 }, (_, index) => index + 1).map((day) => <option key={day} value={day}>{day}</option>)}</select></label><span className="hint-text">Timezone: Asia/Kolkata · Currency: INR</span></div>
              </section>
              <section className="panel settings-panel"><PanelHeading title="Budgets" subtitle="Set a category budget for the selected period." />
                <form className="settings-form" onSubmit={(event) => void addUserBudget(event)}>
                  <label>Category<select value={budgetCategory} onChange={(event) => setBudgetCategory(event.target.value)}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
                  <label>Budget amount (₹)<input type="number" min="1" value={budgetAmount} onChange={(event) => setBudgetAmount(event.target.value)} placeholder="e.g. 8000" required /></label>
                  <button className="button button-dark" type="submit"><Plus size={15} /> Save budget</button>
                </form>
                <form className="inline-form cycle-budget-form" onSubmit={(event) => void saveCycleBudget(event)}><label>Overall salary-cycle budget<input type="number" min="1" value={cycleBudgetInput} onChange={(event) => setCycleBudgetInput(event.target.value)} placeholder="Optional" /></label><button className="button button-outline" type="submit" disabled={!cycleBudgetInput}>Save overall limit</button></form>
                {budgets.length > 0 && <div className="budget-list">{budgets.map((budget) => <div key={`${budget.period_type}-${budget.category_name}`}><span>{budget.category_name} <small>{budget.period_type === 'calendar_month' ? 'Monthly' : 'Salary cycle'}</small></span><strong>{money(budget.amount)}</strong></div>)}</div>}
              </section>
              <section className="panel settings-panel"><PanelHeading title="Your account" subtitle="Privacy and service configuration." />
                <div className="privacy-callout"><ShieldCheck size={18} /><p><strong>Single-owner access</strong><span>The API accepts only the owner email and bcrypt password configured on the server. Database credentials are never sent to the browser.</span></p></div>
                <div className="privacy-callout"><Cloud size={18} /><p><strong>PostgreSQL sync active</strong><span>Your entries are stored in the PostgreSQL database connected to this server, so they are the same on every device.</span></p></div>
              </section>
            </div>
          )}
          <footer className="page-footer"><span>PAISA · PRIVATE BY DESIGN</span><span>Asia/Kolkata · INR</span></footer>
        </div>
        {deletingCategory && <DeleteCategoryDialog
          name={deletingCategory}
          others={categories.filter((category) => category !== deletingCategory)}
          entries={transactions.filter((item) => item.category === deletingCategory).length}
          budgets={budgets.filter((budget) => budget.category_name === deletingCategory).length}
          onDelete={(moveTo) => void deleteUserCategory(deletingCategory, moveTo)}
          onCancel={() => setDeletingCategory(null)}
        />}
        {duplicatePrompt && <DuplicateDialog
          matches={duplicatePrompt.matches}
          newLabel={duplicatePrompt.newLabel}
          duplicateLabel={duplicatePrompt.duplicateLabel}
          onNew={() => { setDuplicatePrompt(null); duplicatePrompt.onNew() }}
          onDuplicate={() => { setDuplicatePrompt(null); duplicatePrompt.onDuplicate() }}
          onCancel={() => { setDuplicatePrompt(null); duplicatePrompt.onCancel?.() }}
        />}
      </main>
    </div>
  )
}

// react-pivottable renders its draggable chips as <li> outside any list, which
// screen readers cannot interpret. Present each chip as a group instead.
function PivotAccessibility({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = ref.current
    if (!root) return
    const fix = () => root.querySelectorAll('li:not([role])').forEach((item) => item.setAttribute('role', 'group'))
    fix()
    const observer = new MutationObserver(fix)
    observer.observe(root, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
  return <div className="pivot-scroll" ref={ref} tabIndex={0} role="region" aria-label="Pivot table">{children}</div>
}

function MetricCard({ label, value, detail, icon, tone }: { label: string; value: ReactNode; detail: string; icon: ReactNode; tone: string }) {
  return <section className="metric-card"><div className={`metric-icon ${tone}`}>{icon}</div><span className="metric-label">{label}</span><strong className="metric-value">{value}</strong><span className="metric-detail">{detail}</span></section>
}

function MonthlyHeatmap({ transactions, months }: { transactions: ExpenseTransaction[]; months: string[] }) {
  const amountsByDay = new Map<string, number>()
  transactions.forEach((transaction) => {
    amountsByDay.set(transaction.occurred_on, (amountsByDay.get(transaction.occurred_on) ?? 0) + transaction.amount)
  })
  const maxAmount = Math.max(0, ...[...amountsByDay]
    .filter(([date]) => months.includes(date.slice(0, 7)))
    .map(([, amount]) => amount))
  const weekDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

  return <div className="heatmap">
    {months.map((month) => {
      const [year, monthNumber] = month.split('-').map(Number)
      const firstWeekday = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay()
      const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
      const days = Array.from({ length: daysInMonth }, (_, index) => {
        const day = index + 1
        const key = `${month}-${String(day).padStart(2, '0')}`
        const amount = amountsByDay.get(key) ?? 0
        const level = amount === 0 || maxAmount === 0 ? 0 : Math.min(4, Math.ceil(amount / maxAmount * 4))
        return { key, day, amount, level }
      })
      const label = new Date(Date.UTC(year, monthNumber - 1, 1))
        .toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      return <section className="heatmap-month" key={month} aria-label={label}>
        <h3>{label}</h3>
        <div className="heatmap-grid heatmap-weekdays" aria-hidden="true">
          {weekDays.map((weekday) => <span key={weekday}>{weekday}</span>)}
        </div>
        <div className="heatmap-grid heatmap-days">
          {Array.from({ length: firstWeekday }, (_, index) => <span className="heatmap-empty" key={`empty-${index}`} aria-hidden="true" />)}
          {days.map(({ key, day, amount, level }) => <span
            className={`heatmap-day level-${level}`}
            key={key}
            title={`${key}: ${money(amount)} spent`}
            aria-label={`${key}: ${money(amount)} spent`}
          >{day}</span>)}
        </div>
      </section>
    })}
    <div className="heatmap-legend"><span>Less</span>{[0, 1, 2, 3, 4].map((level) => <i className={`heatmap-day level-${level}`} key={level} aria-hidden="true" />)}<span>More spending</span></div>
  </div>
}

function ChangePill({ current, previous, spending = false }: { current: number; previous: number; spending?: boolean }) {
  const delta = current - previous
  const isGood = spending ? delta < 0 : delta > 0
  const tone = delta === 0 ? 'neutral' : isGood ? 'good' : 'bad'
  const percent = previous > 0 ? `${delta > 0 ? '+' : ''}${Math.round(delta / previous * 100)}%` : current > 0 ? 'New' : '—'
  return <span className={`change-pill ${tone}`}>
    {delta > 0 ? <ArrowUpRight size={13} /> : delta < 0 ? <ArrowDownLeft size={13} /> : null}
    {delta === 0 ? 'No change' : `${money(Math.abs(delta))} · ${percent}`}
  </span>
}

// The donut has no labels of its own, so the colours are explained here.
function CategoryLegend({ items }: { items: Array<{ name: string; value: number }> }) {
  return <ul className="category-legend">{items.map((item, index) => <li key={item.name}>
    <i style={{ background: CATEGORY_COLORS[index % CATEGORY_COLORS.length] }} aria-hidden="true" /><span>{item.name}</span><strong>{money(item.value)}</strong>
  </li>)}</ul>
}

function PanelHeading({ title, subtitle, action }: { title: string; subtitle: string; action?: ReactNode }) {
  return <div className="panel-heading"><div><h2>{title}</h2><p>{subtitle}</p></div>{action}</div>
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return <div className="empty-state"><div className="empty-icon"><FileSpreadsheet size={17} /></div><strong>{title}</strong><p>{detail}</p></div>
}

function TransactionRows({ items, cards, onEdit, onDelete }: { cards: CreditCard[]; items: ExpenseTransaction[]; onEdit: (item: ExpenseTransaction) => void; onDelete: (item: ExpenseTransaction) => void }) {
  return <div className="transaction-list">{items.map((item) => <div className={item.card_id && item.kind !== 'transfer' ? 'transaction-row credit-row' : 'transaction-row'} key={item.id}>
    <div className={`transaction-kind-icon ${item.kind}`}><TransactionIcon kind={item.kind} /></div>
    <div className="transaction-main"><strong>{item.item}</strong><span>{item.category ?? item.kind} <i /> {item.card_id ? 'card' : item.payment_mode ?? 'payment not specified'}</span><CreditBadge entry={item} cards={cards} /></div>
    <span className="transaction-date">{formatDate(item.occurred_on)}</span>
    <strong className={`transaction-amount ${item.kind === 'income' || item.kind === 'withdrawal' || item.kind === 'savings' ? 'positive' : ''}`}>{item.kind === 'income' || item.kind === 'withdrawal' || item.kind === 'savings' ? '+' : item.kind === 'expense' || item.kind === 'investment' ? '−' : ''}{money(item.amount)}</strong>
    <div className="row-actions"><button title="Edit transaction" aria-label={`Edit ${item.item}`} onClick={() => onEdit(item)}><Settings2 size={14} /></button><button title="Delete transaction" aria-label={`Delete ${item.item}`} onClick={() => onDelete(item)}><Trash2 size={14} /></button></div>
  </div>)}</div>
}

function EditableTransactionTable({
  items, categories, cards, onSave, onDelete,
}: {
  cards: CreditCard[]
  items: ExpenseTransaction[]
  categories: string[]
  onSave: (item: ExpenseTransaction) => Promise<boolean>
  onDelete: (item: ExpenseTransaction) => void
}) {
  const [draft, setDraft] = useState<ExpenseTransaction | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const save = async () => {
    if (!draft || !draft.item.trim() || !Number.isFinite(draft.amount) || draft.amount <= 0) {
      setError('Enter an item and an amount greater than zero.')
      return
    }
    setSaving(true)
    setError('')
    try {
      // false means the owner went back to keep editing.
      if (await onSave({ ...draft, item: draft.item.trim(), category: draft.kind === 'transfer' ? null : draft.category || null })) setDraft(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to save this row.')
    } finally {
      setSaving(false)
    }
  }

  return <div className="editable-table-wrap">
    <p className="swipe-hint">Swipe an entry left to delete it, right to edit it.</p>
    {error && <p className="error-text table-error">{error}</p>}
    <table className="ledger-table">
      <thead><tr><th>Date</th><th>Transaction</th><th>Type</th><th>Category</th><th>Payment</th><th className="amount-column">Amount</th><th>Notes</th><th aria-label="Actions" /></tr></thead>
      <tbody>{items.map((item) => {
        const editing = draft?.id === item.id
        const row = editing ? draft : item
        if (!row) return null
        return <tr key={item.id} className={[editing && 'ledger-editing', isCreditPurchase(item) && 'credit-row'].filter(Boolean).join(' ') || undefined}>
          <td className="cell-date" data-label="date">{editing ? <input aria-label="Date" type="date" value={row.occurred_on} onChange={(event) => setDraft({ ...row, occurred_on: event.target.value })} /> : <time dateTime={item.occurred_on}>{formatDate(item.occurred_on)}</time>}</td>
          <td className="cell-item" data-label="item">{editing ? <input aria-label="Item" value={row.item} onChange={(event) => setDraft({ ...row, item: event.target.value })} /> : <><strong>{item.item}</strong><small>{item.currency} · {item.source === 'import' ? 'Imported' : 'Manual'}</small></>}</td>
          <td className="cell-kind" data-label="kind">{editing ? <select aria-label="Type" value={row.kind} onChange={(event) => {
            const kind = event.target.value as TransactionKind
            const payment_mode = kind === 'transfer' && row.payment_mode === 'card' ? null : row.card_id && kind !== 'transfer' ? 'card' : row.payment_mode
            setDraft({ ...row, kind, payment_mode, category: kind === 'transfer' ? null : row.category })
          }}>{(['expense', 'income', 'investment', 'savings', 'withdrawal', 'transfer'] as TransactionKind[]).map((kind) => <option key={kind}>{kind}</option>)}</select> : <span className={`ledger-kind ${item.kind}`}>{item.kind}</span>}</td>
          <td className="cell-category" data-label="category">{editing ? <select aria-label="Category" value={row.category ?? ''} disabled={row.kind === 'transfer'} onChange={(event) => setDraft({ ...row, category: event.target.value || null })}><option value="">Uncategorized</option>{categories.map((category) => <option key={category}>{category}</option>)}</select> : item.category ?? '—'}</td>
          <td className="cell-payment" data-label="payment">{editing ? <>
            <PaymentSelect label="Payment mode" mode={row.payment_mode} cardId={row.card_id} kind={row.kind} cards={cards} emptyLabel="Not set" onChange={(value) => setDraft({ ...row, ...value })} />
            {row.kind === 'transfer' && cards.length > 0 && <select aria-label="Bill paid to card" value={row.card_id ?? ''} onChange={(event) => setDraft({ ...row, card_id: event.target.value || null })}><option value="">Not a card bill</option>{cards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}</select>}
          </> : <>{item.card_id ? <CreditBadge entry={item} cards={cards} /> : item.payment_mode === 'card' ? 'debit card' : item.payment_mode ?? '—'}</>}</td>
          <td className="amount-column cell-amount" data-label="amount">{editing ? <input aria-label="Amount" type="number" min="0.01" step="0.01" value={row.amount} onChange={(event) => setDraft({ ...row, amount: Number(event.target.value) })} /> : <strong>{money(item.amount)}</strong>}</td>
          <td className="cell-notes" data-label="notes">{editing ? <input aria-label="Notes" value={row.notes ?? ''} onChange={(event) => setDraft({ ...row, notes: event.target.value || null })} /> : item.notes || '—'}</td>
          <td className="cell-actions" data-label="actions"><div className="ledger-actions">{editing ? <>
            <button className="row-save" title="Save row" aria-label="Save row" onClick={() => void save()} disabled={saving}>{saving ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />}</button>
            <button title="Cancel editing" aria-label="Cancel editing" onClick={() => { setDraft(null); setError('') }}><X size={14} /></button>
          </> : <>
            <button title="Edit row" aria-label={`Edit ${item.item}`} onClick={() => { setDraft({ ...item }); setError('') }}><Pencil size={14} /></button>
            <button title="Delete transaction" aria-label={`Delete ${item.item}`} onClick={() => onDelete(item)}><Trash2 size={14} /></button>
          </>}</div></td>
        </tr>
      })}</tbody>
    </table>
  </div>
}

function TransactionIcon({ kind }: { kind: TransactionKind }) {
  if (kind === 'income') return <ArrowDownLeft size={16} />
  if (kind === 'withdrawal') return <Wallet size={16} />
  if (kind === 'investment') return <BarChart3 size={16} />
  if (kind === 'savings') return <Wallet size={16} />
  if (kind === 'transfer') return <ArrowUpRight size={16} />
  return <ArrowUpRight size={16} />
}

function BudgetActual({ transactions, budgets }: { transactions: ExpenseTransaction[]; budgets: Budget[] }) {
  if (!budgets.length) return <EmptyState title="No budgets set" detail="Add category budgets in Settings to compare planned and actual spending." />
  return <div className="budget-actual">{budgets.map((budget) => {
    const actual = budget.category_name === 'All categories'
      ? calculateTotals(transactions).spent
      : transactions.filter((item) => item.kind === 'expense' && item.category === budget.category_name).reduce((sum, item) => sum + item.amount, 0)
    const percent = Math.min(100, actual / budget.amount * 100)
    return <div className="budget-item" key={`${budget.period_type}-${budget.category_name}`}><div><span>{budget.category_name}</span><strong>{money(actual)} <small>of {money(budget.amount)}</small></strong></div><div className="budget-bar"><span className={actual > budget.amount ? 'over' : ''} style={{ width: `${percent}%` }} /></div><small>{Math.round(actual / budget.amount * 100)}% used</small></div>
  })}</div>
}

function AskData({ question, setQuestion, answer, loading, onSubmit }: { question: string; setQuestion: (value: string) => void; answer: string; loading: boolean; onSubmit: (event: FormEvent) => void }) {
  return <section className="ask-panel"><div className="ask-icon"><CircleHelp size={18} /></div><div className="ask-content"><div><h2>Ask your data</h2><p>Answers come from your transaction records, not an AI estimate.</p></div><form onSubmit={onSubmit}><input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="e.g. How much did I spend on food last month?" /><button className="button button-dark" type="submit" disabled={loading || !question.trim()}>{loading ? <LoaderCircle size={15} className="spin" /> : <ArrowUpRight size={15} />} Ask</button></form>{answer && <div className="ask-answer"><Check size={15} />{answer}</div>}<div className="ask-disclaimer"><ShieldCheck size={13} /> Computed from database queries. No transaction history is sent to AI.</div></div></section>
}

export default App
