import { z } from 'zod'

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const range = z.tuple([time, time]).refine(([open, close]) => open < close)

export const calendarSettingsSchema = z.object({
  appointment_name: z.string().trim().min(1).max(40),
  calendar_id: z.string().trim().min(1).max(254),
  timezone: z.string().refine((tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz })
      return true
    } catch {
      return false
    }
  }),
  duration_min: z.number().int().min(5).max(480),
  buffer_min: z.number().int().min(0).max(240),
  min_notice_min: z.number().int().min(0).max(10080),
  max_days: z.number().int().min(1).max(90),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1),
  hours: z.array(range).min(1).max(4),
})

export type CalendarSettings = z.infer<typeof calendarSettingsSchema>
