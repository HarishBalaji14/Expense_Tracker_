import { useEffect, useRef, useState } from 'react'

/** Confirms deleting a category and asks where its entries should go. */
export function DeleteCategoryDialog({ name, others, entries, budgets, onDelete, onCancel }: {
  name: string
  others: string[]
  entries: number
  budgets: number
  onDelete: (moveTo: string | null) => void
  onCancel: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [moveTo, setMoveTo] = useState('')
  useEffect(() => { ref.current?.showModal() }, [])

  return <dialog ref={ref} className="duplicate-dialog" aria-labelledby="delete-category-title" onCancel={(event) => { event.preventDefault(); onCancel() }}>
    <h2 id="delete-category-title">Delete “{name}”?</h2>
    <p>{entries === 0 ? 'No transactions use it.' : `${entries} transaction(s) use it. They are kept; choose their new category.`}</p>
    <label className="dialog-field">Move its transactions and rules to
      <select value={moveTo} onChange={(event) => setMoveTo(event.target.value)}>
        <option value="">Uncategorized (its rules are removed)</option>
        {others.map((category) => <option key={category}>{category}</option>)}
      </select>
    </label>
    {budgets > 0 && <p>Its budget will be removed.</p>}
    <div className="duplicate-actions">
      <button type="button" className="button button-outline" onClick={onCancel}>Keep category</button>
      <button type="button" className="button button-dark" onClick={() => onDelete(moveTo || null)}>Delete category</button>
    </div>
  </dialog>
}
