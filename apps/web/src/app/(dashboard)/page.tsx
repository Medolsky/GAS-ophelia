'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle, LockKey, PlugsConnected } from '@phosphor-icons/react';
import { formatDuration, formatWibDateTime, PERMISSIONS } from '@gas/shared';
import { apiFetch } from '@/lib/api';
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
  statusToTone,
  TableSkeleton,
} from '@/components/ui/primitives';

interface OverviewResponse {
  todayWib: string;
  attendanceWindow?: {
    startHour: number;
    endHour: number;
    label: string;
    isActiveNow: boolean;
  };
  kpis: {
    totalGangs: number;
    totalMembers: number;
    onlineMembers: number;
    offlineMembers: number;
    totalPlaytimeTodaySec: number;
    totalPlaytimeWeekSec: number;
    totalPlaytimeMonthSec: number;
    avgMonthlyPlaytimePerGangSec?: number;
    monthlyTargetHoursPerGang?: number;
    attendanceRate: number;
  };
  mostActiveGang: { id: string; label: string; weeklyPlaytimeSec: number; onlineCount: number; memberCount: number } | null;
  leastActiveGang: { id: string; label: string; weeklyPlaytimeSec: number; onlineCount: number; memberCount: number } | null;
  gangHealthMatrix: Array<{
    id: string;
    gangKey: string;
    label: string;
    monitoringEnabled: boolean;
    memberCount: number;
    onlineCount: number;
    weeklyPlaytimeSec: number;
    monthlyPlaytimeSec?: number;
    monthlyTargetHours?: number;
  }>;
  recentActivities: Array<{
    id: string;
    playerId: string;
    characterName: string;
    citizenId: string;
    gangId: string;
    gangLabel: string;
    gradeName: string;
    status: string;
    loginAt: string;
    logoutAt: string | null;
    durationSec: number;
  }>;
  bridges: Array<{
    serverId: string;
    serverSlug: string;
    serverName: string;
    status: string;
    bridgeVersion: string;
    onlinePlayerCount: number;
    queueDepth: number;
    lastHeartbeatAt: string | null;
  }>;
}

