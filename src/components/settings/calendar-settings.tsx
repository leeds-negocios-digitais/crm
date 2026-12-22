'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { CalendarSettings as Config } from '@/lib/calendar/settings';
import { SettingsPanelHead } from './settings-panel-head';

type Status = {
  available: boolean;
  config: (Config & { last_error: string | null }) | null;
};

const NUMBERS = [
  'duration_min',
  'buffer_min',
  'min_notice_min',
  'max_days',
] as const;
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];
const CONNECT = '/api/integrations/google/connect';

export function CalendarSettings() {
  const t = useTranslations('Settings.calendar');
  const locale = useLocale();
  const result = useSearchParams().get('google');
  const [status, setStatus] = useState<Status | null>(null);
  const [form, setForm] = useState<Config | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/integrations/google', {
      cache: 'no-store',
    }).catch(() => null);
    if (!res?.ok) return setFailed(true);
    const data = (await res.json()) as Status;
    setStatus(data);
    setForm(data.config);
  }, []);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  async function send(method: 'PATCH' | 'DELETE', body?: Config) {
    setBusy(true);
    const res = await fetch('/api/integrations/google', {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return void toast.error(t('saveFailed'));
    toast.success(method === 'PATCH' ? t('saved') : t('disconnected'));
    await load();
  }

  function save(e: FormEvent) {
    e.preventDefault();
    if (form) void send('PATCH', form);
  }

  const dayName = (d: number) =>
    // 2026-01-04 is a Sunday.
    new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      timeZone: 'UTC',
    }).format(Date.UTC(2026, 0, 4 + d));

  return (
    <section>
      <SettingsPanelHead title={t('title')} description={t('description')} />

      {result &&
        ['connected', 'failed', 'scopes', 'unconfigured'].includes(result) && (
          <p role="status" className="text-muted-foreground mb-4 text-sm">
            {t(`result.${result}`)}
          </p>
        )}

      {failed && (
        <p role="alert" className="text-destructive text-sm">
          {t('loadFailed')}
        </p>
      )}

      {status && !status.config && (
        <Card className="items-start gap-3 p-4">
          <p className="text-sm">
            {status.available ? t('notConnected') : t('result.unconfigured')}
          </p>
          {status.available && (
            <a href={CONNECT} className={buttonVariants()}>
              {t('connect')}
            </a>
          )}
        </Card>
      )}

      {form && (
        <Card className="gap-4 p-4">
          {status?.config?.last_error && (
            <p role="alert" className="text-destructive text-sm">
              {t('broken')}
            </p>
          )}
          <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="cal-name">{t('appointment_name')}</Label>
              <Input
                id="cal-name"
                required
                maxLength={40}
                aria-describedby="cal-name-hint"
                value={form.appointment_name}
                onChange={(e) =>
                  setForm({ ...form, appointment_name: e.target.value })
                }
              />
              <p id="cal-name-hint" className="text-muted-foreground text-xs">
                {t('appointment_name_hint')}
              </p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cal-id">{t('calendarId')}</Label>
              <Input
                id="cal-id"
                required
                value={form.calendar_id}
                onChange={(e) =>
                  setForm({ ...form, calendar_id: e.target.value })
                }
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cal-tz">{t('timezone')}</Label>
              <Input
                id="cal-tz"
                required
                value={form.timezone}
                onChange={(e) => setForm({ ...form, timezone: e.target.value })}
              />
            </div>
            {NUMBERS.map((field) => (
              <div key={field} className="grid gap-1.5">
                <Label htmlFor={field}>{t(field)}</Label>
                <Input
                  id={field}
                  type="number"
                  min={0}
                  required
                  value={form[field]}
                  onChange={(e) =>
                    setForm({ ...form, [field]: Number(e.target.value) })
                  }
                />
              </div>
            ))}
            <fieldset className="flex flex-wrap gap-3 sm:col-span-2">
              <legend className="mb-1.5 text-sm font-medium">
                {t('weekdays')}
              </legend>
              {WEEKDAYS.map((d) => (
                <label key={d} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={form.weekdays.includes(d)}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        weekdays: e.target.checked
                          ? [...form.weekdays, d]
                          : form.weekdays.filter((x) => x !== d),
                      })
                    }
                  />
                  {dayName(d)}
                </label>
              ))}
            </fieldset>
            <fieldset className="grid gap-2 sm:col-span-2">
              <legend className="mb-1.5 text-sm font-medium">
                {t('hours')}
              </legend>
              {form.hours.map((range, i) => (
                <div key={i} className="flex items-center gap-2">
                  {([0, 1] as const).map((edge) => (
                    <Input
                      key={edge}
                      type="time"
                      required
                      className="w-32"
                      aria-label={t(edge === 0 ? 'opens' : 'closes')}
                      value={range[edge]}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          hours: form.hours.map((r, j) =>
                            j !== i
                              ? r
                              : edge === 0
                                ? [e.target.value, r[1]]
                                : [r[0], e.target.value]
                          ),
                        })
                      }
                    />
                  ))}
                </div>
              ))}
            </fieldset>
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button type="submit" disabled={busy}>
                {t('save')}
              </Button>
              <a
                href={CONNECT}
                className={buttonVariants({ variant: 'outline' })}
              >
                {t('reconnect')}
              </a>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => void send('DELETE')}
              >
                {t('disconnect')}
              </Button>
            </div>
          </form>
        </Card>
      )}
    </section>
  );
}
