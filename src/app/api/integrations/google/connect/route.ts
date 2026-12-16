import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { authUrl, isGoogleConfigured } from '@/lib/calendar/google'
import { signState } from '@/lib/calendar/oauth-state'

/** GET (admin+): send the admin to Google's consent screen. */
export async function GET(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const { origin } = new URL(request.url)
    if (!isGoogleConfigured()) {
      return NextResponse.redirect(`${origin}/settings?tab=calendar&google=unconfigured`)
    }
    return NextResponse.redirect(
      authUrl(`${origin}/api/integrations/google/callback`, signState(accountId, userId)),
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}
