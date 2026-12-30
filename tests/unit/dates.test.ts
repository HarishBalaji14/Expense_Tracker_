import { describe, expect, it } from 'vitest'
import { daysLeftInPeriod, formatDate } from '../../src/lib/dates'

describe('days left in the period', () => {
  it('counts to the end of the calendar month, today included', () => {
    expect(daysLeftInPeriod('month', 1, '2026-12-01')).toBe(31)
    expect(daysLeftInPeriod('month', 1, '2026-12-30')).toBe(2)
    expect(daysLeftInPeriod('month', 1, '2026-12-31')).toBe(1)
    expect(daysLeftInPeriod('month', 1, '2028-02-01')).toBe(29)
  })
  it('counts to the day before the next salary day', () => {
    expect(daysLeftInPeriod('cycle', 25, '2026-12-25')).toBe(31)
    expect(daysLeftInPeriod('cycle', 25, '2026-12-30')).toBe(26)
    expect(daysLeftInPeriod('cycle', 25, '2026-12-24')).toBe(1)
  })
  it('writes a date the way people read it', () => {
    expect(formatDate('2026-12-30')).toBe('30 Dec 2026')
  })
})