export default function OverviewPage() {
  const { hasPermission } = useAuth();
  const canResetPlaytime = hasPermission(PERMISSIONS.SETTINGS_WRITE);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['dashboard', 'overview'],
    queryFn: async () => (await apiFetch<OverviewResponse>('/dashboard/overview')).data,
    refetchInterval: 30_000,
  });

  const handleResetSuccess = (res: PlaytimeResetResult) => {
    setResetNotice(
      `Playtime ${res.periodLabel} untuk ${res.gangLabel} berhasil direset pada ${formatWibDateTime(res.resetAt)}.`
    );
    void refetch();
  };

  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Operational Overview" description="Ringkasan real-time aktivitas seluruh gang." />
        <ErrorState message={(error as Error).message} onRetry={() => void refetch()} />
      </div>
    );
  }

  const k = data?.kpis;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operational Overview"
        description={
          data
            ? `Kalender WIB: ${data.todayWib} · Data otomatis dari FiveM Qbox Bridge.`
            : 'Memuat data operasional real-time...'
        }
        actions={
          <div className="flex items-center gap-2">
            {data?.bridges.map((b) => (
              <StatusBadge key={b.serverId} tone={statusToTone(b.status)} liveDot={b.status === 'ONLINE'}>
                <PlugsConnected size={13} />
                {b.serverSlug}: {b.status}
              </StatusBadge>
            ))}
            {canResetPlaytime && (
              <Button variant="secondary" size="sm" onClick={() => setResetModalOpen(true)}>
                <LockKey size={14} />
                Reset Playtime
              </Button>
            )}
            <Link href="/attendance">
              <Button variant="secondary" size="sm">
                Buka Absensi
                <ArrowRight size={14} />
              </Button>
            </Link>
          </div>
        }
      />

      {resetNotice && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-600/30 bg-emerald-600/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle size={16} weight="fill" className="shrink-0" />
            <span>{resetNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setResetNotice(null)}
            className="font-medium opacity-75 hover:opacity-100 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Unified Horizontal Operational Strip (not 4 identical cliché cards) */}
      <Panel className="grid grid-cols-2 divide-y divide-[var(--border-subtle)] md:grid-cols-4 md:divide-x md:divide-y-0">
        <div className="p-4">
          <div className="text-xs text-[var(--text-secondary)]">Anggota Online / Total</div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-2xl font-semibold text-emerald-500">
              {isLoading ? '—' : k?.onlineMembers ?? 0}
            </span>
            <span className="text-sm text-[var(--text-secondary)]">
              / {isLoading ? '—' : k?.totalMembers ?? 0} ({k?.totalGangs ?? 0} gang)
            </span>
          </div>
          <div className="mt-1 text-xs text-[var(--text-secondary)]">
            Offline: {k?.offlineMembers ?? 0} anggota
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-[var(--text-secondary)]">Attendance Rate Hari Ini</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {isLoading ? '—' : `${k?.attendanceRate ?? 0}%`}
          </div>
          <div className="mt-1 text-xs text-[var(--text-secondary)]">
            Jam absensi {data?.attendanceWindow?.label ?? '19:00 – 02:00 WIB'}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-[var(--text-secondary)]">Playtime Hari Ini / Minggu Ini</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {isLoading ? '—' : formatDuration(k?.totalPlaytimeTodaySec ?? 0)}
          </div>
          <div className="mt-1 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
            Minggu ini: {formatDuration(k?.totalPlaytimeWeekSec ?? 0)}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-[var(--text-secondary)]">Akumulasi Bulan Berjalan</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {isLoading ? '—' : formatDuration(k?.totalPlaytimeMonthSec ?? 0)}
          </div>
          <div className="mt-1 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
            AVG/gang: {formatDuration(k?.avgMonthlyPlaytimePerGangSec ?? 0)} / {(k?.monthlyTargetHoursPerGang ?? 1200).toLocaleString('id-ID')}j
          </div>
        </div>
      </Panel>

      {/* Asymmetric Split: Left 7 cols Gang Health Matrix, Right 5 cols Live Session Stream & Extremes */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Panel className="lg:col-span-7">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3.5">
            <div>
              <h2 className="text-sm font-semibold">Kesehatan Aktivitas per Gang (Minggu Ini)</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Diurutkan dari total playtime mingguan tertinggi.
              </p>
            </div>
            <Link href="/gangs" className="text-xs font-medium text-[var(--accent-primary)] hover:underline">
              Kelola Gang
            </Link>
          </div>

          {isLoading ? (
            <TableSkeleton rows={5} cols={4} />
          ) : !data || data.gangHealthMatrix.length === 0 ? (
            <EmptyState
              title="Belum ada gang terdaftar"
              description="Tambahkan gang pada menu Gang Management menggunakan internal gang key dari Qbox (mis. ballas, families) agar bridge mulai merekam kehadiran."
              action={
                <Link href="/gangs">
                  <Button size="sm">Tambah Gang Pertama</Button>
                </Link>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-xs text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Gang</th>
                    <th className="px-4 py-2.5 font-medium">Online / Anggota</th>
                    <th className="px-4 py-2.5 font-medium">Minggu Ini</th>
                    <th className="px-4 py-2.5 font-medium">Bulan Ini / Target</th>
                    <th className="px-4 py-2.5 font-medium">Monitoring</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {data.gangHealthMatrix.map((g) => (
                    <tr key={g.id} className="hover:bg-[var(--bg-elevated)]/40">
                      <td className="px-4 py-3">
                        <Link href={`/gangs/${g.id}`} className="font-medium hover:text-[var(--accent-primary)]">
                          {g.label}
                        </Link>
                        <div className="font-mono text-xs text-[var(--text-secondary)]">{g.gangKey}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">
                        <span className="text-emerald-500">{g.onlineCount}</span> / {g.memberCount}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">
                        {formatDuration(g.weeklyPlaytimeSec)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">
                        {formatDuration(g.monthlyPlaytimeSec ?? 0)}{' '}
                        <span className="text-[var(--text-secondary)]">
                          / {(g.monthlyTargetHours ?? 1200).toLocaleString('id-ID')}j
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={g.monitoringEnabled ? 'present' : 'neutral'}>
                          {g.monitoringEnabled ? 'Aktif' : 'Nonaktif'}
                        </StatusBadge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <div className="flex flex-col gap-6 lg:col-span-5">
          {/* Most vs Least Active Gang Comparison */}
          <Panel className="p-4">
            <h2 className="text-sm font-semibold">Perbandingan Aktivitas Ekstrem</h2>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                <div className="text-xs text-[var(--text-secondary)]">Gang Paling Aktif</div>
                <div className="mt-1 text-sm font-semibold text-emerald-500">
                  {data?.mostActiveGang?.label ?? '—'}
                </div>
                <div className="mt-0.5 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                  {data?.mostActiveGang ? formatDuration(data.mostActiveGang.weeklyPlaytimeSec) : 'Belum ada sesi'}
                </div>
              </div>
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                <div className="text-xs text-[var(--text-secondary)]">Gang Paling Pasif</div>
                <div className="mt-1 text-sm font-semibold text-amber-500">
                  {data?.leastActiveGang?.label ?? '—'}
                </div>
                <div className="mt-0.5 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                  {data?.leastActiveGang ? formatDuration(data.leastActiveGang.weeklyPlaytimeSec) : 'Belum ada pembanding'}
                </div>
              </div>
            </div>
          </Panel>

          {/* Real Recent Activities */}
          <Panel>
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
              <h2 className="text-sm font-semibold">Aktivitas Sesi Terbaru</h2>
              <Link href="/sessions" className="text-xs text-[var(--accent-primary)] hover:underline">
                Semua Sesi
              </Link>
            </div>
            {isLoading ? (
              <TableSkeleton rows={5} cols={3} />
            ) : !data || data.recentActivities.length === 0 ? (
              <EmptyState
                title="Belum ada aktivitas sesi"
                description="Sesi akan muncul secara real-time segera setelah anggota gang masuk ke server FiveM yang terhubung dengan gas_bridge."
              />
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {data.recentActivities.map((act) => (
                  <div key={act.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                    <div className="min-w-0">
                      <Link
                        href={`/members/${act.playerId}`}
                        className="block truncate font-medium text-[var(--text-primary)] hover:text-[var(--accent-primary)]"
                      >
                        {act.characterName}
                      </Link>
                      <div className="truncate text-[var(--text-secondary)]">
                        {act.gangLabel} · {act.gradeName} · {formatWibDateTime(act.loginAt)}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <StatusBadge tone={statusToTone(act.status)} liveDot={act.status === 'ACTIVE'}>
                        {act.status}
                      </StatusBadge>
                      <div className="mt-1 font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                        {formatDuration(act.durationSec)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
      {canResetPlaytime && (
        <PlaytimeResetModal
          open={resetModalOpen}
          onClose={() => setResetModalOpen(false)}
          gangs={
            data?.gangHealthMatrix.map((g) => ({
              id: g.id,
              gangKey: g.gangKey,
              label: g.label,
            })) ?? []
          }
          scopeMode="gangId"
          onSuccess={handleResetSuccess}
        />
      )}
    </div>
  );
}
