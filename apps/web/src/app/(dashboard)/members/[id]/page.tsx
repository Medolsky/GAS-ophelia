'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from '@phosphor-icons/react';
import { formatDuration, formatWibDateTime } from '@gas/shared';
import { apiFetch } from '@/lib/api';
import {
  EmptyState,
  ErrorState,
  PageHeader,
  Panel,
  StatusBadge,
  statusToTone,
  TableSkeleton,
} from '@/components/ui/primitives';

interface PlayerProfile {
  id: string;
  citizenId: string;
  characterName: string;
  identifiers: {
    steamHex: string | null;
    license: string | null;
    license2: string | null;
    discordId: string | null;
    fivemId: string | null;
  };
  gang: {
    current: { id: string; label: string; gangKey: string } | null;
    gradeName: string | null;
    joinDate: string | null;
    previousGang: string | null;
  };
  activity: {
    isOnline: boolean;
    firstSeenAt: string;
    lastSeenAt: string;
    totalPlaytimeSec: number;
    dailyPlaytimeSec: number;
    weeklyPlaytimeSec: number;
    monthlyPlaytimeSec: number;
    monthlyAttendanceRate: number;
    totalSessions: number;
  };
  memberships: Array<{
    id: string;
    gang: { id: string; label: string };
    gradeName: string;
    joinedAt: string;
    leftAt: string | null;
    isCurrent: boolean;
  }>;
  recentSessions: Array<{
    id: string;
    gang: { label: string };
    gradeName: string;
    loginAt: string;
    logoutAt: string | null;
    durationSec: number;
    status: string;
  }>;
  exemptions: Array<{
    id: string;
    gang: { label: string };
    startDate: string;
    endDate: string;
    reason: string;
    status: string;
  }>;
}

