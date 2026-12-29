'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DiscordLogo, LinkBreak, Plus } from '@phosphor-icons/react';
import { formatWibDateTime, NOTIFICATION_CATEGORIES, PERMISSIONS } from '@gas/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/components/providers';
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

interface DiscordStatusData {
  oauthConfigured: boolean;
  linkedAccountCount: number;
  activeNotificationChannels: number;
  pendingOutboxCount: number;
  myAccount: {
    discordUserId: string;
    discordUsername: string;
    verifiedVia: string;
    linkedAt: string;
  } | null;
}

interface NotificationSettingRow {
  id: string;
  category: string;
  discordChannelId: string;
  isEnabled: boolean;
  batchIntervalSec: number;
  mentionRoleId: string | null;
  gang: { id: string; label: string } | null;
}

export default function DiscordIntegrationPage() {
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const canManage = hasPermission(PERMISSIONS.DISCORD_MANAGE);

  const [linkError, setLinkError] = useState<string | null>(null);
  const [form, setForm] = useState({
    category: 'DAILY_REPORT',
    discordChannelId: '',
    gangId: '',
    batchIntervalSec: 0,
    mentionRoleId: '',
    isEnabled: true,
  });

  const statusQuery = useQuery({
    queryKey: ['discord', 'status'],
    queryFn: async () => (await apiFetch<DiscordStatusData>('/discord/status')).data,
  });

  const notifQuery = useQuery({
    queryKey: ['discord', 'notifications'],
    queryFn: async () => (await apiFetch<NotificationSettingRow[]>('/discord/notifications')).data,
  });

  const gangsQuery = useQuery({
    queryKey: ['gangs', 'discord-select'],
    queryFn: async () => (await apiFetch<Array<{ id: string; label: string }>>('/gangs')).data,
  });

  const startLinkMutation = useMutation({
    mutationFn: async () => apiFetch<{ authorizeUrl: string }>('/discord/link/initiate', { method: 'POST' }),
    onSuccess: (res) => {
      window.location.href = res.data.authorizeUrl;
    },
    onError: (err) => setLinkError(err instanceof ApiClientError ? err.message : 'Gagal memulai OAuth2 Discord.'),
  });

  const unlinkMutation = useMutation({
    mutationFn: async () => apiFetch('/discord/link', { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['discord', 'status'] }),
  });

  const saveNotifMutation = useMutation({
    mutationFn: async () =>
      apiFetch('/discord/notifications', {
        method: 'PUT',
        body: JSON.stringify({
          category: form.category,
          discordChannelId: form.discordChannelId.trim(),
          gangId: form.gangId || null,
          batchIntervalSec: Number(form.batchIntervalSec) || 0,
          mentionRoleId: form.mentionRoleId.trim() || null,
          isEnabled: form.isEnabled,
        }),
      }),
    onSuccess: () => {
      setForm({ ...form, discordChannelId: '', mentionRoleId: '' });
      qc.invalidateQueries({ queryKey: ['discord'] });
    },
  });

  const st = statusQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Discord Integration"
        description="Hubungkan akun Discord secara terverifikasi (OAuth2) untuk slash command bot dan atur channel notifikasi otomatis."
      />

      {/* Scheduled Per-Gang Board Cadence Info */}
      <Panel className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Jadwal Auto-Update Roster Board Setiap Gang (3 Jam Sekali)
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Bot Discord memperbarui board playtime tiap gang secara otomatis pada pukul 12, 3, 6, 9 pagi & malam (WIB) serta menyertakan progres target AVG 1.200 jam/bulan.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 font-mono text-xs">
          {['00:00', '03:00', '06:00', '09:00', '12:00', '15:00', '18:00', '21:00'].map((slot) => (
            <span
              key={slot}
              className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[var(--text-primary)]"
            >
              {slot}
            </span>
          ))}
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Account Linking Card */}
        <Panel className="p-5 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Akun Discord Saya</h2>
            <StatusBadge tone={st?.myAccount ? 'present' : 'warning'}>
              {st?.myAccount ? 'Terhubung (OAuth2)' : 'Belum Terhubung'}
            </StatusBadge>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
            Discord Bot memverifikasi hak akses slash command berdasarkan tautan OAuth2 ini —
            identifier <code className="font-mono">discord:</code> dari FiveM tidak otomatis membuktikan kepemilikan akun.
          </p>

          {linkError && <p className="mt-3 text-xs text-rose-400">{linkError}</p>}

          {st?.myAccount ? (
            <div className="mt-4 space-y-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-xs">
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Username Discord</span>
                <span className="font-medium">{st.myAccount.discordUsername}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Discord User ID</span>
                <span className="font-mono">{st.myAccount.discordUserId}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Terverifikasi Sejak</span>
                <span className="font-mono">{formatWibDateTime(st.myAccount.linkedAt)}</span>
              </div>
              <Button variant="danger" size="sm" onClick={() => unlinkMutation.mutate()}>
                <LinkBreak size={14} /> Putuskan Tautan
              </Button>
            </div>
          ) : (
            <div className="mt-4">
              <Button onClick={() => startLinkMutation.mutate()} disabled={startLinkMutation.isPending}>
                <DiscordLogo size={16} />
                {startLinkMutation.isPending ? 'Mengarahkan ke Discord...' : 'Hubungkan Akun Discord'}
              </Button>
            </div>
          )}

          <div className="mt-5 grid grid-cols-3 gap-2 border-t border-[var(--border-subtle)] pt-4 font-mono text-xs">
            <div>
              <div className="text-[var(--text-secondary)]">Linked</div>
              <div className="text-base font-semibold">{st?.linkedAccountCount ?? 0}</div>
            </div>
            <div>
              <div className="text-[var(--text-secondary)]">Channels</div>
              <div className="text-base font-semibold">{st?.activeNotificationChannels ?? 0}</div>
            </div>
            <div>
              <div className="text-[var(--text-secondary)]">Antrean</div>
              <div className="text-base font-semibold">{st?.pendingOutboxCount ?? 0}</div>
            </div>
          </div>
        </Panel>

        {/* Channel Notification Rule Builder */}
        <Panel className="p-5 lg:col-span-7">
          <h2 className="text-sm font-semibold">Konfigurasi Channel Notifikasi & Anti-Spam</h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Atur channel tujuan per kategori (Login/Logout mendukung ringkasan batch dalam detik untuk mencegah spam).
          </p>

          {canManage ? (
            <form
              className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                saveNotifMutation.mutate();
              }}
            >
              <Select
                label="Kategori Notifikasi"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              >
                {NOTIFICATION_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
              <Input
                label="Discord Channel ID"
                placeholder="1234567890123456789"
                value={form.discordChannelId}
                onChange={(e) => setForm({ ...form, discordChannelId: e.target.value })}
                required
              />
              <Select
                label="Cakupan Gang"
                value={form.gangId}
                onChange={(e) => setForm({ ...form, gangId: e.target.value })}
              >
                <option value="">Global Server</option>
                {gangsQuery.data?.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </Select>
              <Input
                label="Interval Digest Anti-Spam (Detik)"
                type="number"
                min={0}
                max={3600}
                helper="0 = kirim langsung; 300 = ringkas tiap 5 menit"
                value={form.batchIntervalSec}
                onChange={(e) => setForm({ ...form, batchIntervalSec: Number(e.target.value) })}
              />
              <Input
                label="Mention Role ID (Opsional)"
                placeholder="Role ID untuk alert penting"
                value={form.mentionRoleId}
                onChange={(e) => setForm({ ...form, mentionRoleId: e.target.value })}
              />
              <div className="flex items-end">
                <Button type="submit" disabled={saveNotifMutation.isPending}>
                  <Plus size={15} /> Simpan Routing Channel
                </Button>
              </div>
            </form>
          ) : (
            <p className="mt-4 text-xs text-[var(--text-secondary)]">
              Hanya Administrator dan Super Admin yang dapat mengubah routing channel Discord.
            </p>
          )}
        </Panel>
      </div>

      {/* Active Notification Channels Table */}
      {notifQuery.error ? (
        <ErrorState message={(notifQuery.error as Error).message} onRetry={() => void notifQuery.refetch()} />
      ) : (
        <Panel>
          <div className="border-b border-[var(--border-subtle)] px-4 py-3">
            <h2 className="text-sm font-semibold">Routing Notifikasi Aktif</h2>
          </div>
          {notifQuery.isLoading ? (
            <TableSkeleton rows={4} cols={5} />
          ) : !notifQuery.data || notifQuery.data.length === 0 ? (
            <EmptyState
              title="Belum ada channel notifikasi terkonfigurasi"
              description="Tambahkan Discord Channel ID pada formulir di atas agar bot mulai mengirim laporan harian, mingguan, bulanan, dan alert bridge."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-2.5">Kategori</th>
                    <th className="px-4 py-2.5">Cakupan</th>
                    <th className="px-4 py-2.5">Channel ID</th>
                    <th className="px-4 py-2.5">Batch Window</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {notifQuery.data.map((n) => (
                    <tr key={n.id}>
                      <td className="px-4 py-2.5 font-mono text-xs">{n.category}</td>
                      <td className="px-4 py-2.5 text-xs">{n.gang?.label ?? 'Global Server'}</td>
                      <td className="px-4 py-2.5 font-mono text-xs">{n.discordChannelId}</td>
                      <td className="px-4 py-2.5 font-mono text-xs">
                        {n.batchIntervalSec > 0 ? `${n.batchIntervalSec}s digest` : 'Instant'}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusBadge tone={n.isEnabled ? 'present' : 'neutral'}>
                          {n.isEnabled ? 'Aktif' : 'Nonaktif'}
                        </StatusBadge>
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
