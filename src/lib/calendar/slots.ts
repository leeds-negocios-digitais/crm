// Pure slot math. Wall-clock times are in the business timezone; the
// server runs in UTC, so every conversion goes through Intl.

export interface Schedule {
  timezone: string
  durationMin: number
  bufferMin: number
  minNoticeMin: number
  maxDays: number
  /** 0 = Sunday. */
  weekdays: number[]
  /** Daily opening ranges, `['09:00','12:00']`. */
  hours: [string, string][]
}

export interface Busy {
  start: string
  end: string
}

export const DEFAULT_SCHEDULE: Schedule = {
  timezone: 'America/Sao_Paulo',
  durationMin: 20,
  bufferMin: 10,
  minNoticeMin: 120,
  maxDays: 14,
  weekdays: [1, 2, 3, 4, 5],
  hours: [
    ['09:00', '12:00'],
    ['14:00', '18:00'],
  ],
}

const MAX_OFFERED = 6
const PER_DAY = 2
const MIN = 60_000
const DAY = 24 * 60 * MIN

function offsetMs(at: Date, timeZone: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  )
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
  return wall - Math.floor(at.getTime() / 1000) * 1000
}

export function zonedToUtc(day: string, time: string, timeZone: string): Date {
  const wall = Date.parse(`${day}T${time}:00Z`)
  return new Date(wall - offsetMs(new Date(wall - offsetMs(new Date(wall), timeZone)), timeZone))
}

/** `2026-12-17T09:00:00-03:00` */
export function offsetIso(at: Date, timeZone: string): string {
  const off = offsetMs(at, timeZone)
  const min = Math.abs(off / MIN)
  const hh = String(Math.floor(min / 60)).padStart(2, '0')
  const mm = String(min % 60).padStart(2, '0')
  return `${new Date(at.getTime() + off).toISOString().slice(0, 19)}${off < 0 ? '-' : '+'}${hh}:${mm}`
}

/** `quinta-feira, 17/12 às 09:00` */
export function formatSlot(at: Date, timeZone: string): string {
  const day = new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
  }).format(at)
  return `${day} às ${offsetIso(at, timeZone).slice(11, 16)}`
}

/** Id prefix of the list rows the bot sends; a tap on one goes back to the AI. */
export const SLOT_REPLY_PREFIX = 'slot:'

/** Short label for a list row (Meta allows 24 characters). */
export function slotTitle(inicio: string): string {
  // `inicio` carries the schedule's offset, so its date and time are already local.
  const day = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'short' })
    .format(new Date(`${inicio.slice(0, 10)}T12:00:00Z`))
    .replace('.', '')
  return `${day[0].toUpperCase()}${day.slice(1)} ${inicio.slice(8, 10)}/${inicio.slice(5, 7)} às ${inicio.slice(11, 16)}`
}

/** Every bookable start between two local days, within notice and window. */
export function gridSlots(s: Schedule, fromDay: string, toDay: string, now: Date): Date[] {
  const earliest = now.getTime() + s.minNoticeMin * MIN
  const latest = now.getTime() + s.maxDays * DAY
  const today = offsetIso(now, s.timezone).slice(0, 10)
  const first = Math.max(Date.parse(fromDay), Date.parse(today))
  const last = Math.min(Date.parse(toDay), Date.parse(today) + s.maxDays * DAY)
  const slots: Date[] = []
  for (let t = first; t <= last; t += DAY) {
    if (!s.weekdays.includes(new Date(t).getUTCDay())) continue
    const day = new Date(t).toISOString().slice(0, 10)
    for (const [open, close] of s.hours) {
      const end = zonedToUtc(day, close, s.timezone).getTime()
      for (
        let at = zonedToUtc(day, open, s.timezone).getTime();
        at + s.durationMin * MIN <= end;
        at += (s.durationMin + s.bufferMin) * MIN
      ) {
        if (at >= earliest && at <= latest) slots.push(new Date(at))
      }
    }
  }
  return slots
}

export function isValidStart(s: Schedule, start: Date, now: Date): boolean {
  if (Number.isNaN(start.getTime())) return false
  const day = offsetIso(start, s.timezone).slice(0, 10)
  return gridSlots(s, day, day, now).some((slot) => slot.getTime() === start.getTime())
}

export function freeSlots(slots: Date[], busy: Busy[], s: Schedule): Date[] {
  const buffer = s.bufferMin * MIN
  return slots.filter((slot) => {
    const start = slot.getTime()
    const end = start + s.durationMin * MIN
    return !busy.some(
      (b) => start < Date.parse(b.end) + buffer && end + buffer > Date.parse(b.start),
    )
  })
}

/** At most 6, a couple per day so the customer gets a choice of days. */
export function pickSlots(slots: Date[], timeZone: string): Date[] {
  const perDay = new Map<string, number>()
  const spread = slots.filter((slot) => {
    const day = offsetIso(slot, timeZone).slice(0, 10)
    perDay.set(day, (perDay.get(day) ?? 0) + 1)
    return perDay.get(day)! <= PER_DAY
  })
  return (perDay.size > 1 ? spread : slots).slice(0, MAX_OFFERED)
}
