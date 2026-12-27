'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDuration, formatWibDateTime, PERMISSIONS } from '@gas/shared';
import { apiFetch, buildQueryString } from '@/lib/api';
import { useAuth } from '@/components/providers';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Panel,
  Select,
  StatusBadge,
  statusToTone,
  TableSkeleton,
} from '@/components/ui/primitives';

interface SessionRow {
  id: string;
  player: { id: string; citizenId: string; characterName: string };
  gang: { id: string; label: string };
  gradeName: string;
  loginAt: string;
  logoutAt: string | null;
  durationSec: number;
  status: string;
  closeReason: string | null;
}

export default function SessionsPage() {
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const canInvalidate = hasPermission(PERMISSIONS.SESSIONS_INVALIDATE);

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [invalidTarget, setInvalidTarget] = useState<SessionRow | null>(null);

  const sessionsQuery = useQuery({
    queryKey: ['sessions', { search, status, page }],
    queryFn: async () =>
      apiFetch<SessionRow[]>(`/sessions${buildQueryString({ search, status, page, limit: 25 })}`),
  });

  const invalidateMutation = useMutation({
    mutationFn: async (id: string) =>
      apiFetch(`/sessions/${id}/invalidate`, {
        method: 'PATCH',
        body: JSON.stringify({ reason: 'Ditandai tidak valid oleh administrator melalui Session History.' }),
      }),
    onSuccess: () => {
      setInvalidTarget(null);
      qc.invalidateQueries({ queryKey: ['sessions'] });
      qc.invalidateQueries({ queryKey: ['attendance'] });
    },
  });

  const items = sessionsQuery.data?.data ?? [];
  const total = sessionsQuery.data?.meta?.total ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Session History"
        description="Log sesi mentah (Single Source of Truth) dari FiveM Qbox Bridge sebelum & sesudah pemotongan tanggal WIB."
      />

      <div className="flex flex-wrap gap-3">
        <div className="w-full max-w-xs">
          <Input
            placeholder="Cari karakter atau Citizen ID..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <Select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">Semua Status Sesi</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="CLOSED">CLOSED</option>
          <option value="INTERRUPTED">INTERRUPTED</option>
          <option value="RECOVERED">RECOVERED</option>
          <option value="INVALID">INVALID</option>
        </Select>
      </div>

      {sessionsQuery.error ? (
        <ErrorState message={(sessionsQuery.error as Error).message} onRetry={() => void sessionsQuery.refetch()} />
      ) : (
        <Panel>
          {sessionsQuery.isLoading ? (
            <TableSkeleton rows={8} cols={6} />
          ) : items.length === 0 ? (
            <EmptyState
              title="Belum ada histori sesi"
              description="Sesi akan tercatat otomatis setiap kali anggota gang login dan logout di server FiveM."
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-xs text-[var(--text-secondary)]">
                    <tr>
                      <th className="px-4 py-3">Karakter</th>
                      <th className="px-4 py-3">Gang & Pangkat</th>
                      <th className="px-4 py-3">Login (WIB)</th>
                      <th className="px-4 py-3">Logout (WIB)</th>
                      <th className="px-4 py-3">Durasi</th>
                      <th className="px-4 py-3">Status</th>
                      {canInvalidate && <th className="px-4 py-3 text-right">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {items.map((s) => (
                      <tr key={s.id} className="hover:bg-[var(--bg-elevated)]/40">
                        <td className="px-4 py-3">
                          <Link href={`/members/${s.player.id}`} className="font-medium hover:text-[var(--accent-primary)]">
                            {s.player.characterName}
                          </Link>
                          <div className="font-mono text-xs text-[var(--text-secondary)]">{s.player.citizenId}</div>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {s.gang.label} ({s.gradeName})
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">{formatWibDateTime(s.loginAt)}</td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">{formatWibDateTime(s.logoutAt)}</td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">{formatDuration(s.durationSec)}</td>
                        <td className="px-4 py-3">
                          <StatusBadge tone={statusToTone(s.status)} liveDot={s.status === 'ACTIVE'}>
                            {s.status}
                          </StatusBadge>
                          {s.closeReason && (
                            <div className="mt-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                              {s.closeReason}
                            </div>
                          )}
                        </td>
                        {canInvalidate && (
                          <td className="px-4 py-3 text-right">
                            {s.status !== 'INVALID' && (
                              <Button variant="ghost" size="sm" onClick={() => setInvalidTarget(s)}>
                                Invalidate
                              </Button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-4 py-3 text-xs text-[var(--text-secondary)]">
                <span>Total {total} sesi</span>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    Sebelumnya
                  </Button>
                  <Button variant="secondary" size="sm" disabled={page * 25 >= total} onClick={() => setPage((p) => p + 1)}>
                    Berikutnya
                  </Button>
                </div>
              </div>
            </>
          )}
        </Panel>
      )}

      <ConfirmDialog
        open={Boolean(invalidTarget)}
        title="Tandai Sesi Sebagai INVALID?"
        description={`Sesi milik ${invalidTarget?.player.characterName} akan dikeluarkan dari seluruh kalkulasi playtime dan absensi harian. Tindakan ini dicatat ke Audit Log.`}
        confirmLabel="Invalidate Sesi"
        onCancel={() => setInvalidTarget(null)}
        onConfirm={() => invalidTarget && invalidateMutation.mutate(invalidTarget.id)}
      />
    </div>
  );
}
