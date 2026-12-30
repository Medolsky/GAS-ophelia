'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle, Eye, EyeSlash, Key, LockKey, WarningCircle } from '@phosphor-icons/react';
import { formatWibDateTime, PERMISSIONS, type PlaytimeResetPeriod } from '@gas/shared';
import { ApiClientError, apiFetch } from '@/lib/api';
import { useAuth } from '@/components/providers';
import {
  PlaytimeResetModal,
  type PlaytimeResetResult,
} from '@/components/playtime/playtime-reset-modal';
import {
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  Panel,
  StatusBadge,
  TableSkeleton,
} from '@/components/ui/primitives';

interface SettingRow {
  key: string;
  valueJson: unknown;
  description: string;
  updatedAt: string;
}

interface PlaytimeResetConfigResponse {
  password: {
    source: 'database' | 'env' | 'default';
    updatedAt: string | null;
    isDefault: boolean;
  };
  globalWatermarks: {
    weeklyResetAt: string | null;
    monthlyResetAt: string | null;
    allTimeResetAt: string | null;
  };
  perGangOverrideCount: number;
  recentHistory: Array<{
    id: string;
    period: PlaytimeResetPeriod;
    gangId: string | null;
    gangKey: string | null;
    gangLabel: string;
    resetAt: string;
    actorName: string;
    actorType: 'USER' | 'PUBLIC_PASSWORD';
    reason: string | null;
  }>;
}

const PERIOD_BADGE: Record<PlaytimeResetPeriod, string> = {
  weekly: 'Perminggu',
  monthly: 'Perbulan',
  all_time: 'All Time',
};

