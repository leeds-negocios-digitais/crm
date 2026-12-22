import { describe, expect, it } from 'vitest'
import { signState, verifyState } from './oauth-state'

process.env.ENCRYPTION_KEY = 'a'.repeat(64)

describe('oauth state', () => {
  it('round-trips for the same account and user', () => {
    expect(verifyState(signState('acc', 'user', 1000), 'acc', 'user', 2000)).toBe(true)
  })

  it('rejects another account, another user, tampering and expiry', () => {
    const state = signState('acc', 'user', 1000)
    expect(verifyState(state, 'other', 'user', 2000)).toBe(false)
    expect(verifyState(state, 'acc', 'other', 2000)).toBe(false)
    expect(verifyState(state + 'x', 'acc', 'user', 2000)).toBe(false)
    expect(verifyState(state, 'acc', 'user', 1000 + 11 * 60_000)).toBe(false)
  })
})
