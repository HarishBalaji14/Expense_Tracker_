import { useState } from 'react'
import type { FormEvent } from 'react'
import { CreditCard as CardIcon, Pencil, Plus, Trash2 } from 'lucide-react'
import { billingDate, cardSummary } from './lib/cards'
import type { CreditCard, ExpenseTransaction, PaymentMode } from './lib/types'

const money = (amount: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount)
const shortDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000)

export function CreditBadge({ entry, cards }: { entry: Pick<ExpenseTransaction, 'card_id' | 'kind'>; cards: CreditCard[] }) {
  const card = cards.find((item) => item.id === entry.card_id)
  if (!card) return null
  const label = entry.kind === 'transfer' ? 'Bill paid' : entry.kind === 'income' ? 'Refund' : 'Credit'
  return <span className="credit-badge"><CardIcon size={10} aria-hidden="true" />{label} · {card.name}</span>
}

/** Payment mode, with each credit card as its own choice. "card" alone means a debit card. */
export function PaymentSelect({ mode, cardId, kind, cards, emptyLabel, onChange, label }: {
  mode: PaymentMode | null
  cardId: string | null | undefined
  kind: string
  cards: CreditCard[]
  emptyLabel: string
  label?: string
  onChange: (value: { payment_mode: PaymentMode | null; card_id?: string | null }) => void
}) {
  // A bill payment names its card separately: this is how the bill was paid.
  const payingBill = kind === 'transfer'
  const value = !payingBill && cardId ? `card:${cardId}` : mode ?? ''
  return <select aria-label={label} value={value} onChange={(event) => {
    const next = event.target.value
    if (next.startsWith('card:')) onChange({ payment_mode: 'card', card_id: next.slice(5) })
    else onChange({ payment_mode: (next || null) as PaymentMode | null, ...(payingBill ? {} : { card_id: null }) })
  }}>
    <option value="">{emptyLabel}</option>
    {(['cash', 'upi', 'card', 'bank', 'other'] as PaymentMode[]).map((item) => <option key={item} value={item}>{item === 'card' ? 'debit card' : item}</option>)}
    {!payingBill && cards.map((card) => <option key={card.id} value={`card:${card.id}`}>{card.name} (credit)</option>)}
  </select>
}