export default function SettingsPage() {
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const canWrite = hasPermission(PERMISSIONS.SETTINGS_WRITE);

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [jsonText, setJsonText] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);

  // Playtime Reset Password Form State
  const [newResetPwd, setNewResetPwd] = useState('');
  const [confirmResetPwd, setConfirmResetPwd] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [pwdFeedback, setPwdFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  // Playtime Reset Modal State
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetFeedback, setResetFeedback] = useState<string | null>(null);

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: async () => (await apiFetch<SettingRow[]>('/settings')).data,
  });

  const resetConfigQuery = useQuery({
    queryKey: ['playtime', 'reset-config'],
    queryFn: async () => (await apiFetch<PlaytimeResetConfigResponse>('/playtime/reset-config')).data,
  });

  const gangsQuery = useQuery({
    queryKey: ['gangs', 'settings-reset-select'],
    queryFn: async () =>
      (await apiFetch<Array<{ id: string; gangKey: string; label: string }>>('/gangs')).data,
  });

  const saveMutation = useMutation({
    mutationFn: async (p: { key: string; valueJson: unknown }) =>
      apiFetch('/settings', { method: 'PUT', body: JSON.stringify(p) }),
    onSuccess: () => {
      setEditingKey(null);
      setParseError(null);
      void qc.invalidateQueries({ queryKey: ['settings'] });
    },
  });

  const updateResetPasswordMutation = useMutation({
    mutationFn: async (passwordValue: string) =>
      apiFetch('/playtime/reset-password', {
        method: 'PUT',
        body: JSON.stringify({ newPassword: passwordValue }),
      }),
    onSuccess: () => {
      setNewResetPwd('');
      setConfirmResetPwd('');
      setPwdFeedback({
        tone: 'ok',
        text: 'Password Reset Playtime berhasil diperbarui dan langsung aktif.',
      });
      void qc.invalidateQueries({ queryKey: ['playtime', 'reset-config'] });
    },
    onError: (err) => {
      setPwdFeedback({
        tone: 'err',
        text: err instanceof ApiClientError ? err.message : 'Gagal memperbarui password reset.',
      });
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

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (newResetPwd.length < 6) {
      setPwdFeedback({ tone: 'err', text: 'Password reset minimal 6 karakter.' });
      return;
    }
    if (newResetPwd !== confirmResetPwd) {
      setPwdFeedback({ tone: 'err', text: 'Konfirmasi password tidak cocok.' });
      return;
    }
    setPwdFeedback(null);
    updateResetPasswordMutation.mutate(newResetPwd);
  };

  const handleResetSuccess = (res: PlaytimeResetResult) => {
    setResetFeedback(
      `Playtime ${res.periodLabel} untuk ${res.gangLabel} berhasil direset pada ${formatWibDateTime(res.resetAt)}.`
    );
    void resetConfigQuery.refetch();
  };

  const resetCfg = resetConfigQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="System Settings"
        description="Konfigurasi global timezone WIB, password proteksi reset playtime, target absensi, dan kebijakan retensi data."
      />

      {/* Playtime Reset & Security Password Management */}
      <Panel className="overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-red-600/30 bg-red-600/12 text-[var(--accent-primary)]">
              <Key size={17} weight="fill" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Reset Playtime & Password Keamanan
                </h2>
                {resetCfg && (
                  <StatusBadge tone={resetCfg.password.isDefault ? 'warning' : 'present'}>
                    {resetCfg.password.source === 'database'
                      ? 'Password Kustom Aktif'
                      : resetCfg.password.source === 'env'
                        ? 'Aktif dari .env'
                        : 'Masih Password Default'}
                  </StatusBadge>
                )}
              </div>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Atur password yang wajib dimasukkan saat mereset playtime Perminggu, Perbulan, atau All Time di halaman web.
              </p>
            </div>
          </div>

          {canWrite && (
            <Button size="sm" variant="secondary" onClick={() => setResetModalOpen(true)}>
              <LockKey size={15} />
              Reset Playtime Sekarang
            </Button>
          )}
        </div>

        <div className="space-y-5 p-5">
          {resetFeedback && (
            <div className="flex items-center justify-between gap-3 rounded-md border border-emerald-600/30 bg-emerald-600/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
              <div className="flex items-center gap-2">
                <CheckCircle size={15} weight="fill" className="shrink-0" />
                <span>{resetFeedback}</span>
              </div>
              <button
                type="button"
                onClick={() => setResetFeedback(null)}
                className="font-medium opacity-75 hover:opacity-100 cursor-pointer"
              >
                Tutup
              </button>
            </div>
          )}

          {/* Active Watermarks Strip */}
          {resetCfg && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                <div className="text-xs text-[var(--text-secondary)]">Reset Mingguan Terakhir (Global)</div>
                <div className="mt-1 font-mono text-xs font-medium text-[var(--text-primary)] tabular-nums">
                  {resetCfg.globalWatermarks.weeklyResetAt
                    ? formatWibDateTime(resetCfg.globalWatermarks.weeklyResetAt)
                    : 'Belum pernah direset'}
                </div>
              </div>
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                <div className="text-xs text-[var(--text-secondary)]">Reset Bulanan Terakhir (Global)</div>
                <div className="mt-1 font-mono text-xs font-medium text-[var(--text-primary)] tabular-nums">
                  {resetCfg.globalWatermarks.monthlyResetAt
                    ? formatWibDateTime(resetCfg.globalWatermarks.monthlyResetAt)
                    : 'Belum pernah direset'}
                </div>
              </div>
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                <div className="text-xs text-[var(--text-secondary)]">Reset All Time Terakhir (Global)</div>
                <div className="mt-1 font-mono text-xs font-medium text-[var(--text-primary)] tabular-nums">
                  {resetCfg.globalWatermarks.allTimeResetAt
                    ? formatWibDateTime(resetCfg.globalWatermarks.allTimeResetAt)
                    : 'Belum pernah direset'}
                </div>
              </div>
            </div>
          )}

          {/* Change Reset Password Form */}
          {canWrite && (
            <form
              onSubmit={handlePasswordSubmit}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                    Ubah Password Reset Playtime
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Disimpan terenkripsi (scrypt) di database.{' '}
                    {resetCfg?.password.updatedAt
                      ? `Terakhir diubah: ${formatWibDateTime(resetCfg.password.updatedAt)}.`
                      : 'Disarankan mengganti password default sebelum dibagikan ke staff.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPwd((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {showPwd ? <EyeSlash size={15} /> : <Eye size={15} />}
                  <span>{showPwd ? 'Sembunyikan' : 'Tampilkan'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
                <div className="flex flex-col gap-1.5 md:col-span-5">
                  <label htmlFor="new-reset-pwd" className="text-xs font-medium text-[var(--text-primary)]">
                    Password Reset Baru
                  </label>
                  <input
                    id="new-reset-pwd"
                    type={showPwd ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Minimal 6 karakter..."
                    value={newResetPwd}
                    onChange={(e) => setNewResetPwd(e.target.value)}
                    required
                    minLength={6}
                    className="h-9 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 focus:border-[var(--accent-primary)] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1.5 md:col-span-5">
                  <label htmlFor="confirm-reset-pwd" className="text-xs font-medium text-[var(--text-primary)]">
                    Konfirmasi Password Baru
                  </label>
                  <input
                    id="confirm-reset-pwd"
                    type={showPwd ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Ketik ulang password baru..."
                    value={confirmResetPwd}
                    onChange={(e) => setConfirmResetPwd(e.target.value)}
                    required
                    minLength={6}
                    className="h-9 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 focus:border-[var(--accent-primary)] focus:outline-none"
                  />
                </div>

                <div className="md:col-span-2">
                  <Button
                    type="submit"
                    size="md"
                    className="w-full"
                    disabled={updateResetPasswordMutation.isPending}
                  >
                    {updateResetPasswordMutation.isPending ? 'Menyimpan...' : 'Simpan'}
                  </Button>
                </div>
              </div>

              {pwdFeedback && (
                <div
                  className={`flex items-center gap-2 text-xs ${
                    pwdFeedback.tone === 'ok'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {pwdFeedback.tone === 'ok' ? (
                    <CheckCircle size={15} weight="fill" />
                  ) : (
                    <WarningCircle size={15} />
                  )}
                  <span>{pwdFeedback.text}</span>
                </div>
              )}
            </form>
          )}

          {/* Reset History Log */}
          <div>
            <h3 className="mb-2 text-xs font-semibold text-[var(--text-primary)]">
              Riwayat Reset Playtime Terbaru
            </h3>
            {resetConfigQuery.isLoading ? (
              <TableSkeleton rows={3} cols={5} />
            ) : !resetCfg || resetCfg.recentHistory.length === 0 ? (
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                <EmptyState
                  title="Belum ada riwayat reset playtime"
                  description="Setiap reset playtime Perminggu, Perbulan, atau All Time akan tercatat di sini dan di Audit Logs."
                />
              </div>
            ) : (
              <div className="overflow-x-auto rounded-md border border-[var(--border-subtle)]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 text-[var(--text-secondary)]">
                    <tr>
                      <th className="px-3.5 py-2.5 font-medium">Waktu (WIB)</th>
                      <th className="px-3.5 py-2.5 font-medium">Periode</th>
                      <th className="px-3.5 py-2.5 font-medium">Target Gang</th>
                      <th className="px-3.5 py-2.5 font-medium">Pelaku</th>
                      <th className="px-3.5 py-2.5 font-medium">Alasan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {resetCfg.recentHistory.map((item) => (
                      <tr key={item.id}>
                        <td className="px-3.5 py-2.5 font-mono text-[var(--text-secondary)] tabular-nums">
                          {formatWibDateTime(item.resetAt)}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <StatusBadge tone={item.period === 'all_time' ? 'critical' : 'warning'}>
                            {PERIOD_BADGE[item.period]}
                          </StatusBadge>
                        </td>
                        <td className="px-3.5 py-2.5 font-medium text-[var(--text-primary)]">
                          {item.gangLabel}
                        </td>
                        <td className="px-3.5 py-2.5 text-[var(--text-secondary)]">
                          {item.actorName}
                        </td>
                        <td className="px-3.5 py-2.5 text-[var(--text-secondary)]">
                          {item.reason || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </Panel>

      {/* Raw Global System Settings */}
      {settingsQuery.error ? (
        <ErrorState message={(settingsQuery.error as Error).message} onRetry={() => void settingsQuery.refetch()} />
      ) : settingsQuery.isLoading ? (
        <Panel><TableSkeleton rows={5} cols={3} /></Panel>
      ) : (
        <div className="space-y-4">
          {settingsQuery.data
            ?.filter((s) => s.key !== 'playtime.reset_watermarks')
            .map((s) => (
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

      {canWrite && (
        <PlaytimeResetModal
          open={resetModalOpen}
          onClose={() => setResetModalOpen(false)}
          gangs={gangsQuery.data ?? []}
          scopeMode="gangId"
          onSuccess={handleResetSuccess}
        />
      )}
    </div>
  );
}
