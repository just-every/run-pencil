import { z } from 'zod'
import { civilOpening, civilParts } from '../../shared/civilTime'
import { ValidationError } from '../../shared/errors'
import { calendarDate } from '../../shared/questionTypes'
import { resourceId } from '../../shared/validation'

const scheduleFields = {
  name: z.string().trim().min(1).max(80).refine(value => !/[\u0000-\u001f\u007f]/.test(value)),
  cadence: z.enum(['weekly', 'monthly', 'quarterly', 'cron']),
  firstLocal: z.string().regex(/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/).refine(value => calendarDate(value.slice(0, 10))),
  cron: z.string().trim().min(1).max(120).optional(),
}
export const surveyScheduleInput = z.discriminatedUnion('channel', [
  z.object({ ...scheduleFields, channel: z.literal('public') }).strict(),
  z.object({ ...scheduleFields, channel: z.literal('email'), segmentId: resourceId }).strict(),
]).refine(value => (value.cadence === 'cron') === !!value.cron, 'Enter a five-field cron expression for a cron schedule.')
export type SurveyScheduleInput = z.infer<typeof surveyScheduleInput>
type Calendar = { cadence: SurveyScheduleInput['cadence']; firstLocal: string; zone: string; cron?: string | null }

const dayMs = 86_400_000
const midnight = (day: string) => Date.parse(day + 'T00:00:00Z')
const dayString = (at: number) => new Date(at).toISOString().slice(0, 10)
const padded = (number: number) => String(number).padStart(2, '0')

function cronField(raw: string, low: number, high: number) {
  const values = new Set<number>()
  for (const part of raw.split(',')) {
    const matched = /^(\*|\d{1,2})(?:-(\d{1,2}))?(?:\/(\d{1,2}))?$/.exec(part)
    if (!matched) throw new ValidationError('Use numeric cron fields with lists, ranges, or steps.')
    const [, start, end, every] = matched
    const first = start === '*' ? low : Number(start)
    const last = end ? Number(end) : start === '*' || every ? high : first
    const step = every ? Number(every) : 1
    if (first < low || last > high || last < first || step < 1) throw new ValidationError('A cron field is outside its allowed range.')
    for (let value = first; value <= last; value += step) values.add(high === 7 && value === 7 ? 0 : value)
  }
  return [...values].sort((a, b) => a - b)
}

function cronCalendar(expression: string) {
  const fields = expression.split(/\s+/)
  if (fields.length !== 5) throw new ValidationError('Use five cron fields: minute, hour, day of month, month, and day of week.')
  const [minutes, hours, dates, months, weekdays] = [
    cronField(fields[0], 0, 59), cronField(fields[1], 0, 23), cronField(fields[2], 1, 31),
    cronField(fields[3], 1, 12), cronField(fields[4], 0, 7),
  ]
  return {
    times: hours.flatMap(hour => minutes.map(minute => `${padded(hour)}:${padded(minute)}`)),
    matches(day: Date) {
      const date = dates.includes(day.getUTCDate()), weekday = weekdays.includes(day.getUTCDay())
      const matchesDay = fields[2].startsWith('*') || fields[4].startsWith('*') ? date && weekday : date || weekday
      return months.includes(day.getUTCMonth() + 1) && matchesDay
    },
  }
}

/** Anchor calendar repeats to their original day, clamping short months without drifting. */
export function nextSurveyOccurrence(schedule: Calendar, after: string) {
  const [firstDay, time] = schedule.firstLocal.split('T')
  const first = midnight(firstDay)
  const local = civilParts(new Date(after), schedule.zone)
  const current = midnight(local.day)
  const start = Math.max(first, current)
  const opening = (day: string, wallTime: string) => {
    const at = civilOpening(day, wallTime, schedule.zone)
    return at > after && civilParts(new Date(at), schedule.zone).day === day ? at : undefined
  }
  if (schedule.cadence === 'cron') {
    const cron = cronCalendar(schedule.cron!)
    // Eight years covers every possible five-field calendar, including leap day across a non-leap century.
    for (let offset = 0; offset <= 8 * 366; offset++) {
      const day = dayString(start + offset * dayMs)
      if (!cron.matches(new Date(midnight(day)))) continue
      for (const slot of cron.times) {
        if ((day === firstDay && slot < time) || (day === local.day && slot < local.time)) continue
        const at = opening(day, slot)
        if (at) return at
      }
    }
    throw new ValidationError('This cron expression has no occurrence in the next eight years.')
  }
  if (schedule.cadence === 'weekly') {
    const stride = 7 * dayMs
    const next = first + Math.floor((start - first) / stride) * stride
    for (let offset = 0; offset < 3; offset++) {
      const day = dayString(next + offset * stride)
      const at = opening(day, time)
      if (at) return at
    }
  } else {
    const anchor = new Date(first), latest = new Date(start)
    const stride = schedule.cadence === 'quarterly' ? 3 : 1
    const elapsed = (latest.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + latest.getUTCMonth() - anchor.getUTCMonth()
    const next = anchor.getUTCMonth() + Math.floor(elapsed / stride) * stride
    for (let offset = 0; offset < 3; offset++) {
      const month = next + offset * stride
      const end = new Date(Date.UTC(anchor.getUTCFullYear(), month + 1, 0)).getUTCDate()
      const day = dayString(Date.UTC(anchor.getUTCFullYear(), month, Math.min(end, anchor.getUTCDate())))
      const at = opening(day, time)
      if (at) return at
    }
  }
  throw new ValidationError('This schedule has no upcoming occurrence.')
}
