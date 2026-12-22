import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { exchangeCode, GOOGLE_SCOPES } from '@/lib/calendar/google'
import { verifyState } from '@/lib/calendar/oauth-state'
import { encrypt } from '@/lib/whatsapp/encryption'

/** GET: Google sends the admin back here with a one-time code. */
export async function GET(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const url = new URL(request.url)
    const back = (result: string) =>
      NextResponse.redirect(`${url.origin}/settings?tab=calendar&google=${result}`)

    const code = url.searchParams.get('code')
    if (!verifyState(url.searchParams.get('state') ?? '', accountId, userId) || !code) {
      return back('failed')
    }

    try {
      const tokens = await exchangeCode(code, `${url.origin}/api/integrations/google/callback`)
      // Google lets the user untick scopes on the consent screen.
      const granted = (tokens.scope ?? '').split(' ')
      if (!tokens.refresh_token || !GOOGLE_SCOPES.every((s) => granted.includes(s))) {
        return back('scopes')
      }
      const { error } = await supabaseAdmin()
        .from('calendar_configs')
        .upsert(
          {
            account_id: accountId,
            refresh_token: encrypt(tokens.refresh_token),
            last_error: null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'account_id' },
        )
      if (error) throw new Error(error.message)
      return back('connected')
    } catch (err) {
      console.error('[google callback] failed:', err instanceof Error ? err.message : err)
      return back('failed')
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
