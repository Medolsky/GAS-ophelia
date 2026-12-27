'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatWibDateTime } from '@gas/shared';
import { apiFetch, buildQueryString } from '@/lib/api';
import { Button, EmptyState, ErrorState, Input, PageHeader, Panel, StatusBadge, TableSkeleton } from '@/components/ui/primitives';

interface AuditRow {
  id: string;
  actorType: string;
  actorUser: { username: string; displayName: string } | null;
  action: string;
  targetType: string;
  targetId: string;
  previousValue: unknown;
  newValue: unknown;
  reason: string | null;
  ipAddress: string | null;
  createdAt: string;
}

export default function AuditLogsPage() {
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: ['audit-logs', { action, page }],
    queryFn: async () =>
      apiFetch<AuditRow[]>(`/audit-logs${buildQueryString({ action, page, limit: 25 })}`),
  });

  const items = query.data?.data ?? [];
  const total = query.data?.meta?.total ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit Logs"
        description="Catatan permanen setiap perubahan administratif (gang, target, izin, API key, role, dan invalidasi sesi)."
      />

      <div className="max-w-xs">
        <Input
          placeholder="Filter aksi (mis. GANG_, API_KEY_, EXEMPTION_)..."
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setPage(1);
          }}
        />
      </div>

      {query.error ? (
        <ErrorState message={(query.error as Error).message} onRetry={() => void query.refetch()} />
      ) : (
        <Panel>
          {query.isLoading ? (
            <TableSkeleton rows={8} cols={5} />
          ) : items.length === 0 ? (
            <EmptyState title="Belum ada audit log" description="Seluruh aksi administratif akan tercatat otomatis di sini." />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-[var(--text-secondary)]">
                    <tr>
                      <th className="px-4 py-3">Waktu (WIB)</th>
                      <th className="px-4 py-3">Aktor</th>
                      <th className="px-4 py-3">Aksi</th>
                      <th className="px-4 py-3">Target</th>
                      <th className="px-4 py-3">Alasan / IP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {items.map((log) => (
                      <tr key={log.id} className="hover:bg-[var(--bg-elevated)]/40">
                        <td className="px-4 py-3 font-mono tabular-nums">{formatWibDateTime(log.createdAt)}</td>
                        <td className="px-4 py-3">
                          <div className="font-medium">{log.actorUser?.displayName ?? log.actorType}</div>
                          {log.actorUser && (
                            <div className="font-mono text-[var(--text-secondary)]">{log.actorUser.username}</div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge tone="accent">{log.action}</StatusBadge>
                        </td>
                        <td className="px-4 py-3 font-mono">
                          {log.targetType}:{log.targetId.slice(0, 12)}
                        </td>
                        <td className="px-4 py-3 text-[var(--text-secondary)]">
                          <div>{log.reason ?? '—'}</div>
                          {log.ipAddress && <div className="font-mono text-[10px]">{log.ipAddress}</div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-4 py-3 text-xs text-[var(--text-secondary)]">
                <span>Total {total} catatan audit</span>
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
    </div>
  );
}
