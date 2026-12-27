'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Plus } from '@phosphor-icons/react';
import { formatDuration, PERMISSIONS } from '@gas/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/components/providers';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Panel,
  StatusBadge,
  TableSkeleton,
} from '@/components/ui/primitives';

interface GangRow {
  id: string;
  gangKey: string;
  label: string;
  colorHex: string | null;
  monitoringEnabled: boolean;
  discordRoleId: string | null;
  isArchived: boolean;
  memberCount: number;
  onlineCount: number;
  weeklyPlaytimeSec: number;
  weeklyAttendanceRate: number;
}

export default function GangsPage() {
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const canWrite = hasPermission(PERMISSIONS.GANGS_WRITE);
  const canArchive = hasPermission(PERMISSIONS.GANGS_ARCHIVE);

  const [includeArchived, setIncludeArchived] = useState(false);
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ gangKey: '', label: '', discordRoleId: '', colorHex: '#DC2626' });
  const [formError, setFormError] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<GangRow | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['gangs', { includeArchived, search }],
    queryFn: async () =>
      (await apiFetch<GangRow[]>(`/gangs?includeArchived=${includeArchived}&search=${encodeURIComponent(search)}`)).data,
  });

  const createMutation = useMutation({
    mutationFn: async () =>
      apiFetch('/gangs', {
        method: 'POST',
        body: JSON.stringify({
          gangKey: form.gangKey.trim(),
          label: form.label.trim(),
          discordRoleId: form.discordRoleId.trim() || null,
          colorHex: form.colorHex,
          monitoringEnabled: true,
        }),
      }),
    onSuccess: () => {
      setShowCreate(false);
      setForm({ gangKey: '', label: '', discordRoleId: '', colorHex: '#DC2626' });
      setFormError(null);
      qc.invalidateQueries({ queryKey: ['gangs'] });
    },
    onError: (err) => setFormError(err instanceof ApiClientError ? err.message : 'Gagal membuat gang.'),
  });

  const toggleMonitorMutation = useMutation({
    mutationFn: async (g: GangRow) =>
      apiFetch(`/gangs/${g.id}/monitoring`, {
        method: 'PATCH',
        body: JSON.stringify({ monitoringEnabled: !g.monitoringEnabled }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gangs'] }),
  });

  const archiveMutation = useMutation({
    mutationFn: async (id: string) => apiFetch(`/gangs/${id}/archive`, { method: 'POST' }),
    onSuccess: () => {
      setArchiveTarget(null);
      qc.invalidateQueries({ queryKey: ['gangs'] });
    },
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Gang Management"
        description="Kelola daftar gang Qbox, toggle monitoring remote tanpa edit script Lua, dan atur target per faction."
        actions={
          canWrite && (
            <Button onClick={() => setShowCreate((v) => !v)}>
              <Plus size={16} />
              Tambah Gang
            </Button>
          )
        }
      />

      {showCreate && canWrite && (
        <Panel className="p-5">
          <h2 className="text-sm font-semibold">Daftarkan Gang Baru</h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Internal Gang Key harus sama persis dengan <code className="font-mono">PlayerData.gang.name</code> di Qbox.
          </p>
          {formError && <p className="mt-3 text-xs text-rose-400">{formError}</p>}
          <form
            className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            <Input
              label="Internal Gang Key"
              placeholder="ballas"
              value={form.gangKey}
              onChange={(e) => setForm({ ...form, gangKey: e.target.value })}
              required
            />
            <Input
              label="Nama Tampilan (Label)"
              placeholder="Ballas"
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
              required
            />
            <Input
              label="Discord Role ID (Opsional)"
              placeholder="123456789012345678"
              value={form.discordRoleId}
              onChange={(e) => setForm({ ...form, discordRoleId: e.target.value })}
            />
            <div className="flex items-end gap-2">
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? 'Menyimpan...' : 'Simpan Gang'}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setShowCreate(false)}>
                Batal
              </Button>
            </div>
          </form>
        </Panel>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="w-full max-w-xs">
          <Input
            placeholder="Cari nama gang atau internal key..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
          />
          Tampilkan gang yang diarsipkan
        </label>
      </div>

      {error ? (
        <ErrorState message={(error as Error).message} onRetry={() => void refetch()} />
      ) : (
        <Panel>
          {isLoading ? (
            <TableSkeleton rows={6} cols={6} />
          ) : !data || data.length === 0 ? (
            <EmptyState
              title="Belum ada gang yang cocok"
              description="Daftarkan internal gang key Qbox untuk mulai melacak absensi dan playtime otomatis."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-xs text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Gang & Key</th>
                    <th className="px-4 py-3 font-medium">Online / Anggota</th>
                    <th className="px-4 py-3 font-medium">Playtime Minggu Ini</th>
                    <th className="px-4 py-3 font-medium">Rate Mingguan</th>
                    <th className="px-4 py-3 font-medium">Status Monitoring</th>
                    <th className="px-4 py-3 text-right font-medium">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {data.map((g) => (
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
                        {g.weeklyAttendanceRate}%
                      </td>
                      <td className="px-4 py-3">
                        {g.isArchived ? (
                          <StatusBadge tone="neutral">Archived</StatusBadge>
                        ) : (
                          <StatusBadge tone={g.monitoringEnabled ? 'present' : 'warning'}>
                            {g.monitoringEnabled ? 'Monitored' : 'Paused'}
                          </StatusBadge>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Link href={`/gangs/${g.id}`}>
                            <Button variant="secondary" size="sm">Detail</Button>
                          </Link>
                          {canWrite && !g.isArchived && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => toggleMonitorMutation.mutate(g)}
                            >
                              {g.monitoringEnabled ? 'Pause' : 'Aktifkan'}
                            </Button>
                          )}
                          {canArchive && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setArchiveTarget(g)}
                            >
                              <Archive size={15} />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title={archiveTarget?.isArchived ? 'Pulihkan Gang?' : 'Arsipkan Gang?'}
        description={`Gang "${archiveTarget?.label}" akan ${
          archiveTarget?.isArchived ? 'diaktifkan kembali.' : 'diarsipkan dan berhenti dipantau. Seluruh histori sesi dan absensi tetap dipertahankan di database.'
        }`}
        confirmLabel={archiveTarget?.isArchived ? 'Pulihkan' : 'Arsipkan'}
        danger={!archiveTarget?.isArchived}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => archiveTarget && archiveMutation.mutate(archiveTarget.id)}
      />
    </div>
  );
}
