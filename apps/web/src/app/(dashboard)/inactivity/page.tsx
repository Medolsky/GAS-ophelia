'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { apiFetch, buildQueryString } from '@/lib/api';
import {
  EmptyState,
  ErrorState,
  PageHeader,
  Panel,
  Select,
  StatusBadge,
  statusToTone,
  TableSkeleton,
} from '@/components/ui/primitives';

interface InactivityResponse {
  counts: { CRITICAL: number; INACTIVE: number; WARNING: number; NORMAL: number };
  records: Array<{
    playerId: string;
    citizenId: string;
    characterName: string;
    gangId: string;
    gangLabel: string;
    gradeName: string;
    isOnline: boolean;
    lastActiveDate: string;
    inactiveDays: number;
    tier: 'CRITICAL' | 'INACTIVE' | 'WARNING' | 'NORMAL';
    hasActiveExemption: boolean;
    exemptionUntil: string | null;
  }>;
}

export default function InactivityPage() {
  const [gangId, setGangId] = useState('');
  const [tier, setTier] = useState('');

  const gangsQuery = useQuery({
    queryKey: ['gangs', 'inactivity-select'],
    queryFn: async () => (await apiFetch<Array<{ id: string; label: string }>>('/gangs')).data,
  });

  const inactQuery = useQuery({
    queryKey: ['attendance', 'inactivity', { gangId, tier }],
    queryFn: async () =>
      (await apiFetch<InactivityResponse>(
        `/attendance/inactivity${buildQueryString({ gangId, tier })}`
      )).data,
  });

  const counts = inactQuery.data?.counts;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inactivity Triage"
        description="Prioritas evaluasi anggota pasif dengan memperhitungkan hari wajib aktif dan pengecualian izin disetujui."
      />

      {/* Severity Triage Filter Bar */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(
          [
            ['CRITICAL', 'Critical (>= 14h)', counts?.CRITICAL ?? 0, 'border-rose-500/40 text-rose-400'],
            ['INACTIVE', 'Inactive (7–13h)', counts?.INACTIVE ?? 0, 'border-rose-500/25 text-rose-300'],
            ['WARNING', 'Warning (3–6h)', counts?.WARNING ?? 0, 'border-amber-500/35 text-amber-400'],
            ['NORMAL', 'Normal (< 3h)', counts?.NORMAL ?? 0, 'border-emerald-500/30 text-emerald-400'],
          ] as const
        ).map(([code, label, count, accent]) => (
          <button
            key={code}
            type="button"
            onClick={() => setTier((prev) => (prev === code ? '' : code))}
            className={`rounded-lg border bg-[var(--bg-surface)] p-4 text-left transition-colors cursor-pointer ${
              tier === code ? accent : 'border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)]/50'
            }`}
          >
            <div className="text-xs text-[var(--text-secondary)]">{label}</div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">{count}</div>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-3">
        <Select label="Filter Gang" value={gangId} onChange={(e) => setGangId(e.target.value)}>
          <option value="">Semua Gang</option>
          {gangsQuery.data?.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </Select>
      </div>

      {inactQuery.error ? (
        <ErrorState message={(inactQuery.error as Error).message} onRetry={() => void inactQuery.refetch()} />
      ) : (
        <Panel>
          {inactQuery.isLoading ? (
            <TableSkeleton rows={6} cols={6} />
          ) : !inactQuery.data || inactQuery.data.records.length === 0 ? (
            <EmptyState
              title="Tidak ada anggota pada kategori ini"
              description="Seluruh anggota aktif atau telah memiliki izin absensi yang sah."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-xs text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-3">Tier</th>
                    <th className="px-4 py-3">Anggota</th>
                    <th className="px-4 py-3">Gang & Pangkat</th>
                    <th className="px-4 py-3">Gap Tanpa Aktivitas</th>
                    <th className="px-4 py-3">Terakhir Aktif (WIB)</th>
                    <th className="px-4 py-3">Status Izin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {inactQuery.data.records.map((r) => (
                    <tr key={`${r.playerId}-${r.gangId}`} className="hover:bg-[var(--bg-elevated)]/40">
                      <td className="px-4 py-3">
                        <StatusBadge tone={statusToTone(r.tier)}>{r.tier}</StatusBadge>
                      </td>
                      <td className="px-4 py-3">
                        <Link href={`/members/${r.playerId}`} className="font-medium hover:text-[var(--accent-primary)]">
                          {r.characterName}
                        </Link>
                        <div className="font-mono text-xs text-[var(--text-secondary)]">{r.citizenId}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {r.gangLabel} · {r.gradeName}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-semibold tabular-nums">
                        {r.inactiveDays} hari
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">{r.lastActiveDate}</td>
                      <td className="px-4 py-3 text-xs">
                        {r.hasActiveExemption ? (
                          <StatusBadge tone="exempt">Izin s.d. {r.exemptionUntil}</StatusBadge>
                        ) : (
                          <span className="text-[var(--text-secondary)]">Tidak ada</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
