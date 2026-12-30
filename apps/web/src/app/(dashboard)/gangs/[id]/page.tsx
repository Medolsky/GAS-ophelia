'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, LockKey, PaperPlaneTilt } from '@phosphor-icons/react';
import { formatDuration, formatWibDateTime, PERMISSIONS } from '@gas/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/components/providers';
import {
  PlaytimeResetModal,
  type PlaytimeResetResult,
} from '@/components/playtime/playtime-reset-modal';
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Panel,
  StatusBadge,
  statusToTone,
  TableSkeleton,
} from '@/components/ui/primitives';

interface GangDetailData {
  id: string;
  gangKey: string;
  label: string;
  discordChannelId: string | null;
  discordRoleId: string | null;
  discordRosterMessageId: string | null;
  monitoringEnabled: boolean;
  isArchived: boolean;
  memberCount: number;
  onlineCount: number;
  last14DaysPlaytimeSec: number;
  last14DaysAttendanceRate: number;
  effectiveRule: {
    minDailyMinutes: number;
    weeklyTargetMinutes: number;
    monthlyTargetMinutes: number;
    requiredDaysPerWeek: number;
    activeWeekdays: number[];
    inactivityWarningDays: number;
    inactivityInactiveDays: number;
    inactivityCriticalDays: number;
  };
  recentSessions: Array<{
    id: string;
    player: { id: string; citizenId: string; characterName: string };
    gradeName: string;
    loginAt: string;
    logoutAt: string | null;
    durationSec: number;
    status: string;
  }>;
}

interface GangMemberRow {
  playerId: string;
  citizenId: string;
  characterName: string;
  gradeName: string;
  isOnline: boolean;
  joinedAt: string;
  todayPlaytimeSec: number;
  weeklyPlaytimeSec: number;
  monthlyPlaytimeSec?: number;
  totalPlaytimeSec: number;
}

