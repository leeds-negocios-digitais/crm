import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ link: null as unknown, insert: vi.fn() }))
vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.link, error: null }) }) }),
      insert: h.insert,
    }),
  }),
}))

import { GET } from './route'

const open = (userAgent = 'Mozilla/5.0 (iPhone)') =>
  GET(new Request('https://crm.test/l/abc?utm_campaign=natal&gclid=g1', { headers: { 'user-agent': userAgent } }), {
    params: Promise.resolve({ slug: 'abc' }),
  })

describe('GET /l/[slug]', () => {
  beforeEach(() => {
    h.link = { id: 'l1', account_id: 'acc', phone: '5551999990000', message: 'Oi' }
    h.insert.mockReset().mockResolvedValue({ error: null })
  })

  it('records the click and redirects with its code', async () => {
    const res = await open()
    const row = h.insert.mock.calls[0][0]
    expect(row).toMatchObject({ account_id: 'acc', link_id: 'l1', params: { utm_campaign: 'natal', gclid: 'g1' } })
    expect(res.status).toBe(302)
    expect(new URL(res.headers.get('location')!).searchParams.get('text')).toBe(`Oi (ref: ${row.code})`)
  })

  it('still redirects when the click cannot be saved', async () => {
    h.insert.mockResolvedValue({ error: { message: 'boom' } })
    expect((await open()).headers.get('location')).toBe('https://wa.me/5551999990000?text=Oi')
  })

  it('does not count crawlers', async () => {
    expect((await open('facebookexternalhit/1.1')).status).toBe(302)
    expect(h.insert).not.toHaveBeenCalled()
  })

  it('404s an unknown link', async () => {
    h.link = null
    expect((await open()).status).toBe(404)
  })
})
