'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PERMISSIONS } from '@gas/shared';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/components/providers';
import { Button, ErrorState, PageHeader, Panel, TableSkeleton } from '@/components/ui/primitives';

interface SettingRow {
  key: string;
  valueJson: unknown;
  description: string;
  updatedAt: string;
}

export default function SettingsPage() {
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const canWrite = hasPermission(PERMISSIONS.SETTINGS_WRITE);

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [jsonText, setJsonText] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: async () => (await apiFetch<SettingRow[]>('/settings')).data,
  });

  const saveMutation = useMutation({
    mutationFn: async (p: { key: string; valueJson: unknown }) =>
      apiFetch('/settings', { method: 'PUT', body: JSON.stringify(p) }),
    onSuccess: () => {
      setEditingKey(null);
      setParseError(null);
      qc.invalidateQueries({ queryKey: ['settings'] });
    },
  });

  const handleSave = (key: string) => {
    try {
      const parsed = JSON.parse(jsonText);
      setParseError(null);
      saveMutation.mutate({ key, valueJson: parsed });
    } catch {
      setParseError('Format JSON tidak valid.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="System Settings"
        description="Konfigurasi global timezone WIB, default target absensi, heartbeat policy, dan retensi data."
      />

      {settingsQuery.error ? (
        <ErrorState message={(settingsQuery.error as Error).message} onRetry={() => void settingsQuery.refetch()} />
      ) : settingsQuery.isLoading ? (
        <Panel><TableSkeleton rows={5} cols={3} /></Panel>
      ) : (
        <div className="space-y-4">
          {settingsQuery.data?.map((s) => (
            <Panel key={s.key} className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-mono text-sm font-semibold">{s.key}</h2>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">{s.description}</p>
                </div>
                {canWrite && editingKey !== s.key && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setEditingKey(s.key);
                      setJsonText(JSON.stringify(s.valueJson, null, 2));
                      setParseError(null);
                    }}
                  >
                    Ubah
                  </Button>
                )}
              </div>

              {editingKey === s.key ? (
                <div className="mt-4 space-y-3">
                  <textarea
                    rows={5}
                    value={jsonText}
                    onChange={(e) => setJsonText(e.target.value)}
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                  />
                  {parseError && <p className="text-xs text-rose-400">{parseError}</p>}
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => handleSave(s.key)} disabled={saveMutation.isPending}>
                      Simpan Setting
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setEditingKey(null)}>
                      Batal
                    </Button>
                  </div>
                </div>
              ) : (
                <pre className="mt-3 overflow-x-auto rounded-md bg-[var(--bg-canvas)] p-3 font-mono text-xs text-[var(--text-secondary)]">
                  {JSON.stringify(s.valueJson, null, 2)}
                </pre>
              )}
            </Panel>
          ))}
        </div>
      )}
    </div>
  );
}
