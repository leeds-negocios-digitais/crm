import { describe, expect, it } from 'vitest'
import { DEFAULT_SCHEDULE, freeSlots, gridSlots, isValidStart, offsetIso, pickSlots, zonedToUtc } from './slots'

// Production runs in UTC; a São Paulo dev machine would hide offset bugs.
process.env.TZ = 'UTC'

// Thursday 2026-12-17, 08:00 in São Paulo (UTC-3).
const now = new Date('2026-12-17T11:00:00Z')
const s = DEFAULT_SCHEDULE

describe('slots', () => {
  it('converts wall time in the business timezone to UTC', () => {
    expect(zonedToUtc('2026-12-17', '09:00', 'America/Sao_Paulo').toISOString()).toBe('2026-12-17T12:00:00.000Z')
    expect(offsetIso(new Date('2026-12-17T12:00:00Z'), 'America/Sao_Paulo')).toBe('2026-12-17T09:00:00-03:00')
  })

  it('builds the grid inside business hours, skipping lunch and short notice', () => {
    const times = gridSlots(s, '2026-12-17', '2026-12-17', now).map((d) => offsetIso(d, s.timezone).slice(11, 16))
    expect(times[0]).toBe('10:00') // 2h notice
    expect(times).toContain('11:30')
    expect(times).not.toContain('12:00')
    expect(times).toContain('14:00')
    expect(times.at(-1)).toBe('17:30')
  })

  it('skips weekends and days past the booking window', () => {
    expect(gridSlots(s, '2026-12-19', '2026-12-20', now)).toEqual([])
    expect(gridSlots(s, '2027-01-04', '2027-01-05', now)).toEqual([])
  })

  it('accepts only starts that are on the grid', () => {
    expect(isValidStart(s, new Date('2026-12-17T13:00:00Z'), now)).toBe(true)
    expect(isValidStart(s, new Date('2026-12-17T13:10:00Z'), now)).toBe(false)
    expect(isValidStart(s, new Date('2026-12-17T15:00:00Z'), now)).toBe(false) // lunch
  })

  it('drops slots that collide with busy time, keeping the buffer', () => {
    const slots = gridSlots(s, '2026-12-18', '2026-12-18', now).slice(0, 3) // 09:00 09:30 10:00
    const busy = [{ start: '2026-12-18T12:25:00Z', end: '2026-12-18T12:45:00Z' }] // 09:25–09:45
    const free = freeSlots(slots, busy, s).map((d) => offsetIso(d, s.timezone).slice(11, 16))
    expect(free).toEqual(['10:00'])
  })

  it('offers at most 6, spread over days', () => {
    const picked = pickSlots(gridSlots(s, '2026-12-18', '2026-12-23', now), s.timezone)
    expect(picked).toHaveLength(6)
    expect(new Set(picked.map((d) => d.getUTCDate())).size).toBe(3)
  })
})
