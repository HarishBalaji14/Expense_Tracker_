import { useEffect, useState } from 'react'

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** True once the page has scrolled past `offset`, for the collapsing title. */
export function useScrolled(offset: number): boolean {
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > offset)
    update()
    window.addEventListener('scroll', update, { passive: true })
    return () => window.removeEventListener('scroll', update)
  }, [offset])
  return scrolled
}

const ROWS = '.ledger-table tbody tr:not(.ledger-editing), .transaction-row'
const THRESHOLD = 96

/**
 * iOS-style row swipes: left to delete, right to edit. It presses the row's own
 * buttons, so deleting still asks first.
 */
export function useSwipeRows() {
  useEffect(() => {
    let row: HTMLElement | null = null
    let x = 0, y = 0, dx = 0, swiping = false

    const reset = () => {
      if (!row) return
      row.classList.remove('swiping', 'swipe-delete', 'swipe-edit', 'swipe-ready')
      row.style.transform = ''
      row = null
    }
    const down = (event: PointerEvent) => {
      const target = event.target as Element
      if (event.pointerType === 'mouse' || target.closest('button, input, select, a')) return
      row = target.closest<HTMLElement>(ROWS)
      x = event.clientX; y = event.clientY; dx = 0; swiping = false
    }
    const move = (event: PointerEvent) => {
      if (!row) return
      dx = event.clientX - x
      const dy = event.clientY - y
      if (!swiping) {
        if (Math.abs(dy) > 10) { row = null; return }
        if (Math.abs(dx) < 12) return
        swiping = true
      }
      row.classList.add('swiping')
      row.classList.toggle('swipe-delete', dx < 0)
      row.classList.toggle('swipe-edit', dx > 0)
      row.classList.toggle('swipe-ready', Math.abs(dx) > THRESHOLD)
      row.style.transform = `translateX(${Math.max(-140, Math.min(140, dx))}px)`
    }
    const up = () => {
      const target = row
      const action = swiping && Math.abs(dx) > THRESHOLD ? (dx < 0 ? 'Delete' : 'Edit') : null
      reset()
      if (target && action) target.querySelector<HTMLButtonElement>(`button[aria-label^="${action} "]`)?.click()
    }
    document.addEventListener('pointerdown', down)
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', reset)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', reset)
    }
  }, [])
}
