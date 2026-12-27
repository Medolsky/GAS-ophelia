'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PERMISSIONS } from '@gas/shared';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/components/providers';
import { Button, ErrorState, PageHeader, Panel, StatusBadge, TableSkeleton } from '@/components/ui/primitives';

interface RolesResponse {
  roles: Array<{
    id: string;
    code: string;
    name: string;
    hierarchyLevel: number;
    userCount: number;
    permissions: string[];
  }>;
  catalog: Array<{ id: string; code: string; module: string; description: string }>;
}

export default function RolesPage() {
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const canEdit = hasPermission(PERMISSIONS.ROLES_MANAGE);
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [draftPerms, setDraftPerms] = useState<string[] | null>(null);

  const rolesQuery = useQuery({
    queryKey: ['roles'],
    queryFn: async () => (await apiFetch<RolesResponse>('/roles')).data,
  });

  const saveMutation = useMutation({
    mutationFn: async (p: { roleId: string; permissionCodes: string[] }) =>
      apiFetch(`/roles/${p.roleId}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({ permissionCodes: p.permissionCodes }),
      }),
    onSuccess: () => {
      setDraftPerms(null);
      qc.invalidateQueries({ queryKey: ['roles'] });
    },
  });

  const roles = rolesQuery.data?.roles ?? [];
  const catalog = rolesQuery.data?.catalog ?? [];
  const activeRole = roles.find((r) => r.id === selectedRoleId) ?? roles[0];
  const currentPerms = draftPerms ?? activeRole?.permissions ?? [];

  const togglePerm = (code: string) => {
    if (!canEdit || !activeRole || activeRole.code === 'SUPER_ADMIN') return;
    const set = new Set(currentPerms);
    if (set.has(code)) set.delete(code);
    else set.add(code);
    setDraftPerms(Array.from(set));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Roles & Permissions (RBAC)"
        description="Seluruh permission ditegakkan langsung di backend Fastify serta diisolasi berdasarkan gang scope."
      />

      {rolesQuery.error ? (
        <ErrorState message={(rolesQuery.error as Error).message} onRetry={() => void rolesQuery.refetch()} />
      ) : rolesQuery.isLoading ? (
        <Panel><TableSkeleton rows={6} cols={4} /></Panel>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Panel className="divide-y divide-[var(--border-subtle)] lg:col-span-4">
            {roles.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setSelectedRoleId(r.id);
                  setDraftPerms(null);
                }}
                className={`flex w-full items-center justify-between px-4 py-3.5 text-left transition-colors cursor-pointer ${
                  activeRole?.id === r.id ? 'bg-[var(--accent-primary)]/10' : 'hover:bg-[var(--bg-elevated)]/50'
                }`}
              >
                <div>
                  <div className="text-sm font-medium">{r.name}</div>
                  <div className="font-mono text-xs text-[var(--text-secondary)]">
                    {r.code} · Level {r.hierarchyLevel}
                  </div>
                </div>
                <StatusBadge tone="neutral">{r.permissions.length} izin</StatusBadge>
              </button>
            ))}
          </Panel>

          <Panel className="p-5 lg:col-span-8">
            {activeRole && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
                  <div>
                    <h2 className="text-sm font-semibold">{activeRole.name}</h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Digunakan oleh {activeRole.userCount} akun.
                    </p>
                  </div>
                  {canEdit && draftPerms && activeRole.code !== 'SUPER_ADMIN' && (
                    <Button
                      size="sm"
                      disabled={saveMutation.isPending}
                      onClick={() => saveMutation.mutate({ roleId: activeRole.id, permissionCodes: draftPerms })}
                    >
                      Simpan Perubahan Izin
                    </Button>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {catalog.map((perm) => {
                    const checked = currentPerms.includes(perm.code);
                    return (
                      <label
                        key={perm.code}
                        className="flex items-start gap-2.5 rounded-md border border-[var(--border-subtle)] p-2.5 text-xs cursor-pointer hover:bg-[var(--bg-elevated)]/40"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!canEdit || activeRole.code === 'SUPER_ADMIN'}
                          onChange={() => togglePerm(perm.code)}
                          className="mt-0.5"
                        />
                        <div>
                          <div className="font-mono font-medium">{perm.code}</div>
                          <div className="text-[var(--text-secondary)]">{perm.description}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}
