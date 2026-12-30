import { useEffect, useRef } from 'react'

export interface DuplicateEntry {
  occurred_on: string
  item: string
  amount: number
  kind: string
  category: string | null
  payment_mode: string | null
  notes?: string | null
}

export interface DuplicateMatch {
  incoming: DuplicateEntry
  existing: DuplicateEntry
  /** Where the matching entry is now. */
  where: string
}

const SHOWN = 20
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })

function Row({ label, entry }: { label: string; entry: DuplicateEntry }) {
  return <tr>
    <th scope="row">{label}</th>
    <td>{entry.occurred_on}</td>
    <td>{entry.item}</td>
    <td>{rupees.format(entry.amount)}</td>
    <td>{entry.kind}</td>
    <td>{entry.category ?? '—'}</td>
    <td>{entry.payment_mode ?? '—'}</td>
    <td>{entry.notes || '—'}</td>
  </tr>
}

/** Asks whether a matching entry is genuinely new. Entries with a different date never match. */
export function DuplicateDialog({ matches, newLabel, duplicateLabel, onNew, onDuplicate, onCancel }: {
  matches: DuplicateMatch[]
  newLabel: string
  duplicateLabel: string
  onNew: () => void
  onDuplicate: () => void
  onCancel: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])

  return <dialog ref={ref} className="duplicate-dialog" aria-labelledby="duplicate-title" onCancel={(event) => { event.preventDefault(); onCancel() }}>
    <h2 id="duplicate-title">Is this a new entry or a duplicate?</h2>
    <p>{matches.length === 1 ? 'An entry' : `${matches.length} entries`} with the same date, item and amount already {matches.length === 1 ? 'exists' : 'exist'}.</p>
    <div className="duplicate-scroll" tabIndex={0} role="group" aria-label="Matching entries">
      <table>
        <thead><tr><td /><th>Date</th><th>Item</th><th>Amount</th><th>Type</th><th>Category</th><th>Payment</th><th>Notes</th></tr></thead>
        {matches.slice(0, SHOWN).map((match, index) => <tbody key={index}>
          <Row label={match.where} entry={match.existing} />
          <Row label="You are saving" entry={match.incoming} />
        </tbody>)}
      </table>
    </div>
    {matches.length > SHOWN && <p>And {matches.length - SHOWN} more.</p>}
    <div className="duplicate-actions">
      <button type="button" className="button button-outline" onClick={onCancel}>Go back</button>
      <button type="button" className="button button-outline" onClick={onDuplicate}>{duplicateLabel}</button>
      <button type="button" className="button button-dark" onClick={onNew}>{newLabel}</button>
    </div>
  </dialog>
}
