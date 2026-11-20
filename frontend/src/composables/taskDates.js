import { TASK_STATUS } from '@/constants/tasks'

const DAY = 86400000

// Due dates are stored as UTC midnight of the picked calendar day, so compare calendar days.
function todayUtc() {
  const now = new Date()
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
}

export function daysUntil(iso) {
  return iso ? Math.round((Date.parse(iso.slice(0, 10)) - todayUtc()) / DAY) : null
}

export function dueDateFromToday(days) {
  return new Date(todayUtc() + days * DAY).toISOString()
}

export function toDateInput(iso) {
  return iso ? iso.slice(0, 10) : ''
}

export function fromDateInput(value) {
  return value ? new Date(value).toISOString() : null
}

const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' })
const monthDay = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

export function dueLabel(iso, task) {
  const days = daysUntil(iso)
  if (days === null) return ''
  const done = task?.status === TASK_STATUS.COMPLETED
  if (days < 0 && !done) return `${-days}d overdue`
  if (days === 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  if (days > 1 && days < 7) return weekday.format(new Date(iso))
  return monthDay.format(new Date(iso))
}
