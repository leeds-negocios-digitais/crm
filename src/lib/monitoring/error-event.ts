import { createStackParser, type ErrorEvent } from '@sentry/core'
import { nodeStackLineParser } from '@sentry/core/server'

export const stackParser = createStackParser(nodeStackLineParser())

const MASKS: [RegExp, string][] = [
  [/(["`“]|(?<!\w)').*?(["'`”]|$)/g, '[text]'],
  [/\S+@\S+/g, '[email]'],
  [/[\w-]{20,}/g, '[id]'],
  [/\+?\d[\d\s()./-]{5,}\d/g, '[number]'],
]

/** The fixed part of a log line written by us: "Error inserting message:".
 *  Whatever follows the first colon or line break may be data. */
function safeLabel(value: unknown): string {
  if (typeof value !== 'string') return 'Unlabelled error'
  // Cut before masking: the patterns are slow on very long text.
  const fixed = value.slice(0, 200).split(/:\s|:$|\n/)[0].trim()
  return MASKS.reduce((text, [pattern, mask]) => text.replace(pattern, mask), fixed) || 'Unlabelled error'
}

/** 23505, PGRST116, ECONNREFUSED, meta_error: never a name or a key. */
const CODE = /^([A-Z0-9_]{1,20}|[a-z]+(_[a-z]+)+)$/

function safeCode(detail: unknown): string | undefined {
  if (typeof detail !== 'object' || detail === null) return undefined
  const { code, status } = detail as { code?: unknown; status?: unknown }
  return [code, status].map((v) => String(v ?? '')).find((v) => CODE.test(v) && v.length <= 40 && !/\d{7}/.test(v))
}

const safeType = (error: unknown) =>
  error instanceof Error && /^\w{1,60}$/.test(error.name) ? error.name : 'Error'

/** A stack starts by repeating the message, which may hold lines that look
 *  like frames. Only what comes after the message is trusted. */
function framesOf(detail: unknown, callSite: string): string {
  if (!(detail instanceof Error) || !detail.stack) return callSite
  if (!detail.message) return detail.stack
  const at = detail.stack.indexOf(detail.message)
  return at === -1 ? callSite : detail.stack.slice(at + detail.message.length)
}

/**
 * Builds the alert from a closed list of fields. Error messages are left out
 * on purpose: database, Meta and AI errors quote phones and conversations.
 * The full text stays in the server logs.
 */
export function buildErrorEvent(label: unknown, detail: unknown, callSite = ''): ErrorEvent {
  const title = safeLabel(label)
  const code = safeCode(detail)
  const type = safeType(detail)
  const frames = stackParser(framesOf(detail, callSite).split('\n').filter((line) => /^\s*at .+:\d+:\d+\)?$/.test(line)).join('\n'))

  return {
    type: undefined,
    level: 'error',
    platform: 'node',
    fingerprint: [title, type, code ?? ''],
    exception: {
      values: [
        {
          type,
          value: code ? `${title} (${code})` : title,
          stacktrace: {
            frames: frames.map(({ filename, function: fn, lineno, colno, in_app }) => ({
              filename, function: fn, lineno, colno, in_app,
            })),
          },
        },
      ],
    },
  }
}
