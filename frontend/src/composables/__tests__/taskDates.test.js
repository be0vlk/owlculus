import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { dueLabel } from '../taskDates'

const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' })
const monthDay = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

beforeEach(() => {
  vi.stubEnv('TZ', 'Asia/Tokyo')
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-15T12:00:00+09:00'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

it('labels a naive due date 2-6 days out by its calendar weekday east of UTC', () => {
  expect(dueLabel('2026-12-20T00:00:00', {})).toBe(weekday.format(new Date('2026-12-20T00:00:00Z')))
})

it('labels a naive due date 7+ days out by its calendar month and day east of UTC', () => {
  expect(dueLabel('2026-12-25T00:00:00', {})).toBe(
    monthDay.format(new Date('2026-12-25T00:00:00Z')),
  )
})
