'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from '@phosphor-icons/react';
import { formatWibDateTime, ROLE_DEFINITIONS } from '@gas/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import {
  Button,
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

interface UserRow {
  id: string;
  username: string;
  email: string;
  displayName: string;
  status: 'ACTIVE' | 'LOCKED' | 'DISABLED';
  totpEnabled: boolean;
  lastLoginAt: string | null;
  discordAccount: { discordUsername: string } | null;
  roles: Array<{ roleCode: string; roleName: string; gangLabel: string | null }>;
}

export default function UsersPage() {
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
    username: '',
    email: '',
    displayName: '',
    password: '',
    roleCode: 'GANG_LEADER',
    gangId: '',
  });

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: async () => (await apiFetch<UserRow[]>('/users')).data,
  });

  const gangsQuery = useQuery({
    queryKey: ['gangs', 'users-select'],
    queryFn: async () => (await apiFetch<Array<{ id: string; label: string }>>('/gangs')).data,
  });

  const createMutation = useMutation({
    mutationFn: async () =>
      apiFetch('/users', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          gangId: form.gangId || null,
        }),
      }),
    onSuccess: () => {
      setShowCreate(false);
      setForm({ username: '', email: '', displayName: '', password: '', roleCode: 'GANG_LEADER', gangId: '' });
      setFormError(null);
      qc.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => setFormError(err instanceof ApiClientError ? err.message : 'Gagal membuat akun.'),
  });

  const statusMutation = useMutation({
    mutationFn: async (p: { id: string; status: 'ACTIVE' | 'DISABLED' }) =>
      apiFetch(`/users/${p.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: p.status }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="User Management"
        description="Kelola akun akses dashboard untuk Owner, Admin, Faction Management, Gang Leader, dan Member."
        actions={
          <Button onClick={() => setShowCreate((v) => !v)}>
            <Plus size={15} /> Tambah User
          </Button>
        }
      />

      {showCreate && (
        <Panel className="p-5">
          <h2 className="text-sm font-semibold">Buat Akun Dashboard Baru</h2>
          {formError && <p className="mt-2 text-xs text-rose-400">{formError}</p>}
          <form
            className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            <Input label="Username" placeholder="leader_ballas" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
            <Input label="Email" type="email" placeholder="email@example.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
            <Input label="Nama Tampilan" placeholder="Leader Ballas" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} required />
            <Input label="Kata Sandi Awal" type="password" minLength={8} placeholder="Min. 8 karakter" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
            <Select label="Role" value={form.roleCode} onChange={(e) => setForm({ ...form, roleCode: e.target.value })}>
              {ROLE_DEFINITIONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
            </Select>
            <Select label="Scope Gang (Khusus Leader/Co-Leader)" value={form.gangId} onChange={(e) => setForm({ ...form, gangId: e.target.value })}>
              <option value="">Global / Tanpa Gang</option>
              {gangsQuery.data?.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </Select>
            <div className="md:col-span-3 flex gap-2">
              <Button type="submit" disabled={createMutation.isPending}>Simpan Akun</Button>
              <Button type="button" variant="secondary" onClick={() => setShowCreate(false)}>Batal</Button>
            </div>
          </form>
        </Panel>
      )}

      {usersQuery.error ? (
        <ErrorState message={(usersQuery.error as Error).message} onRetry={() => void usersQuery.refetch()} />
      ) : (
        <Panel>
          {usersQuery.isLoading ? (
            <TableSkeleton rows={5} cols={6} />
          ) : !usersQuery.data || usersQuery.data.length === 0 ? (
            <EmptyState title="Belum ada akun" description="Tambahkan akun pengurus di atas." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-xs text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-3">Pengguna</th>
                    <th className="px-4 py-3">Role & Cakupan</th>
                    <th className="px-4 py-3">Discord Link</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Login Terakhir</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {usersQuery.data.map((u) => (
                    <tr key={u.id}>
                      <td className="px-4 py-3">
                        <div className="font-medium">{u.displayName}</div>
                        <div className="font-mono text-xs text-[var(--text-secondary)]">{u.username} · {u.email}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {u.roles.map((r, i) => (
                          <div key={i}>
                            {r.roleName}{r.gangLabel ? ` (${r.gangLabel})` : ''}
                          </div>
                        ))}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[var(--text-secondary)]">
                        {u.discordAccount?.discordUsername ?? 'Belum'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={statusToTone(u.status)}>{u.status}</StatusBadge>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[var(--text-secondary)]">
                        {formatWibDateTime(u.lastLoginAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {u.status !== 'ACTIVE' ? (
                          <Button size="sm" variant="secondary" onClick={() => statusMutation.mutate({ id: u.id, status: 'ACTIVE' })}>
                            Aktifkan / Unlock
                          </Button>
                        ) : (
                          <Button size="sm" variant="ghost" onClick={() => statusMutation.mutate({ id: u.id, status: 'DISABLED' })}>
                            Nonaktifkan
                          </Button>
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
