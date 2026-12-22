import type { SupabaseClient } from '@supabase/supabase-js'

const PARAMS = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'gclid', 'gbraid', 'wbraid', 'fbclid',
] as const

// Ad reviewers and link previews open the link too; they aren't clicks.
const BOT = /bot|crawl|spider|preview|facebookexternalhit|whatsapp|meta-external/i
const CODE = /\s*\(ref: ([0-9A-F]{10})\)/

export function isBot(userAgent: string | null): boolean {
  return !userAgent || BOT.test(userAgent)
}

export function campaignParams(search: URLSearchParams): Record<string, string> {
  return Object.fromEntries(
    PARAMS.flatMap((key) => {
      const value = search.get(key)?.trim().slice(0, 300)
      return value ? [[key, value]] : []
    }),
  )
}

export function whatsappUrl(phone: string, message: string, code?: string): string {
  const text = code ? `${message} (ref: ${code})` : message
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
}

/** The message as the customer meant it, without our tracking code. */
export function stripCode(text: string): string {
  return text.replace(CODE, '')
}

/** Ties the click behind a prefilled message to the contact who sent it. Never throws. */
export async function matchTrackingClick(
  db: SupabaseClient,
  args: { accountId: string; contactId: string; text: string | null | undefined },
): Promise<void> {
  const code = args.text?.match(CODE)?.[1]
  if (!code) return
  try {
    const { error } = await db
      .from('tracking_clicks')
      .update({ contact_id: args.contactId, matched_at: new Date().toISOString() })
      .eq('code', code)
      .eq('account_id', args.accountId)
      .is('contact_id', null)
    if (error) console.error('[tracking] match failed:', error.message)
  } catch (err) {
    console.error('[tracking] match threw:', err)
  }
}
