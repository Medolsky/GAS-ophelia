'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowsClockwise, Key, Plus, Prohibit } from '@phosphor-icons/react';
import { formatWibDateTime, PERMISSIONS } from '@gas/shared';
import { apiFetch } from '@/lib/api';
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
  statusToTone,
  TableSkeleton,
} from '@/components/ui/primitives';

interface ServerRow {
  id: string;
  serverSlug: string;
  name: string;
  framework: string;
  status: string;
  configVersion: number;
  heartbeatIntervalSec: number;
  bridgeInstance: {
    bridgeVersion: string;
    status: string;
    onlinePlayerCount: number;
    queueDepth: number;
    lastHeartbeatAt: string | null;
    lastSyncAt: string | null;
  } | null;
  apiKeys: Array<{
    id: string;
    keyId: string;
    label: string;
    isActive: boolean;
    expiresAt: string | null;
    revokedAt: string | null;
    lastUsedAt: string | null;
  }>;
}

export default function ServersPage() {
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const canManage = hasPermission(PERMISSIONS.SERVERS_MANAGE);
  const canKeys = hasPermission(PERMISSIONS.SERVERS_KEYS);

  const [newKeyBanner, setNewKeyBanner] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<{ serverId: string; keyRowId: string; keyId: string } | null>(null);
  const [showAddServer, setShowAddServer] = useState(false);
  const [srvForm, setSrvForm] = useState({ serverSlug: '', name: '', heartbeatIntervalSec: 60 });

  const serversQuery = useQuery({
    queryKey: ['servers'],
    queryFn: async () => (await apiFetch<ServerRow[]>('/servers')).data,
    refetchInterval: 20_000,
  });

  const addServerMutation = useMutation({
    mutationFn: async () =>
      apiFetch('/servers', { method: 'POST', body: JSON.stringify(srvForm) }),
    onSuccess: () => {
      setShowAddServer(false);
      setSrvForm({ serverSlug: '', name: '', heartbeatIntervalSec: 60 });
      qc.invalidateQueries({ queryKey: ['servers'] });
    },
  });

  const createKeyMutation = useMutation({
    mutationFn: async (serverId: string) =>
      apiFetch<{ plaintextKey: string }>(`/servers/${serverId}/keys`, {
        method: 'POST',
        body: JSON.stringify({ label: `Bridge Key ${new Date().toISOString().slice(0, 10)}` }),
      }),
    onSuccess: (res) => {
      setNewKeyBanner(res.data.plaintextKey);
      qc.invalidateQueries({ queryKey: ['servers'] });
    },
  });

  const rotateKeyMutation = useMutation({
    mutationFn: async (p: { serverId: string; keyRowId: string }) =>
      apiFetch<{ plaintextKey: string }>(`/servers/${p.serverId}/keys/${p.keyRowId}/rotate`, {
        method: 'POST',
        body: JSON.stringify({ graceHours: 24 }),
      }),
    onSuccess: (res) => {
      setNewKeyBanner(res.data.plaintextKey);
      qc.invalidateQueries({ queryKey: ['servers'] });
    },
  });

  const revokeKeyMutation = useMutation({
    mutationFn: async (p: { serverId: string; keyRowId: string }) =>
      apiFetch(`/servers/${p.serverId}/keys/${p.keyRowId}/revoke`, { method: 'POST' }),
    onSuccess: () => {
      setRevokeTarget(null);
      qc.invalidateQueries({ queryKey: ['servers'] });
    },
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Server & Bridge Management"
        description="Pantau konektivitas FiveM gas_bridge, versi config, kedalaman antrean offline, dan kelola rotasi API Key."
        actions={
          canManage && (
            <Button onClick={() => setShowAddServer((v) => !v)}>
              <Plus size={15} /> Daftarkan Server
            </Button>
          )
        }
      />

      {newKeyBanner && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-xs">
          <div className="font-semibold text-amber-400">API Key Baru Dihasilkan (Tampil Sekali Saja)</div>
          <p className="mt-1 text-[var(--text-secondary)]">
            Salin ke <code className="font-mono">server.cfg</code> pada RDP FiveM Anda:
          </p>
          <pre className="mt-2 overflow-x-auto rounded bg-[var(--bg-canvas)] p-2.5 font-mono text-xs text-[var(--text-primary)]">
            {`set gas_api_key "${newKeyBanner}"`}
          </pre>
          <Button variant="secondary" size="sm" className="mt-3" onClick={() => setNewKeyBanner(null)}>
            Saya Sudah Menyalinnya
          </Button>
        </div>
      )}

      {showAddServer && canManage && (
        <Panel className="p-5">
          <form
            className="grid grid-cols-1 gap-4 md:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              addServerMutation.mutate();
            }}
          >
            <Input
              label="Server Slug (gas_server_id)"
              placeholder="city-2"
              value={srvForm.serverSlug}
              onChange={(e) => setSrvForm({ ...srvForm, serverSlug: e.target.value })}
              required
            />
            <Input
              label="Nama Server"
              placeholder="Secondary City RP"
              value={srvForm.name}
              onChange={(e) => setSrvForm({ ...srvForm, name: e.target.value })}
              required
            />
            <Input
              label="Interval Heartbeat (Detik)"
              type="number"
              min={15}
              max={300}
              value={srvForm.heartbeatIntervalSec}
              onChange={(e) => setSrvForm({ ...srvForm, heartbeatIntervalSec: Number(e.target.value) })}
              required
            />
            <div className="flex items-end gap-2">
              <Button type="submit">Simpan</Button>
              <Button type="button" variant="secondary" onClick={() => setShowAddServer(false)}>Batal</Button>
            </div>
          </form>
        </Panel>
      )}

      {serversQuery.error ? (
        <ErrorState message={(serversQuery.error as Error).message} onRetry={() => void serversQuery.refetch()} />
      ) : serversQuery.isLoading ? (
        <Panel><TableSkeleton rows={4} cols={5} /></Panel>
      ) : !serversQuery.data || serversQuery.data.length === 0 ? (
        <Panel>
          <EmptyState title="Belum ada server terdaftar" description="Daftarkan server FiveM pertama Anda untuk menghasilkan API Key." />
        </Panel>
      ) : (
        <div className="space-y-6">
          {serversQuery.data.map((srv) => (
            <Panel key={srv.id} className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
                <div>
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-base font-semibold">{srv.name}</h2>
                    <StatusBadge
                      tone={statusToTone(srv.bridgeInstance?.status ?? 'OFFLINE')}
                      liveDot={srv.bridgeInstance?.status === 'ONLINE'}
                    >
                      Bridge: {srv.bridgeInstance?.status ?? 'OFFLINE'}
                    </StatusBadge>
                  </div>
                  <div className="mt-1 font-mono text-xs text-[var(--text-secondary)]">
                    slug: {srv.serverSlug} · framework: {srv.framework} · config v{srv.configVersion} · heartbeat: {srv.heartbeatIntervalSec}s
                  </div>
                </div>
                {canKeys && (
                  <Button size="sm" onClick={() => createKeyMutation.mutate(srv.id)}>
                    <Key size={14} /> Buat API Key Baru
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/40 px-5 py-3 text-xs md:grid-cols-4">
                <div>
                  <span className="text-[var(--text-secondary)]">Versi Bridge: </span>
                  <strong className="font-mono">{srv.bridgeInstance?.bridgeVersion ?? '—'}</strong>
                </div>
                <div>
                  <span className="text-[var(--text-secondary)]">Player Termonitor: </span>
                  <strong className="font-mono">{srv.bridgeInstance?.onlinePlayerCount ?? 0}</strong>
                </div>
                <div>
                  <span className="text-[var(--text-secondary)]">Offline Queue Depth: </span>
                  <strong className="font-mono">{srv.bridgeInstance?.queueDepth ?? 0}</strong>
                </div>
                <div>
                  <span className="text-[var(--text-secondary)]">Heartbeat Terakhir: </span>
                  <strong className="font-mono">{formatWibDateTime(srv.bridgeInstance?.lastHeartbeatAt)}</strong>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <tr>
                      <th className="px-5 py-2.5">Key ID</th>
                      <th className="px-5 py-2.5">Label</th>
                      <th className="px-5 py-2.5">Status</th>
                      <th className="px-5 py-2.5">Terakhir Dipakai</th>
                      {canKeys && <th className="px-5 py-2.5 text-right">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {srv.apiKeys.map((k) => (
                      <tr key={k.id}>
                        <td className="px-5 py-3 font-mono">gas_{k.keyId}.••••••</td>
                        <td className="px-5 py-3">{k.label}</td>
                        <td className="px-5 py-3">
                          {k.revokedAt ? (
                            <StatusBadge tone="critical">REVOKED</StatusBadge>
                          ) : k.expiresAt ? (
                            <StatusBadge tone="warning">ROTATING</StatusBadge>
                          ) : (
                            <StatusBadge tone="present">ACTIVE</StatusBadge>
                          )}
                        </td>
                        <td className="px-5 py-3 font-mono text-[var(--text-secondary)]">
                          {formatWibDateTime(k.lastUsedAt)}
                        </td>
                        {canKeys && (
                          <td className="px-5 py-3 text-right">
                            {k.isActive && !k.revokedAt && (
                              <div className="inline-flex gap-1.5">
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => rotateKeyMutation.mutate({ serverId: srv.id, keyRowId: k.id })}
                                >
                                  <ArrowsClockwise size={13} /> Rotate (24j)
                                </Button>
                                <Button
                                  variant="danger"
                                  size="sm"
                                  onClick={() => setRevokeTarget({ serverId: srv.id, keyRowId: k.id, keyId: k.keyId })}
                                >
                                  <Prohibit size={13} /> Revoke
                                </Button>
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Cabut API Key Seketika?"
        description={`Key gas_${revokeTarget?.keyId} akan langsung ditolak oleh backend. Pastikan bridge FiveM sudah menggunakan key pengganti.`}
        confirmLabel="Cabut Key"
        onCancel={() => setRevokeTarget(null)}
        onConfirm={() => revokeTarget && revokeKeyMutation.mutate(revokeTarget)}
      />
    </div>
  );
}
