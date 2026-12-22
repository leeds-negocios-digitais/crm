import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { isGoogleConfigured, revoke } from '@/lib/calendar/google'
import { calendarSettingsSchema } from '@/lib/calendar/settings'
import { decrypt } from '@/lib/whatsapp/encryption'

const COLUMNS =
  'appointment_name, calendar_id, timezone, duration_min, buffer_min, min_notice_min, max_days, weekdays, hours, last_error'

/** GET (admin+): connection status and settings. Never returns the token. */
export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const { data, error } = await supabaseAdmin()
      .from('calendar_configs')
      .select(COLUMNS)
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) return NextResponse.json({ error: 'load_failed' }, { status: 500 })
    return NextResponse.json({ available: isGoogleConfigured(), config: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const parsed = calendarSettingsSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: 'invalid' }, { status: 400 })
    const { error } = await supabaseAdmin()
      .from('calendar_configs')
      .update({ ...parsed.data, updated_at: new Date().toISOString() })
      .eq('account_id', accountId)
    if (error) return NextResponse.json({ error: 'save_failed' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    const db = supabaseAdmin()
    const { data } = await db
      .from('calendar_configs')
      .select('refresh_token')
      .eq('account_id', accountId)
      .maybeSingle()
    if (data) {
      // Best-effort: the row is removed even if Google can't be reached.
      await revoke(decrypt(data.refresh_token)).catch(() => undefined)
    }
    const { error } = await db.from('calendar_configs').delete().eq('account_id', accountId)
    if (error) return NextResponse.json({ error: 'delete_failed' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
