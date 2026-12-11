import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { recordAiActions } from './audit'

function fakeDb(result: unknown = { error: null }) {
  const insert = vi.fn().mockResolvedValue(result)
  const db = { from: vi.fn(() => ({ insert })) }
  return { db: db as unknown as SupabaseClient, insert, from: db.from }
}

const exec = { name: 'add_tag', input: { tag: 'vip' }, output: { ok: true }, isError: false, durationMs: 12 }

describe('recordAiActions', () => {
  it('inserts one row per execution', async () => {
    const { db, insert, from } = fakeDb()
    await recordAiActions(db, { accountId: 'a', conversationId: 'c', executions: [exec, { ...exec, isError: true }] })
    expect(from).toHaveBeenCalledWith('ai_actions')
    expect(insert).toHaveBeenCalledWith([
      { account_id: 'a', conversation_id: 'c', tool: 'add_tag', input: { tag: 'vip' }, output: { ok: true }, is_error: false, duration_ms: 12 },
      { account_id: 'a', conversation_id: 'c', tool: 'add_tag', input: { tag: 'vip' }, output: { ok: true }, is_error: true, duration_ms: 12 },
    ])
  })

  it('skips the insert when nothing ran', async () => {
    const { db, insert } = fakeDb()
    await recordAiActions(db, { accountId: 'a', conversationId: 'c', executions: [] })
    expect(insert).not.toHaveBeenCalled()
  })

  it('never throws on a DB error', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { db } = fakeDb(Promise.reject(new Error('down')))
    await expect(recordAiActions(db, { accountId: 'a', conversationId: 'c', executions: [exec] })).resolves.toBeUndefined()
    err.mockRestore()
  })
})
