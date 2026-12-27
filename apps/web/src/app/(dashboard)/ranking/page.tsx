'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { formatDuration, toWibDateString } from '@gas/shared';
import { apiFetch, buildQueryString } from '@/lib/api';
import { EmptyState, ErrorState, Input, PageHeader, Panel, Select, TableSkeleton } from '@/components/ui/primitives';

interface RankingResponse {
  period: string;
  metric: string;
  range: { startDate: string; endDate: string };
  members: Array<{
    rank: number;
    playerId: string;
    citizenId: string;
    characterName: string;
    gangLabel: string;
    gradeName: string;
    totalPlaytimeSec: number;
    presentDays: number;
    attendanceRate: number;
    consistencyScore: number;
  }>;
  gangs: Array<{
    rank: number;
    gangId: string;
    gangLabel: string;
    totalPlaytimeSec: number;
    activeMembers: number;
    avgAttendanceRate: number;
  }>;
}

export default function RankingPage() {
  const today = toWibDateString(new Date());
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [date, setDate] = useState(today);
  const [metric, setMetric] = useState<'total_playtime' | 'attendance_rate' | 'attendance_days' | 'consistency'>('total_playtime');
  const [gangId, setGangId] = useState('');

  const gangsQuery = useQuery({
    queryKey: ['gangs', 'ranking-select'],
    queryFn: async () => (await apiFetch<Array<{ id: string; label: string }>>('/gangs')).data,
  });

  const rankingQuery = useQuery({
    queryKey: ['ranking', { period, date, metric, gangId }],
    queryFn: async () =>
      (await apiFetch<RankingResponse>(
        `/ranking${buildQueryString({ period, date, metric, gangId })}`
      )).data,
  });

  const data = rankingQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Ranking & Leaderboard"
        description={
          data
            ? `Terisolasi ketat pada periode WIB ${data.range.startDate} s.d. ${data.range.endDate}.`
            : 'Peringkat anggota dan gang terisolasi per periode.'
        }
      />

      <div className="flex flex-wrap items-end gap-3">
        <Select label="Periode" value={period} onChange={(e) => setPeriod(e.target.value as any)}>
          <option value="daily">Harian</option>
          <option value="weekly">Mingguan</option>
          <option value="monthly">Bulanan</option>
        </Select>
        <Input label="Tanggal Acuan (WIB)" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <Select label="Metrik Peringkat" value={metric} onChange={(e) => setMetric(e.target.value as any)}>
          <option value="total_playtime">Total Playtime</option>
          <option value="attendance_rate">Attendance Rate (%)</option>
          <option value="attendance_days">Jumlah Hari Hadir</option>
          <option value="consistency">Skor Konsistensi</option>
        </Select>
        <Select label="Scope Gang" value={gangId} onChange={(e) => setGangId(e.target.value)}>
          <option value="">Seluruh Kota</option>
          {gangsQuery.data?.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </Select>
      </div>

      {rankingQuery.error ? (
        <ErrorState message={(rankingQuery.error as Error).message} onRetry={() => void rankingQuery.refetch()} />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Panel className="lg:col-span-8">
            <div className="border-b border-[var(--border-subtle)] px-4 py-3">
              <h2 className="text-sm font-semibold">Peringkat Anggota</h2>
            </div>
            {rankingQuery.isLoading ? (
              <TableSkeleton rows={7} cols={6} />
            ) : !data || data.members.length === 0 ? (
              <EmptyState
                title="Belum ada data ranking untuk periode ini"
                description="Pilih periode lain atau tunggu catatan kehadiran terekam."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-xs text-[var(--text-secondary)]">
                    <tr>
                      <th className="px-4 py-2.5">#</th>
                      <th className="px-4 py-2.5">Karakter</th>
                      <th className="px-4 py-2.5">Gang</th>
                      <th className="px-4 py-2.5">Playtime</th>
                      <th className="px-4 py-2.5">Hari Hadir</th>
                      <th className="px-4 py-2.5">Rate</th>
                      <th className="px-4 py-2.5">Konsistensi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {data.members.map((m) => (
                      <tr key={`${m.playerId}-${m.gangLabel}`} className="hover:bg-[var(--bg-elevated)]/40">
                        <td className="px-4 py-3 font-mono text-xs font-semibold tabular-nums">#{m.rank}</td>
                        <td className="px-4 py-3">
                          <Link href={`/members/${m.playerId}`} className="font-medium hover:text-[var(--accent-primary)]">
                            {m.characterName}
                          </Link>
                          <div className="font-mono text-xs text-[var(--text-secondary)]">{m.citizenId}</div>
                        </td>
                        <td className="px-4 py-3 text-xs">{m.gangLabel}</td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">{formatDuration(m.totalPlaytimeSec)}</td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">{m.presentDays}</td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">{m.attendanceRate}%</td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">{m.consistencyScore}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel className="lg:col-span-4">
            <div className="border-b border-[var(--border-subtle)] px-4 py-3">
              <h2 className="text-sm font-semibold">Peringkat Gang</h2>
            </div>
            {!data || data.gangs.length === 0 ? (
              <EmptyState title="Belum ada peringkat gang" description="Data peringkat antar gang akan muncul di sini." />
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {data.gangs.map((g) => (
                  <div key={g.gangId} className="flex items-center justify-between px-4 py-3 text-xs">
                    <div>
                      <span className="mr-2 font-mono font-semibold text-[var(--accent-primary)]">#{g.rank}</span>
                      <Link href={`/gangs/${g.gangId}`} className="font-medium hover:underline">
                        {g.gangLabel}
                      </Link>
                      <div className="mt-0.5 text-[var(--text-secondary)]">{g.activeMembers} anggota aktif</div>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <div className="font-semibold">{formatDuration(g.totalPlaytimeSec)}</div>
                      <div className="text-[var(--text-secondary)]">Rata-rata {g.avgAttendanceRate}%</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}
