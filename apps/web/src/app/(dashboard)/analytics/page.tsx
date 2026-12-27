'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { addCalendarDays, toWibDateString } from '@gas/shared';
import { apiFetch, buildQueryString } from '@/lib/api';
import { EmptyState, ErrorState, Input, PageHeader, Panel, Select, TableSkeleton } from '@/components/ui/primitives';

interface AnalyticsData {
  range: { startDate: string; endDate: string };
  dailySeries: Array<{
    date: string;
    totalPlaytimeHours: number;
    uniqueActiveMembers: number;
    attendanceRate: number;
  }>;
  gangComparison: Array<{
    gangId: string;
    label: string;
    totalPlaytimeHours: number;
    attendanceRate: number;
    activeMemberCount: number;
  }>;
  statusDistribution: {
    PRESENT: number;
    PARTIAL: number;
    ABSENT: number;
    EXEMPT: number;
  };
}

export default function AnalyticsPage() {
  const today = toWibDateString(new Date());
  const [startDate, setStartDate] = useState(addCalendarDays(today, -13));
  const [endDate, setEndDate] = useState(today);
  const [gangId, setGangId] = useState('');

  const gangsQuery = useQuery({
    queryKey: ['gangs', 'analytics-filter'],
    queryFn: async () => (await apiFetch<Array<{ id: string; label: string }>>('/gangs')).data,
  });

  const analyticsQuery = useQuery({
    queryKey: ['dashboard', 'analytics', { startDate, endDate, gangId }],
    queryFn: async () =>
      (await apiFetch<AnalyticsData>(
        `/dashboard/analytics${buildQueryString({ startDate, endDate, gangId })}`
      )).data,
  });

  const data = analyticsQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Playtime Analytics"
        description="Analisis tren durasi bermain, perbandingan aktivitas antar gang, dan tingkat kepatuhan absensi WIB."
      />

      <div className="flex flex-wrap items-end gap-3">
        <Input label="Dari Tanggal (WIB)" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        <Input label="Sampai Tanggal (WIB)" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        <Select label="Filter Gang" value={gangId} onChange={(e) => setGangId(e.target.value)}>
          <option value="">Semua Gang</option>
          {gangsQuery.data?.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </Select>
      </div>

      {analyticsQuery.error ? (
        <ErrorState message={(analyticsQuery.error as Error).message} onRetry={() => void analyticsQuery.refetch()} />
      ) : analyticsQuery.isLoading || !data ? (
        <Panel><TableSkeleton rows={6} cols={4} /></Panel>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Chart 1: Daily Playtime Trend */}
          <Panel className="p-5 lg:col-span-7">
            <h2 className="text-sm font-semibold">
              Berapa total jam playtime gang per hari pada {data.range.startDate} s.d. {data.range.endDate}?
            </h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Dihitung dari segmen sesi valid setelah pemotongan tengah malam WIB.
            </p>
            <div className="mt-4 h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.dailySeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} unit="j" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                      fontSize: 12,
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="totalPlaytimeHours"
                    name="Playtime (Jam)"
                    stroke="#dc2626"
                    fill="#dc2626"
                    fillOpacity={0.16}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          {/* Chart 2: Gang Comparison */}
          <Panel className="p-5 lg:col-span-5">
            <h2 className="text-sm font-semibold">
              Gang mana yang menyumbang jam bermain terbesar pada periode ini?
            </h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Perbandingan total jam bermain terverifikasi per gang.
            </p>
            {data.gangComparison.length === 0 ? (
              <EmptyState title="Belum ada data perbandingan" description="Belum ada sesi gang pada rentang tanggal ini." />
            ) : (
              <div className="mt-4 h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.gangComparison} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                    <XAxis type="number" tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} unit="j" />
                    <YAxis dataKey="label" type="category" width={90} tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                        fontSize: 12,
                      }}
                    />
                    <Bar dataKey="totalPlaytimeHours" name="Total Jam" fill="#dc2626" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Panel>

          {/* Chart 3: Attendance Rate & Unique Online Members */}
          <Panel className="p-5 lg:col-span-8">
            <h2 className="text-sm font-semibold">
              Bagaimana tren persentase kehadiran dan jumlah anggota unik aktif harian?
            </h2>
            <div className="mt-4 h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.dailySeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                      fontSize: 12,
                    }}
                  />
                  <Line type="monotone" dataKey="attendanceRate" name="Attendance Rate (%)" stroke="#dc2626" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="uniqueActiveMembers" name="Anggota Aktif Unik" stroke="#18181b" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          {/* Status Distribution Breakdown */}
          <Panel className="p-5 lg:col-span-4">
            <h2 className="text-sm font-semibold">Distribusi Status Kehadiran Periode Ini</h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Total catatan harian berdasarkan klasifikasi aturan gang.
            </p>
            <div className="mt-5 space-y-3 font-mono text-xs">
              {(
                [
                  ['PRESENT', 'Memenuhi Target Minimum', data.statusDistribution.PRESENT, 'bg-emerald-500'],
                  ['PARTIAL', 'Online di Bawah Minimum', data.statusDistribution.PARTIAL, 'bg-amber-500'],
                  ['ABSENT', 'Tidak Hadir', data.statusDistribution.ABSENT, 'bg-rose-500'],
                  ['EXEMPT', 'Izin Disetujui', data.statusDistribution.EXEMPT, 'bg-slate-500'],
                ] as const
              ).map(([code, desc, count, barColor]) => {
                const total =
                  data.statusDistribution.PRESENT +
                  data.statusDistribution.PARTIAL +
                  data.statusDistribution.ABSENT +
                  data.statusDistribution.EXEMPT;
                const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                return (
                  <div key={code} className="space-y-1">
                    <div className="flex justify-between">
                      <span>{desc}</span>
                      <span className="tabular-nums">{count} ({pct}%)</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded bg-[var(--bg-elevated)]">
                      <div className={`h-full ${barColor}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