export function DuesPanel({ cards, transactions, today, free, hasIncome, onPay }: {
  cards: CreditCard[]
  transactions: ExpenseTransaction[]
  today: string
  /** Income less all spending, investments and savings in the selected period. */
  free: number
  hasIncome: boolean
  onPay: (card: CreditCard, amount: number) => void
}) {
  const summaries = cards.map((card) => ({ card, summary: cardSummary(card, transactions, today) }))
  const owed = summaries.reduce((total, { summary }) => total + Math.max(0, summary.owed), 0)

  return <section className="panel dues-panel" aria-labelledby="dues-title">
    <h2 id="dues-title">Cash and card dues</h2>
    <div className="dues-figures">
      <div><span>Cash you hold</span><strong>{hasIncome ? money(free + owed) : '—'}</strong><small>Includes money you owe the card</small></div>
      <div className="dues-owed"><span>Owed on credit cards</span><strong>{money(owed)}</strong><small>All unpaid card spending</small></div>
      <div><span>Free to spend</span><strong>{hasIncome ? money(free) : '—'}</strong><small>{hasIncome ? 'Yours after every due is paid' : 'Add income to calculate'}</small></div>
    </div>
    {summaries.map(({ card, summary }) => {
      const used = Math.max(0, summary.owed) / card.credit_limit * 100
      const days = summary.dueDate ? daysBetween(today, summary.dueDate) : 0
      return <div className="dues-card" key={card.id}>
        <div className="dues-card-title"><strong><CardIcon size={13} aria-hidden="true" /> {card.name}</strong><span>{money(Math.max(0, summary.owed))} of {money(card.credit_limit)} used · {money(summary.available)} available</span></div>
        <div className="budget-bar" role="progressbar" aria-label={`${card.name} limit used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(used))}><span className={used >= 80 ? 'over' : ''} style={{ width: `${Math.min(100, used)}%` }} /></div>
        {summary.overdue > 0 && <p className="dues-overdue">{money(summary.overdue)} is overdue. Pay it now, or record the payment if you already have.</p>}
        {summary.billed > 0 && summary.dueDate && summary.billed > summary.overdue && <p className={days <= 5 ? 'dues-soon' : undefined}><strong>{money(summary.billed)} due {shortDate(summary.dueDate)}</strong> ({days === 0 ? 'today' : `in ${days} days`})</p>}
        <p>{money(summary.unbilled)} not yet billed · next statement {shortDate(summary.nextStatementDate)}{summary.owed < 0 && ` · ${money(-summary.owed)} in credit`}</p>
        {summary.billed > 0 && <button type="button" className="button button-outline compact" onClick={() => onPay(card, summary.billed)}>Record bill payment</button>}
      </div>
    })}
  </section>
}

type CardDraft = { id?: string; name: string; credit_limit: string; billing_day: string; due_day: string; opening_balance: string; opening_date: string }

export function CardSettings({ cards, transactions, today, onSave, onDelete, onAssign }: {
  cards: CreditCard[]
  transactions: ExpenseTransaction[]
  today: string
  onSave: (card: Omit<CreditCard, 'id'> & { id?: string }) => Promise<boolean>
  onDelete: (card: CreditCard) => void
  onAssign: (cardId: string, ids: string[]) => void
}) {
  const [draft, setDraft] = useState<CardDraft | null>(null)
  const [assignTo, setAssignTo] = useState('')
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set())
  // Card entries and card bills that are not linked to a credit card.
  const unlinked = transactions.filter((item) => !item.card_id && (
    (item.kind !== 'transfer' && item.payment_mode === 'card') || (item.kind === 'transfer' && /card|credit/i.test(item.item))))
  const chosen = unlinked.filter((item) => !excluded.has(item.id))
  const target = cards.some((card) => card.id === assignTo) ? assignTo : cards[0]?.id ?? ''

  const edit = (card?: CreditCard) => setDraft(card
    ? { id: card.id, name: card.name, credit_limit: String(card.credit_limit), billing_day: String(card.billing_day), due_day: String(card.due_day), opening_balance: String(card.opening_balance), opening_date: card.opening_date }
    : { name: '', credit_limit: '', billing_day: '1', due_day: '1', opening_balance: '0', opening_date: today })

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!draft) return
    const saved = await onSave({
      id: draft.id, name: draft.name.trim(), credit_limit: Number(draft.credit_limit), billing_day: Number(draft.billing_day),
      due_day: Number(draft.due_day), opening_balance: Number(draft.opening_balance || 0), opening_date: draft.opening_date,
    })
    if (saved) setDraft(null)
  }

  const field = (key: keyof CardDraft) => ({
    value: draft?.[key] ?? '',
    onChange: (event: { target: { value: string } }) => setDraft((current) => current && { ...current, [key]: event.target.value }),
  })

  return <section className="panel settings-panel card-settings" aria-labelledby="cards-title">
    <div className="panel-heading"><div><h2 id="cards-title">Credit cards</h2><p>Spending from one billing day to the day before the next is billed together.</p></div></div>
    {cards.map((card) => <div className="card-row" key={card.id}>
      <div><strong>{card.name}</strong><span>Limit {money(card.credit_limit)} · billed on day {card.billing_day} · due on day {card.due_day} · tracked from {shortDate(card.opening_date)}</span></div>
      <button type="button" aria-label={`Edit ${card.name}`} title={`Edit ${card.name}`} onClick={() => edit(card)}><Pencil size={13} /></button>
      <button type="button" aria-label={`Remove ${card.name}`} title={`Remove ${card.name}`} onClick={() => onDelete(card)}><Trash2 size={13} /></button>
    </div>)}
    {!draft && <button type="button" className="button button-dark" onClick={() => edit()}><Plus size={15} /> Add credit card</button>}
    {draft && <form className="settings-form" onSubmit={(event) => void submit(event)}>
      <label>Card name<input required maxLength={60} {...field('name')} placeholder="e.g. SBI SimplyClick" /></label>
      <label>Credit limit (₹)<input type="number" required min="1" step="0.01" {...field('credit_limit')} /></label>
      <label>Billing day (1–28)<input type="number" required min="1" max="28" {...field('billing_day')} /></label>
      <label>Due day (1–28)<input type="number" required min="1" max="28" {...field('due_day')} /></label>
      <label>Track from<input type="date" required {...field('opening_date')} /></label>
      <label>Owed before that date (₹)<input type="number" required min="0" step="0.01" {...field('opening_balance')} /></label>
      <p className="hint-text form-wide">To start cleanly, track from your last billing day ({shortDate(billingDate(Number(draft.billing_day) || 1, today))}) and enter the unpaid amount of that statement.</p>
      <div className="form-wide card-form-actions">
        <button type="submit" className="button button-dark">{draft.id ? 'Update card' : 'Save card'}</button>
        <button type="button" className="button button-outline" onClick={() => setDraft(null)}>Cancel</button>
      </div>
    </form>}
    {cards.length > 0 && unlinked.length > 0 && <details className="unlinked">
      <summary>{unlinked.length} earlier card entries are not linked to a credit card</summary>
      <p className="hint-text">Untick anything paid by debit card. Only entries from a card’s tracking date count towards its dues.</p>
      <ul>{unlinked.map((item) => <li key={item.id}><label><input type="checkbox" checked={!excluded.has(item.id)} onChange={() => setExcluded((current) => {
        const next = new Set(current)
        if (!next.delete(item.id)) next.add(item.id)
        return next
      })} />{shortDate(item.occurred_on)} · {item.item} · {money(item.amount)}{item.kind === 'transfer' && ' · bill payment'}</label></li>)}</ul>
      <div className="card-form-actions">
        {cards.length > 1 && <select aria-label="Card to link to" value={target} onChange={(event) => setAssignTo(event.target.value)}>{cards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}</select>}
        <button type="button" className="button button-dark" disabled={!chosen.length} onClick={() => onAssign(target, chosen.map((item) => item.id))}>Link {chosen.length} to {cards.find((card) => card.id === target)?.name}</button>
      </div>
    </details>}
  </section>
}
