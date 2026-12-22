import crypto from 'node:crypto'

// Signed OAuth `state`: binds the Google callback to the admin who
// started the flow, so nobody can attach their calendar to another account.

const TTL_MS = 10 * 60_000

function sign(payload: string): string {
  const key = process.env.ENCRYPTION_KEY
  if (!key) throw new Error('ENCRYPTION_KEY is not set')
  return crypto.createHmac('sha256', key).update(`google-oauth:${payload}`).digest('base64url')
}

export function signState(accountId: string, userId: string, now = Date.now()): string {
  const expires = String(now + TTL_MS)
  return `${expires}.${sign(`${accountId}:${userId}:${expires}`)}`
}

export function verifyState(state: string, accountId: string, userId: string, now = Date.now()): boolean {
  const [expires, mac] = state.split('.')
  if (!expires || !mac || !(Number(expires) > now)) return false
  const expected = Buffer.from(sign(`${accountId}:${userId}:${expires}`))
  const given = Buffer.from(mac)
  return given.length === expected.length && crypto.timingSafeEqual(given, expected)
}
