'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { formatDuration, formatWibDateTime } from '@gas/shared';
import { apiFetch, buildQueryString } from '@/lib/api';
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Panel,
  Select,
  StatusBadge,
  TableSkeleton,
} from '@/components/ui/primitives';

interface PlayerListItem {
  id: string;
  citizenId: string;
  characterName: string;
  currentGang: { id: string; label: string; gangKey: string } | null;
  currentGradeName: string | null;
  isOnline: boolean;
  lastSeenAt: string;
  todayPlaytimeSec: number;
  weeklyPlaytimeSec: number;
  monthlyPlaytimeSec?: number;
  totalPlaytimeSec: number;
  totalSessions: number;
}

export default function MembersPage() {
  const [search, setSearch] = useState('');
  const [gangId, setGangId] = useState('');
  const [online, setOnline] = useState('');
  const [page, setPage] = useState(1);

  const gangsQuery = useQuery({
    queryKey: ['gangs', 'filter-list'],
    queryFn: async () => (await apiFetch<Array<{ id: string; label: string }>>('/gangs')).data,
  });

  const playersQuery = useQuery({
    queryKey: ['players', { search, gangId, online, page }],
    queryFn: async () =>
      apiFetch<PlayerListItem[]>(
        `/players${buildQueryString({ search, gangId, online, page, limit: 25 })}`
      ),
  });

  const items = playersQuery.data?.data ?? [];
  const total = playersQuery.data?.meta?.total ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Member Management"
        description="Daftar terpadu semua pemegang kunci gang beserta playtime harian, mingguan, dan total."
      />

      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <Input
          placeholder="Cari nama karakter atau Citizen ID..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <Select
          value={gangId}
          onChange={(e) => {
            setGangId(e.target.value);
            setPage(1);
          }}
        >
          <option value="">Semua Gang</option>
          {gangsQuery.data?.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </Select>
        <Select
          value={online}
          onChange={(e) => {
            setOnline(e.target.value);
            setPage(1);
          }}
        >
          <option value="">Semua Status</option>
          <option value="true">Online Saja</option>
          <option value="false">Offline Saja</option>
        </Select>
      </div>

      {playersQuery.error ? (
        <ErrorState message={(playersQuery.error as Error).message} onRetry={() => void playersQuery.refetch()} />
      ) : (
        <Panel>
          {playersQuery.isLoading ? (
            <TableSkeleton rows={8} cols={7} />
          ) : items.length === 0 ? (
            <EmptyState
              title="Belum ada anggota ditemukan"
              description="Karakter pemegang gang akan terdaftar otomatis lewat sinkronisasi Qbox atau saat masuk server FiveM."
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-xs text-[var(--text-secondary)]">
                    <tr>
                      <th className="px-4 py-3">Karakter & Citizen ID</th>
                      <th className="px-4 py-3">Gang & Pangkat</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Playtime Hari Ini</th>
                      <th className="px-4 py-3">Playtime Minggu Ini</th>
                      <th className="px-4 py-3">Playtime Bulan Ini</th>
                      <th className="px-4 py-3">All Time</th>
                      <th className="px-4 py-3">Terakhir Terlihat (WIB)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {items.map((p) => (
                      <tr key={p.id} className="hover:bg-[var(--bg-elevated)]/40">
                        <td className="px-4 py-3">
                          <Link href={`/members/${p.id}`} className="font-medium hover:text-[var(--accent-primary)]">
                            {p.characterName}
                          </Link>
                          <div className="font-mono text-xs text-[var(--text-secondary)]">{p.citizenId}</div>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <div className="font-medium">{p.currentGang?.label ?? 'Tanpa Gang'}</div>
                          <div className="text-[var(--text-secondary)]">{p.currentGradeName ?? '—'}</div>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge tone={p.isOnline ? 'present' : 'neutral'} liveDot={p.isOnline}>
                            {p.isOnline ? 'Online' : 'Offline'}
                          </StatusBadge>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">
                          {formatDuration(p.todayPlaytimeSec)}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">
                          {formatDuration(p.weeklyPlaytimeSec)}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">
                          {formatDuration(p.monthlyPlaytimeSec ?? 0)}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs font-medium tabular-nums">
                          {formatDuration(p.totalPlaytimeSec)}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                          {formatWibDateTime(p.lastSeenAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-4 py-3 text-xs text-[var(--text-secondary)]">
                <span>Total {total} karakter</span>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    Sebelumnya
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page * 25 >= total}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Berikutnya
                  </Button>
                </div>
              </div>
            </>
          )}
        </Panel>
      )}
    </div>
  );
}
