'use client';

import { useCallback, useEffect, useState } from 'react';
import { FileText, Loader2, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MAX_AI_FILES } from '@/lib/ai/files';
import {
  deleteAccountMedia,
  MEDIA_MAX_BYTES,
  uploadAccountMedia,
} from '@/lib/storage/upload-media';
import { createClient } from '@/lib/supabase/client';

interface AiFileRow {
  id: string;
  name: string;
  description: string;
}

interface AiFilesCardProps {
  accountId: string | null;
  canEdit: boolean;
}

const ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt';

export function AiFilesCard({ accountId, canEdit }: AiFilesCardProps) {
  const t = useTranslations('Settings.aiFiles');
  const [rows, setRows] = useState<AiFileRow[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  const load = useCallback(async () => {
    if (!accountId) return;
    const { data, error } = await createClient()
      .from('ai_files')
      .select('id, name, description')
      .eq('account_id', accountId)
      .order('created_at');
    if (error) toast.error(t('loadFailed'));
    setRows(data ?? []);
  }, [accountId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const close = () => {
    setAdding(false);
    setFile(null);
    setName('');
    setDescription('');
  };

  const pick = (picked: File | null) => {
    if (picked && picked.size > MEDIA_MAX_BYTES) {
      toast.error(t('tooLarge'));
      return;
    }
    setFile(picked);
    if (picked && !name) setName(picked.name.replace(/\.[^.]+$/, '').slice(0, 80));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !accountId || !name.trim() || !description.trim()) return;
    setSaving(true);
    try {
      const { path } = await uploadAccountMedia('flow-media', file);
      const { error } = await createClient().from('ai_files').insert({
        account_id: accountId,
        name: name.trim(),
        description: description.trim(),
        path,
      });
      if (error) {
        void deleteAccountMedia('flow-media', path).catch(() => {});
        throw error;
      }
      toast.success(t('saved'));
      close();
      await load();
    } catch (err) {
      console.error('[ai files] save failed:', err);
      toast.error(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  // The stored object stays: past conversations still link to it.
  const remove = async (id: string) => {
    if (!window.confirm(t('removeConfirm'))) return;
    const { error } = await createClient().from('ai_files').delete().eq('id', id);
    if (error) toast.error(t('removeFailed'));
    else setRows((current) => current?.filter((r) => r.id !== id) ?? null);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <FileText className="h-4 w-4 text-primary" /> {t('title')}
        </CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {rows === null ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {rows.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm text-foreground">{row.name}</p>
                  <p className="text-xs text-muted-foreground">{row.description}</p>
                </div>
                {canEdit && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 shrink-0 p-0 text-destructive hover:text-destructive"
                    onClick={() => void remove(row.id)}
                    aria-label={t('remove', { name: row.name })}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}

        {canEdit && adding && (
          <form onSubmit={save} className="space-y-3 rounded-md border border-border p-3">
            <div className="space-y-2">
              <Label htmlFor="ai-file">{t('file')}</Label>
              <Input
                id="ai-file"
                type="file"
                required
                accept={ACCEPT}
                disabled={saving}
                aria-describedby="ai-file-hint"
                onChange={(e) => {
                  pick(e.target.files?.[0] ?? null);
                }}
              />
              <p id="ai-file-hint" className="text-xs text-muted-foreground">
                {t('fileHint')}
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ai-file-name">{t('name')}</Label>
              <Input
                id="ai-file-name"
                required
                maxLength={80}
                value={name}
                disabled={saving}
                placeholder={t('namePlaceholder')}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ai-file-description">{t('when')}</Label>
              <Input
                id="ai-file-description"
                required
                maxLength={300}
                value={description}
                disabled={saving}
                placeholder={t('whenPlaceholder')}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={close} disabled={saving}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={saving || !file}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t('save')}
              </Button>
            </div>
          </form>
        )}
        {canEdit && !adding && rows !== null && rows.length < MAX_AI_FILES && (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus className="mr-2 h-4 w-4" /> {t('add')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