export default function GangDetailPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const canWrite = hasPermission(PERMISSIONS.GANGS_WRITE);
  const canDiscord = canWrite || hasPermission(PERMISSIONS.DISCORD_MANAGE);
  const canResetPlaytime = hasPermission(PERMISSIONS.SETTINGS_WRITE);

  const detailQuery = useQuery({
    queryKey: ['gangs', id],
    queryFn: async () => (await apiFetch<GangDetailData>(`/gangs/${id}`)).data,
  });

  const membersQuery = useQuery({
    queryKey: ['gangs', id, 'members'],
    queryFn: async () => (await apiFetch<GangMemberRow[]>(`/gangs/${id}/members`)).data,
  });

  const [discordForm, setDiscordForm] = useState({
    discordChannelId: '',
    discordRoleId: '',
  });
  const [discordNotice, setDiscordNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const [ruleForm, setRuleForm] = useState({
    minDailyMinutes: 30,
    weeklyTargetMinutes: 600,
    monthlyTargetMinutes: 72000,
    requiredDaysPerWeek: 5,
    inactivityWarningDays: 3,
    inactivityInactiveDays: 7,
    inactivityCriticalDays: 14,
  });
  const [savedNotice, setSavedNotice] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);

  useEffect(() => {
    if (detailQuery.data) {
      setDiscordForm({
        discordChannelId: detailQuery.data.discordChannelId ?? '',
        discordRoleId: detailQuery.data.discordRoleId ?? '',
      });
    }
    if (detailQuery.data?.effectiveRule) {
      const r = detailQuery.data.effectiveRule;
      setRuleForm({
        minDailyMinutes: r.minDailyMinutes,
        weeklyTargetMinutes: r.weeklyTargetMinutes,
        monthlyTargetMinutes: r.monthlyTargetMinutes,
        requiredDaysPerWeek: r.requiredDaysPerWeek,
        inactivityWarningDays: r.inactivityWarningDays,
        inactivityInactiveDays: r.inactivityInactiveDays,
        inactivityCriticalDays: r.inactivityCriticalDays,
      });
    }
  }, [detailQuery.data]);

  const saveDiscordMutation = useMutation({
    mutationFn: async () =>
      apiFetch(`/gangs/${id}/discord`, {
        method: 'PATCH',
        body: JSON.stringify({
          discordChannelId: discordForm.discordChannelId.trim() || null,
          discordRoleId: discordForm.discordRoleId.trim() || null,
        }),
      }),
    onSuccess: () => {
      setDiscordNotice({ tone: 'ok', text: 'Room Chat Discord gang tersimpan.' });
      qc.invalidateQueries({ queryKey: ['gangs', id] });
    },
    onError: (err) =>
      setDiscordNotice({
        tone: 'err',
        text: err instanceof ApiClientError ? err.message : 'Gagal menyimpan Room Chat Discord.',
      }),
  });

  const pushRosterMutation = useMutation({
    mutationFn: async () =>
      apiFetch<{ queued: boolean; channelId?: string }>(`/gangs/${id}/discord-roster`, {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setDiscordNotice({
        tone: 'ok',
        text: `Roster & playtime dikirim ke room ${res.data.channelId ?? discordForm.discordChannelId}. Board akan diperbarui otomatis tanpa spam.`,
      });
    },
    onError: (err) =>
      setDiscordNotice({
        tone: 'err',
        text: err instanceof ApiClientError ? err.message : 'Gagal mengirim roster board ke room ini.',
      }),
  });

  const updateRuleMutation = useMutation({
    mutationFn: async () =>
      apiFetch(`/gangs/${id}/rules`, {
        method: 'PUT',
        body: JSON.stringify({ ...ruleForm, activeWeekdays: [1, 2, 3, 4, 5, 6, 7] }),
      }),
    onSuccess: () => {
      setSavedNotice(true);
      qc.invalidateQueries({ queryKey: ['gangs', id] });
      setTimeout(() => setSavedNotice(false), 3000);
    },
  });

  if (detailQuery.error) {
    return <ErrorState message={(detailQuery.error as Error).message} onRetry={() => void detailQuery.refetch()} />;
  }

  const g = detailQuery.data;

  return (
    <div className="space-y-6">
      <Link href="/gangs" className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
        <ArrowLeft size={14} /> Kembali ke Gang Management
      </Link>

      <PageHeader
        title={g ? g.label : 'Memuat detail gang...'}
        description={g ? `Internal Key: ${g.gangKey} · ${g.onlineCount} online dari ${g.memberCount} pemegang kunci gang.` : undefined}
        actions={
          g && (
            <div className="flex flex-wrap items-center gap-2">
              {canResetPlaytime && (
                <Button variant="secondary" size="sm" onClick={() => setResetModalOpen(true)}>
                  <LockKey size={14} />
                  Reset Playtime Gang
                </Button>
              )}
              <StatusBadge tone={g.monitoringEnabled ? 'present' : 'warning'}>
                {g.monitoringEnabled ? 'Monitoring Aktif' : 'Monitoring Nonaktif'}
              </StatusBadge>
            </div>
          )
        }
      />

      {g && (
        <Panel className="grid grid-cols-2 divide-y divide-[var(--border-subtle)] md:grid-cols-4 md:divide-x md:divide-y-0">
          <div className="p-4">
            <div className="text-xs text-[var(--text-secondary)]">Anggota Online / Total</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              <span className="text-emerald-600 dark:text-emerald-400">{g.onlineCount}</span> / {g.memberCount}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-[var(--text-secondary)]">Playtime 14 Hari</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              {formatDuration(g.last14DaysPlaytimeSec)}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-[var(--text-secondary)]">Attendance Rate (14 Hari)</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              {g.last14DaysAttendanceRate}%
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-[var(--text-secondary)]">Target Bulanan / Min Hadir</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              {Math.round(g.effectiveRule.monthlyTargetMinutes / 60).toLocaleString('id-ID')}j / {g.effectiveRule.minDailyMinutes}m
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
              Absensi 19:00 – 02:00 WIB
            </div>
          </div>
        </Panel>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Members Table */}
        <Panel className="lg:col-span-7">
          <div className="border-b border-[var(--border-subtle)] px-4 py-3">
            <h2 className="text-sm font-semibold">Semua Pemegang Kunci Gang & Playtime</h2>
          </div>
          {membersQuery.isLoading ? (
            <TableSkeleton rows={5} cols={6} />
          ) : !membersQuery.data || membersQuery.data.length === 0 ? (
            <EmptyState
              title="Belum ada anggota terdeteksi"
              description="Anggota akan muncul otomatis dari Qbox GetGroupMembers atau saat karakter login di FiveM."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-xs text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-2.5">Karakter</th>
                    <th className="px-4 py-2.5">Pangkat</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Hari Ini</th>
                    <th className="px-4 py-2.5">Minggu Ini</th>
                    <th className="px-4 py-2.5">Bulan Ini</th>
                    <th className="px-4 py-2.5">All Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {membersQuery.data.map((m) => (
                    <tr key={m.playerId}>
                      <td className="px-4 py-2.5">
                        <Link href={`/members/${m.playerId}`} className="font-medium hover:text-[var(--accent-primary)]">
                          {m.characterName}
                        </Link>
                        <div className="font-mono text-xs text-[var(--text-secondary)]">{m.citizenId}</div>
                      </td>
                      <td className="px-4 py-2.5 text-xs">{m.gradeName}</td>
                      <td className="px-4 py-2.5">
                        <StatusBadge tone={m.isOnline ? 'present' : 'neutral'} liveDot={m.isOnline}>
                          {m.isOnline ? 'Online' : 'Offline'}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs tabular-nums">
                        {formatDuration(m.todayPlaytimeSec)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs tabular-nums">
                        {formatDuration(m.weeklyPlaytimeSec)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs tabular-nums">
                        {formatDuration(m.monthlyPlaytimeSec ?? 0)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs font-medium tabular-nums">
                        {formatDuration(m.totalPlaytimeSec)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <div className="space-y-6 lg:col-span-5">
          {/* Per-Gang Discord Room Chat Panel */}
          <Panel className="p-4">
            <h2 className="text-sm font-semibold">Room Chat Discord Gang Ini</h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Bot memperbarui satu board nama & playtime di channel ini secara otomatis setiap 3 jam (00:00, 03:00, 06:00, 09:00, 12:00, 15:00, 18:00, 21:00 WIB).
            </p>
            <form
              className="mt-4 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                saveDiscordMutation.mutate();
              }}
            >
              <Input
                label="Discord Channel ID (Room Chat Gang)"
                placeholder="Klik kanan channel Discord -> Copy Channel ID"
                value={discordForm.discordChannelId}
                onChange={(e) => setDiscordForm({ ...discordForm, discordChannelId: e.target.value })}
                disabled={!canDiscord}
              />
              <Input
                label="Discord Role ID (Opsional)"
                placeholder="123456789012345678"
                value={discordForm.discordRoleId}
                onChange={(e) => setDiscordForm({ ...discordForm, discordRoleId: e.target.value })}
                disabled={!canDiscord}
              />
              {discordNotice && (
                <p
                  className={`text-xs ${
                    discordNotice.tone === 'ok'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-500'
                  }`}
                >
                  {discordNotice.text}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {canDiscord && (
                  <Button type="submit" size="sm" disabled={saveDiscordMutation.isPending}>
                    {saveDiscordMutation.isPending ? 'Menyimpan...' : 'Simpan Room Chat'}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!g?.discordChannelId || pushRosterMutation.isPending}
                  onClick={() => pushRosterMutation.mutate()}
                >
                  <PaperPlaneTilt size={14} />
                  {pushRosterMutation.isPending ? 'Mengirim...' : 'Kirim / Refresh Board'}
                </Button>
              </div>
            </form>
          </Panel>

          {/* Attendance Rule Override Panel */}
          <Panel className="p-4">
            <h2 className="text-sm font-semibold">Target Absensi & Ambang Inaktivitas Gang</h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Override aturan khusus gang ini. Perubahan otomatis menghitung ulang 7 hari terakhir.
            </p>
            <form
              className="mt-4 grid grid-cols-2 gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                updateRuleMutation.mutate();
              }}
            >
              <Input
                label="Min Hadir (Menit)"
                type="number"
                value={ruleForm.minDailyMinutes}
                onChange={(e) => setRuleForm({ ...ruleForm, minDailyMinutes: Number(e.target.value) })}
                disabled={!canWrite}
              />
              <Input
                label="Hari Wajib / Minggu"
                type="number"
                min={1}
                max={7}
                value={ruleForm.requiredDaysPerWeek}
                onChange={(e) => setRuleForm({ ...ruleForm, requiredDaysPerWeek: Number(e.target.value) })}
                disabled={!canWrite}
              />
              <Input
                label="Target Mingguan (Menit)"
                type="number"
                value={ruleForm.weeklyTargetMinutes}
                onChange={(e) => setRuleForm({ ...ruleForm, weeklyTargetMinutes: Number(e.target.value) })}
                disabled={!canWrite}
              />
              <Input
                label="Target Bulanan Gang (Menit)"
                type="number"
                helper={`= ${(Math.round((ruleForm.monthlyTargetMinutes / 60) * 10) / 10).toLocaleString('id-ID')} jam / bulan (default 1.200 jam)`}
                value={ruleForm.monthlyTargetMinutes}
                onChange={(e) => setRuleForm({ ...ruleForm, monthlyTargetMinutes: Number(e.target.value) })}
                disabled={!canWrite}
              />
              <Input
                label="Warning (Hari)"
                type="number"
                value={ruleForm.inactivityWarningDays}
                onChange={(e) => setRuleForm({ ...ruleForm, inactivityWarningDays: Number(e.target.value) })}
                disabled={!canWrite}
              />
              <Input
                label="Inactive (Hari)"
                type="number"
                value={ruleForm.inactivityInactiveDays}
                onChange={(e) => setRuleForm({ ...ruleForm, inactivityInactiveDays: Number(e.target.value) })}
                disabled={!canWrite}
              />
              <Input
                label="Critical (Hari)"
                type="number"
                value={ruleForm.inactivityCriticalDays}
                onChange={(e) => setRuleForm({ ...ruleForm, inactivityCriticalDays: Number(e.target.value) })}
                disabled={!canWrite}
              />
              {canWrite && (
                <div className="col-span-2 flex items-center gap-3 pt-2">
                  <Button type="submit" disabled={updateRuleMutation.isPending}>
                    {updateRuleMutation.isPending ? 'Menyimpan...' : 'Simpan Target Gang'}
                  </Button>
                  {savedNotice && <span className="text-xs text-emerald-600 dark:text-emerald-400">Target tersimpan.</span>}
                </div>
              )}
            </form>
          </Panel>
        </div>
      </div>

      {/* Recent Gang Sessions */}
      <Panel>
        <div className="border-b border-[var(--border-subtle)] px-4 py-3">
          <h2 className="text-sm font-semibold">Riwayat Sesi Terbaru Gang</h2>
        </div>
        {!g || g.recentSessions.length === 0 ? (
          <EmptyState title="Belum ada riwayat sesi" description="Sesi yang direkam oleh bridge untuk gang ini akan tampil di sini." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-xs text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-2.5">Karakter</th>
                  <th className="px-4 py-2.5">Pangkat</th>
                  <th className="px-4 py-2.5">Login (WIB)</th>
                  <th className="px-4 py-2.5">Durasi</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {g.recentSessions.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-2.5 font-medium">{s.player.characterName}</td>
                    <td className="px-4 py-2.5 text-xs">{s.gradeName}</td>
                    <td className="px-4 py-2.5 font-mono text-xs tabular-nums">{formatWibDateTime(s.loginAt)}</td>
                    <td className="px-4 py-2.5 font-mono text-xs tabular-nums">{formatDuration(s.durationSec)}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge tone={statusToTone(s.status)}>{s.status}</StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {g && canResetPlaytime && (
        <PlaytimeResetModal
          open={resetModalOpen}
          onClose={() => setResetModalOpen(false)}
          gangs={[{ id: g.id, gangKey: g.gangKey, label: g.label }]}
          defaultScopeValue={g.id}
          scopeMode="gangId"
          onSuccess={(res: PlaytimeResetResult) => {
            setDiscordNotice({
              tone: 'ok',
              text: `Playtime ${res.periodLabel} untuk ${res.gangLabel} berhasil direset pada ${formatWibDateTime(res.resetAt)}.`,
            });
            void membersQuery.refetch();
            void detailQuery.refetch();
          }}
        />
      )}
    </div>
  );
}
