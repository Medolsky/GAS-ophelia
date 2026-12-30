'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowsClockwise,
  Check,
  Copy,
  Eye,
  EyeSlash,
  Plus,
  ShieldCheck,
  Sparkle,
  UsersThree,
} from '@phosphor-icons/react';
import { formatWibDateTime, ROLE_CODES, ROLE_DEFINITIONS } from '@gas/shared';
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

interface CreatedCredentialSummary {
  username: string;
  email: string;
  displayName: string;
  password: string;
  roleName: string;
  gangLabel: string | null;
}

const GLOBAL_ROLE_CODES = new Set<string>([
  ROLE_CODES.SUPER_ADMIN,
  ROLE_CODES.ADMIN,
  ROLE_CODES.FACTION_MANAGEMENT,
]);

function generateStrongPassword(prefix = 'Oph'): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = new Uint8Array(8);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let suffix = '';
  for (let i = 0; i < bytes.length; i++) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `${prefix}-${suffix}!`;
}

function nextAvailableUsername(base: string, existingUsers: UserRow[]): string {
  const taken = new Set(existingUsers.map((u) => u.username.toLowerCase()));
  let n = 1;
  while (taken.has(`${base}${n}`)) {
    n += 1;
  }
  return `${base}${n}`;
}

export default function UsersPage() {
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [showPassword, setShowPassword] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdCreds, setCreatedCreds] = useState<CreatedCredentialSummary | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);
  const [form, setForm] = useState({
    username: '',
    email: '',
    displayName: '',
    password: '',
    roleCode: 'ADMIN',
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

  const applyPreset = (preset: 'ADMIN' | 'FACTION_MANAGEMENT' | 'GANG_LEADER') => {
    const existing = usersQuery.data ?? [];
    setShowCreate(true);
    setShowPassword(true);
    setFormError(null);
    if (preset === 'ADMIN') {
      const uname = nextAvailableUsername('admin', existing);
      const num = uname.replace('admin', '');
      setForm({
        username: uname,
        email: `${uname}@ophelia.local`,
        displayName: `Administrator ${num}`,
        password: generateStrongPassword('OphAdm'),
        roleCode: ROLE_CODES.ADMIN,
        gangId: '',
      });
      return;
    }
    if (preset === 'FACTION_MANAGEMENT') {
      const uname = nextAvailableUsername('faction', existing);
      const num = uname.replace('faction', '');
      setForm({
        username: uname,
        email: `${uname}@ophelia.local`,
        displayName: `Faction Management ${num}`,
        password: generateStrongPassword('OphFac'),
        roleCode: ROLE_CODES.FACTION_MANAGEMENT,
        gangId: '',
      });
      return;
    }
    const uname = nextAvailableUsername('leader', existing);
    const num = uname.replace('leader', '');
    setForm({
      username: uname,
      email: `${uname}@ophelia.local`,
      displayName: `Gang Leader ${num}`,
      password: generateStrongPassword('OphLdr'),
      roleCode: ROLE_CODES.GANG_LEADER,
      gangId: '',
    });
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const isGlobalRole = GLOBAL_ROLE_CODES.has(form.roleCode);
      const payload = {
        username: form.username.trim(),
        email: form.email.trim(),
        displayName: form.displayName.trim(),
        password: form.password,
        roleCode: form.roleCode,
        gangId: isGlobalRole ? null : form.gangId || null,
      };
      await apiFetch('/users', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return payload;
    },
    onSuccess: (payload) => {
      const roleDef = ROLE_DEFINITIONS.find((r) => r.code === payload.roleCode);
      const gangDef = payload.gangId
        ? gangsQuery.data?.find((g) => g.id === payload.gangId)
        : null;
      setCreatedCreds({
        username: payload.username,
        email: payload.email,
        displayName: payload.displayName,
        password: payload.password,
        roleName: roleDef?.name ?? payload.roleCode,
        gangLabel: gangDef?.label ?? null,
      });
      setCopiedCreds(false);
      setShowCreate(false);
      setForm({
        username: '',
        email: '',
        displayName: '',
        password: '',
        roleCode: 'ADMIN',
        gangId: '',
      });
      setFormError(null);
      void qc.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => setFormError(err instanceof ApiClientError ? err.message : 'Gagal membuat akun.'),
  });

  const statusMutation = useMutation({
    mutationFn: async (p: { id: string; status: 'ACTIVE' | 'DISABLED' }) =>
      apiFetch(`/users/${p.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: p.status }) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['users'] }),
  });

  const isGlobalRole = GLOBAL_ROLE_CODES.has(form.roleCode);

  const handleCopyCredentials = async () => {
    if (!createdCreds) return;
    const loginUrl =
      typeof window !== 'undefined' ? `${window.location.origin}/login` : 'https://gas-ophelia.vercel.app/login';
    const text = [
      `Akses Dashboard Ophelia GAS (${createdCreds.roleName}${createdCreds.gangLabel ? ` - ${createdCreds.gangLabel}` : ''})`,
      `URL Login: ${loginUrl}`,
      `Username: ${createdCreds.username}`,
      `Password: ${createdCreds.password}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCreds(true);
      window.setTimeout(() => setCopiedCreds(false), 2500);
    } catch {
      // Fallback ignored if clipboard permission unavailable
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="User Management"
        description="Kelola dan generate akun akses dashboard untuk Administrator, Faction Management, Gang Leader, dan Member."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => applyPreset('ADMIN')}>
              <ShieldCheck size={15} /> Generate Administrator
            </Button>
            <Button variant="secondary" size="sm" onClick={() => applyPreset('FACTION_MANAGEMENT')}>
              <UsersThree size={15} /> Generate Faction Mgmt
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setShowCreate((v) => !v);
                setFormError(null);
              }}
            >
              <Plus size={15} /> Tambah User
            </Button>
          </div>
        }
      />

      {/* Copy-Ready Generated Credentials Banner */}
      {createdCreds && (
        <Panel className="border-emerald-500/35 bg-emerald-500/8 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-400">
                <Sparkle size={16} weight="fill" />
                <span>Akun Baru Berhasil Dibuat — Simpan / Kirim ke Admin Terkait</span>
              </div>
              <div className="grid grid-cols-1 gap-x-6 gap-y-1 font-mono text-xs text-[var(--text-primary)] sm:grid-cols-2">
                <div>
                  <span className="text-[var(--text-secondary)]">Role: </span>
                  {createdCreds.roleName}
                  {createdCreds.gangLabel ? ` (${createdCreds.gangLabel})` : ' (Global)'}
                </div>
                <div>
                  <span className="text-[var(--text-secondary)]">Nama: </span>
                  {createdCreds.displayName}
                </div>
                <div>
                  <span className="text-[var(--text-secondary)]">Username: </span>
                  <strong>{createdCreds.username}</strong>
                </div>
                <div>
                  <span className="text-[var(--text-secondary)]">Password: </span>
                  <strong>{createdCreds.password}</strong>
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button size="sm" variant="primary" onClick={() => void handleCopyCredentials()}>
                {copiedCreds ? <Check size={14} weight="bold" /> : <Copy size={14} />}
                {copiedCreds ? 'Tersalin' : 'Salin Info Login'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCreatedCreds(null)}>
                Tutup
              </Button>
            </div>
          </div>
        </Panel>
      )}

      {showCreate && (
        <Panel className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Buat / Generate Akun Dashboard Baru</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Klik tombol preset untuk mengisi username &amp; password kuat otomatis, lalu ubah nama sesuai kebutuhan.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button type="button" size="sm" variant="secondary" onClick={() => applyPreset('ADMIN')}>
                Preset Admin
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => applyPreset('FACTION_MANAGEMENT')}
              >
                Preset Faction Mgmt
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => applyPreset('GANG_LEADER')}
              >
                Preset Gang Leader
              </Button>
            </div>
          </div>

          {formError && <p className="mt-3 text-xs text-rose-400">{formError}</p>}

          <form
            className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            <Input
              label="Username"
              placeholder="admin_ophelia"
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              required
            />
            <Input
              label="Email"
              type="email"
              placeholder="admin@ophelia.local"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              required
            />
            <Input
              label="Nama Tampilan"
              placeholder="Administrator Ophelia"
              value={form.displayName}
              onChange={(e) => setForm({ ...form, displayName: e.target.value })}
              required
            />

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="create-user-password"
                  className="text-xs font-medium text-[var(--text-primary)]"
                >
                  Kata Sandi Awal
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setForm({
                      ...form,
                      password: generateStrongPassword(
                        form.roleCode === ROLE_CODES.FACTION_MANAGEMENT ? 'OphFac' : 'OphAdm'
                      ),
                    })
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-primary)] hover:underline cursor-pointer"
                >
                  <ArrowsClockwise size={12} />
                  Acak Password
                </button>
              </div>
              <div className="relative">
                <input
                  id="create-user-password"
                  type={showPassword ? 'text' : 'password'}
                  minLength={8}
                  placeholder="Min. 8 karakter"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  required
                  className="h-9 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pl-3 pr-10 font-mono text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 focus:border-[var(--accent-primary)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {showPassword ? <EyeSlash size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <Select
              label="Role"
              value={form.roleCode}
              onChange={(e) =>
                setForm({
                  ...form,
                  roleCode: e.target.value,
                  gangId: GLOBAL_ROLE_CODES.has(e.target.value) ? '' : form.gangId,
                })
              }
            >
              {ROLE_DEFINITIONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
            </Select>

            <Select
              label="Scope Gang (Khusus Leader/Co-Leader)"
              value={isGlobalRole ? '' : form.gangId}
              disabled={isGlobalRole}
              onChange={(e) => setForm({ ...form, gangId: e.target.value })}
            >
              <option value="">
                {isGlobalRole ? 'Global (Semua Gang Otomatis)' : 'Pilih Gang...'}
              </option>
              {gangsQuery.data?.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </Select>

            <div className="md:col-span-3 flex gap-2">
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? 'Menyimpan...' : 'Simpan & Generate Akun'}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setShowCreate(false)}>
                Batal
              </Button>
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
                        <div className="font-mono text-xs text-[var(--text-secondary)]">
                          {u.username} · {u.email}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {u.roles.map((r, i) => (
                          <div key={i}>
                            {r.roleName}
                            {r.gangLabel ? ` (${r.gangLabel})` : ''}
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
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => statusMutation.mutate({ id: u.id, status: 'ACTIVE' })}
                          >
                            Aktifkan / Unlock
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => statusMutation.mutate({ id: u.id, status: 'DISABLED' })}
                          >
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
