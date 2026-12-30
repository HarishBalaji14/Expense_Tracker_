const DAY = 86_400_000

/** Days from today to the end of the calendar month or salary cycle, counting today. */
export function daysLeftInPeriod(mode: 'month' | 'cycle', cycleStart: number, today: string): number {
  const [year, month, day] = today.split('-').map(Number)
  // The period ends the day before the next one starts.
  const nextStart = mode === 'month' ? Date.UTC(year, month, 1) : Date.UTC(year, day >= cycleStart ? month : month - 1, cycleStart)
  return Math.max(1, Math.round((nextStart - Date.UTC(year, month - 1, day)) / DAY))
}

/** "2026-12-30" as "30 Dec 2026". */
export function formatDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}
