import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reportRequestError, startErrorAlerts } from './sentry'

const DSN = 'https://publickey@o1.ingest.sentry.io/42'

type SentEvent = Record<string, unknown> & {
  exception: { values: { type: string; value: string; stacktrace?: { frames: Record<string, unknown>[] } }[] }
}

describe('error alerts', () => {
  const original = console.error
  const logged = vi.fn()
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
  let stop: () => Promise<void> = async () => {}

  const bodies = () => fetchMock.mock.calls.map(([, init]) => String(init.body))
  const events = (): SentEvent[] =>
    bodies().map((body) => JSON.parse(body.split('\n')[2]) as SentEvent)
  const sent = async () => {
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    return events()[0]
  }

  beforeEach(() => {
    console.error = logged
    fetchMock.mockImplementation(async () => new Response('{}'))
    vi.stubGlobal('fetch', fetchMock)
    stop = startErrorAlerts(DSN)
  })

  afterEach(async () => {
    await stop()
    console.error = original
    vi.unstubAllGlobals()
  })

  it('reports an error caught and logged by the app, and still logs it', async () => {
    const error = Object.assign(new TypeError('boom'), { code: '23505' })
    console.error('Error processing webhook:', error)

    const event = await sent()
    expect(logged).toHaveBeenCalledWith('Error processing webhook:', error)
    expect(event.exception.values[0]).toMatchObject({
      type: 'TypeError',
      value: 'Error processing webhook (23505)',
    })
    expect(event.exception.values[0].stacktrace?.frames.at(-1)?.filename).toContain('sentry.test.ts')
  })

  it('reports a plain database error object', async () => {
    console.error('Error inserting message:', { code: '42501', message: 'x', details: 'y' })
    const event = await sent()
    expect(event.exception.values[0].value).toBe('Error inserting message (42501)')
    const caller = event.exception.values[0].stacktrace?.frames.at(-1)
    expect(caller?.filename).toContain('sentry.test.ts')
  })

  it('never sends conversation text, phones, e-mails or keys', async () => {
    const secret = 'quero um corrimao'
    console.error(
      'Failed to send broadcast to +55 (51) 99999-8888 / 5551999998888 ana@example.com "quero um corrimao":',
      Object.assign(new Error(`Bad input: ${secret}`), {
        code: `code ${secret}`,
        cause: new Error(secret),
        payload: { text: secret },
      }),
      secret,
      { message: secret, details: `Key (phone)=(5551999998888)` }
    )
    console.error(`Error: ${secret}\nmore ${secret}`)
    await reportRequestError(new Error(secret), '/api/x')
    console.error('token failed sk-proj-abcdefghijklmnop1234567890')

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4))
    const everything = bodies().join('\n')
    for (const leak of [secret, 'corrimao', '99999', '8888', '5551999998888', 'ana@', 'sk-proj', 'phone']) {
      expect(everything).not.toContain(leak)
    }
    expect(everything).toContain('Failed to send broadcast to')
  })

  it('sends only the listed fields', async () => {
    console.error('Something failed:', new Error('x'))
    const event = await sent()
    expect(Object.keys(event).sort()).toEqual(
      ['contexts', 'environment', 'event_id', 'exception', 'fingerprint', 'level', 'platform', 'sdk', 'timestamp']
    )
    expect(Object.keys(event.contexts as object).sort()).toEqual(['runtime', 'trace'])
  })

  it('reports an uncaught request error by route pattern, without the address or headers', async () => {
    const error = new Error('segredo')
    console.error('⨯', error)
    console.error(error)
    await reportRequestError(error, '/join/[token]')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const event = await sent()
    expect(event.exception.values[0]).toMatchObject({
      type: 'Error',
      value: 'Uncaught error in /join/[token]',
    })
    expect(bodies()[0]).not.toContain('segredo')
  })

  it('does not report the same error object twice', async () => {
    const error = new Error('x')
    console.error('first:', error)
    await reportRequestError(error, '/inbox')
    await stop()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stops after a burst so one failure cannot use up the monthly quota', async () => {
    for (let i = 0; i < 100; i++) console.error('Loop failed:', new Error('x'))
    await stop()
    expect(fetchMock).toHaveBeenCalledTimes(20)
    expect(logged).toHaveBeenCalledTimes(100)
  })

  it('never breaks the app when Sentry is unreachable', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    expect(() => console.error('Something failed:', new Error('x'))).not.toThrow()
    await stop()
    expect(logged).toHaveBeenCalledTimes(1)
  })

  it('ignores message lines that imitate a stack frame', async () => {
    console.error(
      'Send failed:',
      new Error('bad\n    at Maria Silva 5551999998888 (quero um corrimao:1:1)')
    )
    await sent()
    expect(bodies()[0]).not.toMatch(/Maria|5551|corrimao/)
    expect(bodies()[0]).toContain('sentry.test.ts')
  })

  it('masks ids whole and accepts only code-like codes', async () => {
    console.error('key for account 3f2a1111-0abc-4def-9def-123456789012 is broken', { code: 'Maria' })
    const event = await sent()
    expect(event.exception.values[0].value).toBe('key for account [id] is broken')
  })

  it('handles a huge label quickly', () => {
    const start = performance.now()
    console.error('a'.repeat(200_000), new Error('x'))
    expect(performance.now() - start).toBeLessThan(500)
  })

  it('leaves the uncaught error to the route report when Next colours its prefix', async () => {
    const error = new Error('x')
    console.error('\u001b[31m\u001b[1m⨯\u001b[22m\u001b[39m', error)
    await reportRequestError(error, '/api/x')
    expect(events()[0].exception.values[0].value).toBe('Uncaught error in /api/x')
  })
})
