import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { campaignParams, isBot, whatsappUrl } from '@/lib/tracking/tracking'

/** Public: records an ad click and sends the visitor to WhatsApp. */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const db = supabaseAdmin()
  const { data: link, error } = await db
    .from('tracking_links')
    .select('id, account_id, phone, message')
    .eq('slug', slug)
    .maybeSingle()
  if (error) console.error('[tracking] link load failed:', error.message)
  if (!link) return new NextResponse('Link não encontrado', { status: 404 })

  // Whatever happens to the count, the visitor still reaches WhatsApp.
  let code: string | undefined
  const counted =
    !isBot(request.headers.get('user-agent')) &&
    checkRateLimit(`track:${getClientIp(request)}`, { limit: 20, windowMs: 60_000 }).success &&
    checkRateLimit(`track-link:${link.id}`, { limit: 300, windowMs: 60_000 }).success
  if (counted) {
    code = randomBytes(5).toString('hex').toUpperCase()
    const { error: insertError } = await db.from('tracking_clicks').insert({
      account_id: link.account_id,
      link_id: link.id,
      code,
      params: campaignParams(new URL(request.url).searchParams),
    })
    if (insertError) {
      console.error('[tracking] click insert failed:', insertError.message)
      code = undefined
    }
  }
  return NextResponse.redirect(whatsappUrl(link.phone, link.message, code), {
    status: 302,
    headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  })
}
