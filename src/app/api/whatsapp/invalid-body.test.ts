import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth/account', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/account')>()),
  requireRole: vi.fn(async () => ({ supabase: {}, accountId: 'acc-1', userId: 'user-1' })),
}))

import { POST as broadcast } from './broadcast/route'
import { POST as config } from './config/route'
import { POST as react } from './react/route'
import { POST as send } from './send/route'

describe('WhatsApp routes: a body that is not a JSON object is the caller\'s mistake', () => {
  it.each([
    ['broadcast', broadcast],
    ['config', config],
    ['react', react],
    ['send', send],
  ])('%s answers 400', async (_name, post) => {
    for (const body of ['{not json', 'null', '"text"']) {
      const response = await post(new Request('http://localhost/api', { method: 'POST', body }))
      expect(response.status, body).toBe(400)
      expect(await response.json()).toEqual({ error: 'Invalid JSON' })
    }
  })
})
