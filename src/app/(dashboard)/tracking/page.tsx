'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { createClient } from '@/lib/supabase/client';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';

interface ReportRow {
  source: string;
  campaign: string;
  clicks: number;
  conversations: number;
  demos: number;
}
interface Lead {
  at: string;
  source: string;
  campaign: string;
  contact_id: string;
  contact_name: string | null;
  contact_phone: string | null;
}
interface TrackingLink {
  id: string;
  slug: string;
  name: string;
}
interface Data {
  report: ReportRow[];
  leads: Lead[];
  links: TrackingLink[];
}

const PERIODS = [7, 30, 90, 365];
const DAY = 86_400_000;

export default function TrackingPage() {
  const t = useTranslations('Tracking');
  const locale = useLocale();
  const { accountId } = useAuth();
  const canCreate = useCan('send-messages');
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const db = createClient();
    const since = new Date(Date.now() - days * DAY).toISOString();
    const [report, leads, links] = await Promise.all([
      db.rpc('tracking_report', { p_since: since }),
      db
        .from('tracking_visits')
        .select('at, source, campaign, contact_id, contact_name, contact_phone')
        .not('contact_id', 'is', null)
        .gte('at', since)
        .order('at', { ascending: false })
        .limit(100),
      db
        .from('tracking_links')
        .select('id, slug, name')
        .order('created_at', { ascending: false }),
    ]);
    const error = report.error ?? leads.error ?? links.error;
    setFailed(!!error);
    if (error) return;
    setData({
      report: (report.data ?? []) as ReportRow[],
      leads: (leads.data ?? []) as Lead[],
      links: (links.data ?? []) as TrackingLink[],
    });
  }, [days]);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const values = new FormData(form);
    const phone = parseInternationalPhone(String(values.get('phone')));
    if (!phone) return void toast.error(t('createFailed'));
    setBusy(true);
    const { error } = await createClient()
      .from('tracking_links')
      .insert({
        account_id: accountId,
        name: String(values.get('name')).trim(),
        phone,
        message: String(values.get('message')).trim(),
      });
    setBusy(false);
    if (error) return void toast.error(t('createFailed'));
    form.reset();
    toast.success(t('created'));
    await load();
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copyFailed'));
    }
  }

  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const snippet = `<script>document.querySelectorAll('a[href^="${origin}/l/"]').forEach(function(a){var u=new URL(a.href);new URLSearchParams(location.search).forEach(function(v,k){u.searchParams.set(k,v)});a.href=u.href})</script>`;
  const sourceName = (source: string) =>
    source === 'google' ? 'Google' : source === 'meta' ? 'Meta' : source === 'link' ? t('direct') : source;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-foreground text-2xl font-bold">{t('title')}</h1>
          <p className="text-muted-foreground mt-1 text-sm">{t('description')}</p>
        </div>
        <label className="grid gap-1 text-sm">
          {t('period')}
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="border-input bg-background h-9 rounded-md border px-2"
          >
            {PERIODS.map((d) => (
              <option key={d} value={d}>
                {t('days', { count: d })}
              </option>
            ))}
          </select>
        </label>
      </div>

      {failed && (
        <p role="alert" className="text-destructive text-sm">
          {t('loadFailed')}
        </p>
      )}

      <Card className="gap-3 p-4">
        <h2 className="font-semibold">{t('campaigns')}</h2>
        {data && data.report.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('empty')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('source')}</TableHead>
                <TableHead>{t('campaign')}</TableHead>
                <TableHead className="text-right">{t('clicks')}</TableHead>
                <TableHead className="text-right">{t('conversations')}</TableHead>
                <TableHead className="text-right">{t('demos')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data?.report.map((r) => (
                <TableRow key={`${r.source}|${r.campaign}`}>
                  <TableCell>{sourceName(r.source)}</TableCell>
                  <TableCell>{r.campaign}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.clicks || '–'}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.conversations}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.demos}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <p className="text-muted-foreground text-xs">{t('clicksNote')}</p>
      </Card>

      {!!data?.leads.length && (
        <Card className="gap-3 p-4">
          <h2 className="font-semibold">{t('leads')}</h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('contact')}</TableHead>
                <TableHead>{t('source')}</TableHead>
                <TableHead>{t('campaign')}</TableHead>
                <TableHead>{t('date')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.leads.map((l) => (
                <TableRow key={`${l.contact_id}|${l.at}`}>
                  <TableCell>{l.contact_name || l.contact_phone || '–'}</TableCell>
                  <TableCell>{sourceName(l.source)}</TableCell>
                  <TableCell>{l.campaign}</TableCell>
                  <TableCell>
                    {new Date(l.at).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      <Card className="gap-4 p-4">
        <h2 className="font-semibold">{t('links')}</h2>
        {data?.links.map((l) => (
          <div key={l.id} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{l.name}</span>
            <code className="text-muted-foreground break-all">{`${origin}/l/${l.slug}`}</code>
            <Button size="sm" variant="outline" onClick={() => void copy(`${origin}/l/${l.slug}`)}>
              {t('copy')}
            </Button>
          </div>
        ))}
        {canCreate && (
          <form onSubmit={create} className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="link-name">{t('name')}</Label>
              <Input id="link-name" name="name" required maxLength={80} placeholder={t('namePlaceholder')} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="link-phone">{t('phone')}</Label>
              <Input id="link-phone" name="phone" type="tel" required placeholder="+55 51 99999-0000" />
            </div>
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="link-message">{t('message')}</Label>
              <Input
                id="link-message"
                name="message"
                required
                maxLength={300}
                defaultValue={t('messageDefault')}
              />
              <p className="text-muted-foreground text-xs">{t('messageNote')}</p>
            </div>
            <div>
              <Button type="submit" disabled={busy || !accountId}>
                {t('create')}
              </Button>
            </div>
          </form>
        )}
      </Card>

      <Card className="gap-3 p-4">
        <h2 className="font-semibold">{t('siteTitle')}</h2>
        <p className="text-muted-foreground text-sm">{t('siteHelp')}</p>
        <code className="bg-muted rounded-md p-3 text-xs break-all">{snippet}</code>
        <div>
          <Button size="sm" variant="outline" onClick={() => void copy(snippet)}>
            {t('copy')}
          </Button>
        </div>
      </Card>
    </div>
  );
}
