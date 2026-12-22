import { describe, expect, it, vi } from 'vitest'
import { campaignParams, isBot, matchTrackingClick, stripCode, whatsappUrl } from './tracking'

function fakeDb() {
  const calls: unknown[][] = []
  const chain: Record<string, unknown> = {}
  for (const m of ['from', 'update', 'eq']) chain[m] = (...a: unknown[]) => (calls.push([m, ...a]), chain)
  chain.is = vi.fn(async (...a: unknown[]) => (calls.push(['is', ...a]), { error: null }))
  return { db: chain as never, calls }
}

describe('tracking', () => {
  it('keeps only campaign parameters', () => {
    expect(campaignParams(new URLSearchParams('utm_source=google&gclid=abc&email=a@x.com&utm_term='))).toEqual({
      utm_source: 'google',
      gclid: 'abc',
    })
  })

  it('round-trips the code through the WhatsApp message', async () => {
    const text = new URL(whatsappUrl('5551999990000', 'Oi, quero saber mais', '0A1B2C3D4E')).searchParams.get('text')!
    expect(stripCode(text)).toBe('Oi, quero saber mais')
    const { db, calls } = fakeDb()
    await matchTrackingClick(db, { accountId: 'acc', contactId: 'k', text })
    expect(calls).toContainEqual(['eq', 'code', '0A1B2C3D4E'])
    expect(calls).toContainEqual(['eq', 'account_id', 'acc'])
    expect(calls).toContainEqual(['is', 'contact_id', null])
  })

  it('ignores messages without a code', async () => {
    const { db, calls } = fakeDb()
    await matchTrackingClick(db, { accountId: 'acc', contactId: 'k', text: 'Oi (ref: nada)' })
    expect(calls).toEqual([])
  })

  it('does not count crawlers', () => {
    expect(isBot('facebookexternalhit/1.1')).toBe(true)
    expect(isBot('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)')).toBe(false)
  })
})
