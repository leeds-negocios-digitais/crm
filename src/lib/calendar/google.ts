import type { Busy } from './slots'

// Thin fetch wrapper over the few Google endpoints the bot needs.

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
]

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const API = 'https://www.googleapis.com/calendar/v3'
// These run inside the agent's 20 s budget.
const TIMEOUT_MS = 6_000

/** The stored grant no longer works: an admin has to reconnect. */
export class GoogleAuthError extends Error {}

function credentials() {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) throw new Error('GOOGLE_CLIENT_ID/SECRET are not set')
  return { clientId, clientSecret }
}

export function isGoogleConfigured(): boolean {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)
}

export function authUrl(redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: credentials().clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent', // Google only returns a refresh token on consent.
    state,
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`
}

async function token(params: Record<string, string>) {
  const { clientId, clientSecret } = credentials()
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string
    refresh_token?: string
    scope?: string
    error?: string
  }
  if (body.error === 'invalid_grant') throw new GoogleAuthError('invalid_grant')
  if (!res.ok || !body.access_token) throw new Error(`Google token request failed (${res.status})`)
  return body as typeof body & { access_token: string }
}

export function exchangeCode(code: string, redirectUri: string) {
  return token({ code, redirect_uri: redirectUri, grant_type: 'authorization_code' })
}

export async function revoke(refreshToken: string): Promise<void> {
  await fetch('https://oauth2.googleapis.com/revoke', {
    method: 'POST',
    body: new URLSearchParams({ token: refreshToken }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
}

export interface EventInput {
  summary: string
  description: string
  start: string
  end: string
  /** Gets the calendar invite by email. */
  attendee?: string
}

export interface GoogleCalendar {
  freeBusy(timeMin: string, timeMax: string): Promise<Busy[]>
  insertEvent(event: EventInput): Promise<string>
  patchEvent(eventId: string, start: string, end: string): Promise<void>
  deleteEvent(eventId: string): Promise<void>
}

export function googleCalendar(refreshToken: string, calendarId: string): GoogleCalendar {
  let access: Promise<string> | null = null

  async function call(method: string, path: string, body?: unknown): Promise<unknown> {
    access ??= token({ refresh_token: refreshToken, grant_type: 'refresh_token' }).then((t) => t.access_token)
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${await access}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (res.status === 401) throw new GoogleAuthError('unauthorized')
    // Deleting an event already removed in Google is a success.
    if (method === 'DELETE' && (res.status === 404 || res.status === 410)) return null
    if (!res.ok) throw new Error(`Google Calendar error (${res.status})`)
    return res.status === 204 ? null : res.json()
  }

  const events = `/calendars/${encodeURIComponent(calendarId)}/events`

  return {
    async freeBusy(timeMin, timeMax) {
      const data = (await call('POST', '/freeBusy', {
        timeMin,
        timeMax,
        items: [{ id: calendarId }],
      })) as { calendars?: Record<string, { busy?: Busy[]; errors?: unknown[] }> }
      const calendar = data.calendars?.[calendarId]
      // An unknown calendar reports errors, not busy time: never read it as free.
      if (!calendar || calendar.errors?.length) throw new Error('Calendar not accessible')
      return calendar.busy ?? []
    },
    async insertEvent({ summary, description, start, end, attendee }) {
      const data = (await call('POST', `${events}?sendUpdates=all&conferenceDataVersion=1`, {
        summary,
        description,
        start: { dateTime: start },
        end: { dateTime: end },
        attendees: attendee ? [{ email: attendee }] : undefined,
        conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } },
      })) as { id: string }
      return data.id
    },
    async patchEvent(eventId, start, end) {
      await call('PATCH', `${events}/${encodeURIComponent(eventId)}?sendUpdates=all`, {
        start: { dateTime: start },
        end: { dateTime: end },
      })
    },
    async deleteEvent(eventId) {
      await call('DELETE', `${events}/${encodeURIComponent(eventId)}?sendUpdates=all`)
    },
  }
}