export default function MemberProfilePage() {
  const { id } = useParams<{ id: string }>();
  const [tab, setTab] = useState<'sessions' | 'memberships' | 'exemptions'>('sessions');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['players', id],
    queryFn: async () => (await apiFetch<PlayerProfile>(`/players/${id}`)).data,
  });

  if (error) {
    return <ErrorState message={(error as Error).message} onRetry={() => void refetch()} />;
  }

  return (
    <div className="space-y-6">
      <Link href="/members" className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
        <ArrowLeft size={14} /> Kembali ke Direktori Anggota
      </Link>

      <PageHeader
        title={data ? data.characterName : 'Memuat profil karakter...'}
        description={
          data
            ? `Citizen ID: ${data.citizenId} · ${data.gang.current?.label ?? 'Tanpa Gang'} (${data.gang.gradeName ?? '—'})`
            : undefined
        }
        actions={
          data && (
            <StatusBadge tone={data.activity.isOnline ? 'present' : 'neutral'} liveDot={data.activity.isOnline}>
              {data.activity.isOnline ? 'Online di Kota' : 'Offline'}
            </StatusBadge>
          )
        }
      />

      {isLoading || !data ? (
        <Panel><TableSkeleton rows={4} cols={4} /></Panel>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Identity & Gang Summary */}
            <Panel className="p-5 lg:col-span-5">
              <h2 className="text-sm font-semibold">Identitas Karakter & Keanggotaan</h2>
              <dl className="mt-4 space-y-2.5 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">Citizen ID</dt>
                  <dd className="font-mono">{data.citizenId}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">Gang Aktif</dt>
                  <dd className="font-medium">{data.gang.current?.label ?? '—'} ({data.gang.gradeName ?? '—'})</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">Gang Sebelumnya</dt>
                  <dd>{data.gang.previousGang ?? '—'}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">Discord ID (FiveM)</dt>
                  <dd className="font-mono">{data.identifiers.discordId ?? 'Tidak tersedia'}</dd>
                </div>
                {data.identifiers.steamHex && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-secondary)]">Steam Hex</dt>
                    <dd className="font-mono">{data.identifiers.steamHex}</dd>
                  </div>
                )}
                {data.identifiers.license && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--text-secondary)]">License</dt>
                    <dd className="truncate font-mono max-w-[220px]">{data.identifiers.license}</dd>
                  </div>
                )}
              </dl>
            </Panel>

            {/* Playtime Activity Strip */}
            <Panel className="grid grid-cols-2 divide-y divide-[var(--border-subtle)] lg:col-span-7 md:grid-cols-3 md:divide-x">
              <div className="p-4">
                <div className="text-xs text-[var(--text-secondary)]">Total Playtime</div>
                <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
                  {formatDuration(data.activity.totalPlaytimeSec)}
                </div>
                <div className="mt-1 text-xs text-[var(--text-secondary)]">{data.activity.totalSessions} sesi</div>
              </div>
              <div className="p-4">
                <div className="text-xs text-[var(--text-secondary)]">Hari Ini / Minggu</div>
                <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
                  {formatDuration(data.activity.dailyPlaytimeSec)}
                </div>
                <div className="mt-1 font-mono text-xs text-[var(--text-secondary)]">
                  Minggu: {formatDuration(data.activity.weeklyPlaytimeSec)}
                </div>
              </div>
              <div className="p-4">
                <div className="text-xs text-[var(--text-secondary)]">Bulan Ini / Rate</div>
                <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
                  {formatDuration(data.activity.monthlyPlaytimeSec)}
                </div>
                <div className="mt-1 font-mono text-xs text-emerald-500">
                  Rate: {data.activity.monthlyAttendanceRate}%
                </div>
              </div>
              <div className="col-span-2 p-4 md:col-span-3 flex flex-wrap justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span>First Seen: <strong className="font-mono text-[var(--text-primary)]">{formatWibDateTime(data.activity.firstSeenAt)}</strong></span>
                <span>Last Seen: <strong className="font-mono text-[var(--text-primary)]">{formatWibDateTime(data.activity.lastSeenAt)}</strong></span>
              </div>
            </Panel>
          </div>

          {/* Detail Tabs */}
          <Panel>
            <div className="flex gap-1 border-b border-[var(--border-subtle)] px-3 pt-2">
              {(
                [
                  ['sessions', 'Riwayat Sesi'],
                  ['memberships', 'Histori Perpindahan Gang'],
                  ['exemptions', 'Izin / Exemptions'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`border-b-2 px-3 py-2 text-xs font-medium cursor-pointer ${
                    tab === key
                      ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]'
                      : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === 'sessions' &&
              (data.recentSessions.length === 0 ? (
                <EmptyState title="Belum ada riwayat sesi" description="Sesi bermain karakter ini akan tampil di sini." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                      <tr>
                        <th className="px-4 py-2.5">Gang</th>
                        <th className="px-4 py-2.5">Login (WIB)</th>
                        <th className="px-4 py-2.5">Logout (WIB)</th>
                        <th className="px-4 py-2.5">Durasi</th>
                        <th className="px-4 py-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {data.recentSessions.map((s) => (
                        <tr key={s.id}>
                          <td className="px-4 py-2.5 text-xs">{s.gang.label} ({s.gradeName})</td>
                          <td className="px-4 py-2.5 font-mono text-xs tabular-nums">{formatWibDateTime(s.loginAt)}</td>
                          <td className="px-4 py-2.5 font-mono text-xs tabular-nums">{formatWibDateTime(s.logoutAt)}</td>
                          <td className="px-4 py-2.5 font-mono text-xs tabular-nums">{formatDuration(s.durationSec)}</td>
                          <td className="px-4 py-2.5"><StatusBadge tone={statusToTone(s.status)}>{s.status}</StatusBadge></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}

            {tab === 'memberships' &&
              (data.memberships.length === 0 ? (
                <EmptyState title="Belum ada histori keanggotaan" description="Catatan perpindahan gang akan disimpan otomatis." />
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {data.memberships.map((m) => (
                    <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                      <div>
                        <span className="font-medium text-[var(--text-primary)]">{m.gang.label}</span>
                        <span className="ml-2 text-[var(--text-secondary)]">Pangkat: {m.gradeName}</span>
                      </div>
                      <div className="flex items-center gap-3 font-mono text-[var(--text-secondary)]">
                        <span>Masuk: {formatWibDateTime(m.joinedAt)}</span>
                        <span>Keluar: {m.leftAt ? formatWibDateTime(m.leftAt) : 'Aktif'}</span>
                        {m.isCurrent && <StatusBadge tone="present">Aktif</StatusBadge>}
                      </div>
                    </div>
                  ))}
                </div>
              ))}

            {tab === 'exemptions' &&
              (data.exemptions.length === 0 ? (
                <EmptyState title="Tidak ada catatan izin" description="Pengecualian absensi yang diajukan atau disetujui akan muncul di sini." />
              ) : (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {data.exemptions.map((ex) => (
                    <div key={ex.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                      <div>
                        <div className="font-medium">{ex.gang.label} · {ex.startDate.slice(0, 10)} s.d. {ex.endDate.slice(0, 10)}</div>
                        <div className="text-[var(--text-secondary)]">{ex.reason}</div>
                      </div>
                      <StatusBadge tone={statusToTone(ex.status)}>{ex.status}</StatusBadge>
                    </div>
                  ))}
                </div>
              ))}
          </Panel>
        </>
      )}
    </div>
  );
}
