import type { Instrumentation } from 'next'

const enabled =
  process.env.NEXT_RUNTIME === 'nodejs' &&
  Boolean(process.env.SENTRY_DSN) &&
  process.env.NEXT_PHASE !== 'phase-production-build'

export async function register() {
  if (!enabled) return
  try {
    const { startErrorAlerts } = await import('./lib/monitoring/sentry')
    startErrorAlerts(process.env.SENTRY_DSN!)
  } catch (error) {
    // Without alerts the app still has to start.
    console.error('[monitoring] error alerts are off:', error)
  }
}

export const onRequestError: Instrumentation.onRequestError = async (error, _request, context) => {
  if (!enabled) return
  const { reportRequestError } = await import('./lib/monitoring/sentry')
  await reportRequestError(error, context.routePath)
}
