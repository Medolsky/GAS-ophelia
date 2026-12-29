'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ChatCircleText, PaperPlaneTilt, Plus } from '@phosphor-icons/react';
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
  discordChannelId: string | null;
  discordRosterMessageId: string | null;
  isArchived: boolean;
  memberCount: number;
  onlineCount: number;
  weeklyPlaytimeSec: number;
  monthlyPlaytimeSec?: number;
  monthlyTargetHours?: number;
  monthlyProgressPct?: number;
  weeklyAttendanceRate: number;
}

export default function GangsPage() {
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const canWrite = hasPermission(PERMISSIONS.GANGS_WRITE);
  const canDiscord = canWrite || hasPermission(PERMISSIONS.DISCORD_MANAGE);
  const canArchive = hasPermission(PERMISSIONS.GANGS_ARCHIVE);

  const [includeArchived, setIncludeArchived] = useState(false);
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    gangKey: '',
    label: '',
    discordChannelId: '',
    discordRoleId: '',
    colorHex: '#DC2626',
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<GangRow | null>(null);
  const [editingRoomId, setEditingRoomId] = useState<string | null>(null);
  const [roomForm, setRoomForm] = useState({ discordChannelId: '', discordRoleId: '' });
  const [boardFeedback, setBoardFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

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
          discordChannelId: form.discordChannelId.trim() || null,
          discordRoleId: form.discordRoleId.trim() || null,
          colorHex: form.colorHex,
          monitoringEnabled: true,
        }),
      }),
    onSuccess: () => {
      setShowCreate(false);
      setForm({ gangKey: '', label: '', discordChannelId: '', discordRoleId: '', colorHex: '#DC2626' });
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

  const saveRoomMutation = useMutation({
    mutationFn: async (id: string) =>
      apiFetch(`/gangs/${id}/discord`, {
        method: 'PATCH',
        body: JSON.stringify({
          discordChannelId: roomForm.discordChannelId.trim() || null,
          discordRoleId: roomForm.discordRoleId.trim() || null,
        }),
      }),
    onSuccess: () => {
      setEditingRoomId(null);
      setBoardFeedback({
        tone: 'ok',
        text: 'Room Chat Discord gang tersimpan. Klik "Kirim Board" untuk mengirim roster & playtime ke room tersebut.',
      });
      qc.invalidateQueries({ queryKey: ['gangs'] });
    },
    onError: (err) =>
      setBoardFeedback({
        tone: 'err',
        text: err instanceof ApiClientError ? err.message : 'Gagal menyimpan Room Chat Discord.',
      }),
  });

  const pushBoardMutation = useMutation({
    mutationFn: async (g: GangRow) =>
      apiFetch<{ queued: boolean; channelId?: string }>(`/gangs/${g.id}/discord-roster`, {
        method: 'POST',
      }),
    onSuccess: (res, g) => {
      setBoardFeedback({
        tone: 'ok',
        text: `Roster & playtime ${g.label} dijadwalkan dikirim ke room ${res.data.channelId ?? g.discordChannelId}.`,
      });
    },
    onError: (err) =>
      setBoardFeedback({
        tone: 'err',
        text: err instanceof ApiClientError ? err.message : 'Gagal mengirim roster board ke Discord.',
      }),
  });

  const pushAllBoardsMutation = useMutation({
    mutationFn: async () =>
      apiFetch<{ totalEligible: number; queuedCount: number }>('/gangs/discord-roster/all', {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setBoardFeedback({
        tone: 'ok',
        text:
          res.data.queuedCount > 0
            ? `${res.data.queuedCount} room chat gang dijadwalkan diperbarui dengan daftar nama & playtime terbaru.`
            : 'Belum ada gang yang memiliki Discord Channel ID (Room Chat). Atur ID room per gang terlebih dahulu.',
      });
    },
    onError: (err) =>
      setBoardFeedback({
        tone: 'err',
        text: err instanceof ApiClientError ? err.message : 'Gagal memperbarui semua room gang.',
      }),
  });

  const archiveMutation = useMutation({
    mutationFn: async (id: string) => apiFetch(`/gangs/${id}/archive`, { method: 'POST' }),
    onSuccess: () => {
      setArchiveTarget(null);
      qc.invalidateQueries({ queryKey: ['gangs'] });
    },
  });

  function openRoomEditor(g: GangRow) {
    if (editingRoomId === g.id) {
      setEditingRoomId(null);
      return;
    }
    setEditingRoomId(g.id);
    setRoomForm({
      discordChannelId: g.discordChannelId ?? '',
      discordRoleId: g.discordRoleId ?? '',
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Gang Management"
        description="Kelola daftar gang Qbox, target AVG 1.200 jam/bulan, dan Room Chat Discord (auto-update tiap 3 jam: 00, 03, 06, 09, 12, 15, 18, 21 WIB)."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canDiscord && (
              <Button
                variant="secondary"
                disabled={pushAllBoardsMutation.isPending}
                onClick={() => pushAllBoardsMutation.mutate()}
              >
                <PaperPlaneTilt size={16} />
                {pushAllBoardsMutation.isPending ? 'Mengirim...' : 'Update Semua Room Gang'}
              </Button>
            )}
            {canWrite && (
              <Button onClick={() => setShowCreate((v) => !v)}>
                <Plus size={16} />
                Tambah Gang
              </Button>
            )}
          </div>
        }
      />

      {boardFeedback && (
        <div
          className={`flex items-center justify-between rounded-lg border px-4 py-2.5 text-xs ${
            boardFeedback.tone === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          <span>{boardFeedback.text}</span>
          <button
            type="button"
            className="ml-4 font-medium opacity-70 hover:opacity-100"
            onClick={() => setBoardFeedback(null)}
          >
            Tutup
          </button>
        </div>
      )}

      {showCreate && canWrite && (
        <Panel className="p-5">
          <h2 className="text-sm font-semibold">Daftarkan Gang Baru</h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Internal Gang Key harus sama persis dengan <code className="font-mono">PlayerData.gang.name</code> di Qbox.
          </p>
          {formError && <p className="mt-3 text-xs text-rose-500">{formError}</p>}
          <form
            className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-5"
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
              label="Room Chat Discord (Channel ID)"
              placeholder="1557251046093492264"
              value={form.discordChannelId}
              onChange={(e) => setForm({ ...form, discordChannelId: e.target.value })}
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
            <TableSkeleton rows={6} cols={7} />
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
                    <th className="px-4 py-3 font-medium">Minggu Ini</th>
                    <th className="px-4 py-3 font-medium">Bulan Ini / Target</th>
                    <th className="px-4 py-3 font-medium">Room Chat Discord</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {data.map((g) => (
                    <React.Fragment key={g.id}>
                      <tr className="hover:bg-[var(--bg-elevated)]/40">
                        <td className="px-4 py-3">
                          <Link href={`/gangs/${g.id}`} className="font-medium hover:text-[var(--accent-primary)]">
                            {g.label}
                          </Link>
                          <div className="font-mono text-xs text-[var(--text-secondary)]">{g.gangKey}</div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">
                          <span className="text-emerald-600 dark:text-emerald-400">{g.onlineCount}</span> / {g.memberCount}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">
                          {formatDuration(g.weeklyPlaytimeSec)}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">
                          <div>
                            {formatDuration(g.monthlyPlaytimeSec ?? 0)}{' '}
                            <span className="text-[var(--text-secondary)]">
                              / {(g.monthlyTargetHours ?? 1200).toLocaleString('id-ID')}j
                            </span>
                          </div>
                          <div className="text-[10px] text-[var(--text-secondary)]">
                            {g.monthlyProgressPct ?? 0}% tercapai
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {g.discordChannelId ? (
                            <span className="font-mono text-xs">{g.discordChannelId}</span>
                          ) : (
                            <span className="text-xs text-[var(--text-secondary)]">Belum diatur</span>
                          )}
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
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {canDiscord && !g.isArchived && (
                              <>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => openRoomEditor(g)}
                                >
                                  <ChatCircleText size={14} />
                                  Atur Room
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={!g.discordChannelId || pushBoardMutation.isPending}
                                  title={
                                    g.discordChannelId
                                      ? `Kirim / perbarui satu board nama & playtime ke channel ${g.discordChannelId}`
                                      : 'Atur Room Chat Discord terlebih dahulu'
                                  }
                                  onClick={() => pushBoardMutation.mutate(g)}
                                >
                                  <PaperPlaneTilt size={14} />
                                  Kirim Board
                                </Button>
                              </>
                            )}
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
                      {editingRoomId === g.id && canDiscord && (
                        <tr className="bg-[var(--bg-elevated)]/60">
                          <td colSpan={7} className="px-4 py-3">
                            <form
                              className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end"
                              onSubmit={(e) => {
                                e.preventDefault();
                                saveRoomMutation.mutate(g.id);
                              }}
                            >
                              <div className="md:col-span-5">
                                <Input
                                  label={`Discord Channel ID — Room Chat ${g.label}`}
                                  placeholder="Klik kanan channel Discord -> Copy Channel ID"
                                  value={roomForm.discordChannelId}
                                  onChange={(e) =>
                                    setRoomForm({ ...roomForm, discordChannelId: e.target.value })
                                  }
                                />
                              </div>
                              <div className="md:col-span-4">
                                <Input
                                  label="Discord Role ID (Opsional)"
                                  placeholder="Copy Role ID"
                                  value={roomForm.discordRoleId}
                                  onChange={(e) =>
                                    setRoomForm({ ...roomForm, discordRoleId: e.target.value })
                                  }
                                />
                              </div>
                              <div className="flex items-center gap-2 md:col-span-3">
                                <Button type="submit" size="sm" disabled={saveRoomMutation.isPending}>
                                  {saveRoomMutation.isPending ? 'Menyimpan...' : 'Simpan Room'}
                                </Button>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => setEditingRoomId(null)}
                                >
                                  Batal
                                </Button>
                              </div>
                            </form>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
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
          archiveTarget?.isArchived
            ? 'diaktifkan kembali.'
            : 'diarsipkan dan berhenti dipantau. Seluruh histori sesi dan absensi tetap dipertahankan di database.'
        }`}
        confirmLabel={archiveTarget?.isArchived ? 'Pulihkan' : 'Arsipkan'}
        danger={!archiveTarget?.isArchived}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => archiveTarget && archiveMutation.mutate(archiveTarget.id)}
      />
    </div>
  );
}
