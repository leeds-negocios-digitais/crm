import { createTransport } from '@sentry/core'
import { ServerRuntimeClient } from '@sentry/core/server'
import { after } from 'next/server'
import { stripVTControlCharacters } from 'node:util'
import { buildErrorEvent, stackParser } from './error-event'

// ponytail: per-instance cap, not global; enough to protect the monthly quota.
const MAX_PER_MINUTE = 20
const FLUSH_MS = 2000

type Report = (label: unknown, detail: unknown, callSite?: string) => boolean

/** Returns whether delivery is still the caller's job. */
let report: Report = () => false
let flush: () => PromiseLike<unknown> = async () => {}

function createReporter(client: ServerRuntimeClient): Report {
  const seen = new WeakSet<object>()
  let windowStart = 0
  let count = 0

  return (label, detail, callSite) => {
    try {
      if (detail instanceof Error) {
        if (seen.has(detail)) return false
        seen.add(detail)
      }
      const now = Date.now()
      if (now - windowStart >= 60_000) {
        windowStart = now
        count = 0
      }
      if (count >= MAX_PER_MINUTE) return false
      count += 1
      client.captureEvent(buildErrorEvent(label, detail, callSite))
      // Serverless freezes once the response is out; keep it alive to deliver.
      after(async () => {
        await client.flush(FLUSH_MS)
      })
      return false
    } catch {
      // `after` throws outside a request, and an alert must never break the app.
      return true
    }
  }
}

/** Next logs an uncaught request error with no label, then calls
 *  `onRequestError`, which knows the route. That second one is reported. */
const isNextRequestLog = ([first]: unknown[]) =>
  first instanceof Error ||
  (typeof first === 'string' && first.length < 60 && stripVTControlCharacters(first).trim() === '⨯')

/**
 * Sends every server-side `console.error` to Sentry, because most failures
 * here (webhook, bot, calendar) are caught and logged, never thrown.
 * Uses the bare client: the full SDK collects request bodies and headers.
 * Returns a function that undoes it.
 */
export function startErrorAlerts(dsn: string): () => Promise<void> {
  const client = new ServerRuntimeClient({
    dsn,
    platform: 'node',
    runtime: { name: 'node', version: process.version },
    environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV,
    release: process.env.VERCEL_GIT_COMMIT_SHA,
    integrations: [],
    sendClientReports: false,
    stackParser,
    transport: (options) =>
      createTransport(options, async ({ body }) => {
        const response = await fetch(options.url, {
          method: 'POST',
          body: body as BodyInit,
          headers: options.headers,
          cache: 'no-store',
        })
        return {
          statusCode: response.status,
          headers: {
            'x-sentry-rate-limits': response.headers.get('X-Sentry-Rate-Limits'),
            'retry-after': response.headers.get('Retry-After'),
          },
        }
      }),
  })
  client.init()
  report = createReporter(client)
  flush = () => client.flush(FLUSH_MS)

  const original = console.error
  const reportingConsoleError = (...args: unknown[]) => {
    original(...args)
    if (isNextRequestLog(args)) return
    const detail = args.find((arg) => arg instanceof Error) ?? args.find((arg) => typeof arg === 'object')
    const here: { stack?: string } = {}
    Error.captureStackTrace(here, reportingConsoleError)
    report(args[0], detail, here.stack)
  }
  console.error = reportingConsoleError

  return async () => {
    console.error = original
    report = () => false
    flush = async () => {}
    await client.close(FLUSH_MS)
  }
}

/** `routePath` is the pattern (`/join/[token]`), never the real address. */
export async function reportRequestError(error: unknown, routePath: string): Promise<void> {
  // Next holds the response until this resolves, so wait only when `after` can't.
  if (report(`Uncaught error in ${routePath}`, error)) await flush()
}
