'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DownloadSimple, Plus } from '@phosphor-icons/react';
import {
  addCalendarDays,
  formatDuration,
  getActiveAttendanceDateWib,
  isWithinAttendanceWindowWib,
  PERMISSIONS,
  toWibDateString,
} from '@gas/shared';
import { API_BASE_URL, apiFetch, buildQueryString } from '@/lib/api';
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
  statusToTone,
  TableSkeleton,
} from '@/components/ui/primitives';

type TabMode = 'daily' | 'weekly' | 'monthly' | 'custom' | 'exemptions';

export default function AttendancePage() {
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const now = new Date();
  const today = toWibDateString(now);
  const activeShiftDate = getActiveAttendanceDateWib(now);
  const isAttendanceOpenNow = isWithinAttendanceWindowWib(now);

  const [tab, setTab] = useState<TabMode>('daily');
  const [date, setDate] = useState(activeShiftDate);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [startDate, setStartDate] = useState(addCalendarDays(today, -6));
  const [endDate, setEndDate] = useState(today);
  const [gangId, setGangId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');

  // Exemption form
  const [exForm, setExForm] = useState({ playerId: '', gangId: '', startDate: today, endDate: today, reason: '' });
  const [showExForm, setShowExForm] = useState(false);

  const canApproveEx = hasPermission(PERMISSIONS.EXEMPTIONS_APPROVE);
  const canRequestEx = hasPermission(PERMISSIONS.EXEMPTIONS_REQUEST) || canApproveEx;
  const canExport =
    hasPermission(PERMISSIONS.REPORTS_EXPORT_GLOBAL) || hasPermission(PERMISSIONS.REPORTS_EXPORT_OWN_GANG);

  const gangsQuery = useQuery({
    queryKey: ['gangs', 'select'],
    queryFn: async () => (await apiFetch<Array<{ id: string; label: string }>>('/gangs')).data,
  });

  const playersQuery = useQuery({
    queryKey: ['players', 'exemption-select', exForm.gangId],
    enabled: showExForm,
    queryFn: async () =>
      (await apiFetch<Array<{ id: string; characterName: string; citizenId: string }>>(
        `/players${buildQueryString({ gangId: exForm.gangId, limit: 100 })}`
      )).data,
  });

  const attendanceQuery = useQuery({
    queryKey: ['attendance', tab, { date, month, startDate, endDate, gangId, statusFilter, search }],
    enabled: tab !== 'exemptions',
    queryFn: async () => {
      if (tab === 'daily') {
        return (await apiFetch<{
          date: string;
          summary: { totalMembers: number; present: number; absent: number; exempt: number; totalPlaytimeSec: number; attendanceRate: number };
          records: Array<{
            id: string;
            player: { id: string; citizenId: string; characterName: string };
            gang: { id: string; label: string };
            totalPlaytimeSec: number;
            sessionCount: number;
            status: string;
          }>;
        }>(`/attendance/daily${buildQueryString({ date, gangId, status: statusFilter, search })}`)).data;
      }
      const path =
        tab === 'weekly'
          ? `/attendance/weekly${buildQueryString({ date, gangId, search })}`
          : tab === 'monthly'
            ? `/attendance/monthly${buildQueryString({ month, gangId, search })}`
            : `/attendance/custom${buildQueryString({ startDate, endDate, gangId, search })}`;
      return (await apiFetch<{
        range: { startDate: string; endDate: string };
        summary: { memberCount: number; totalPlaytimeSec: number; avgAttendanceRate: number; totalSessions: number };
        records: Array<{
          player: { id: string; citizenId: string; characterName: string };
          gang: { id: string; label: string };
          totalPlaytimeSec: number;
          presentDays: number;
          absentDays: number;
          exemptDays: number;
          attendanceRate: number;
          sessionCount: number;
        }>;
      }>(path)).data;
    },
  });

  const exemptionsQuery = useQuery({
    queryKey: ['exemptions', gangId],
    enabled: tab === 'exemptions',
    queryFn: async () =>
      (await apiFetch<
        Array<{
          id: string;
          player: { id: string; characterName: string; citizenId: string };
          gang: { id: string; label: string };
          startDate: string;
          endDate: string;
          reason: string;
          status: string;
          requestedByUser: { displayName: string };
          approvedByUser: { displayName: string } | null;
        }>
      >(`/exemptions${buildQueryString({ gangId })}`)).data,
  });

  const createExMutation = useMutation({
    mutationFn: async () =>
      apiFetch('/exemptions', {
        method: 'POST',
        body: JSON.stringify(exForm),
      }),
    onSuccess: () => {
      setShowExForm(false);
      setExForm({ playerId: '', gangId: '', startDate: today, endDate: today, reason: '' });
      qc.invalidateQueries({ queryKey: ['exemptions'] });
      qc.invalidateQueries({ queryKey: ['attendance'] });
    },
  });

  const reviewExMutation = useMutation({
    mutationFn: async (p: { id: string; status: 'APPROVED' | 'REJECTED' | 'REVOKED' }) =>
      apiFetch(`/exemptions/${p.id}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ status: p.status }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['exemptions'] });
      qc.invalidateQueries({ queryKey: ['attendance'] });
    },
  });

  const handleCsvExport = () => {
    const s = tab === 'daily' ? date : tab === 'custom' ? startDate : addCalendarDays(today, -6);
    const e = tab === 'daily' ? date : tab === 'custom' ? endDate : today;
    const url = `${API_BASE_URL}/reports/export${buildQueryString({
      format: 'csv',
      startDate: s,
      endDate: e,
      gangId,
      status: statusFilter,
    })}`;
    window.open(url, '_blank');
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance Management"
        description="Audit kehadiran harian (jam absensi 19:00 – 02:00 WIB), mingguan, bulanan, rentang kustom, dan pengecualian absensi."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={isAttendanceOpenNow ? 'present' : 'neutral'} liveDot={isAttendanceOpenNow}>
              Jam Absensi: 19:00 – 02:00 WIB
            </StatusBadge>
            {canExport && (
              <Button variant="secondary" size="sm" onClick={handleCsvExport}>
                <DownloadSimple size={15} />
                Export CSV
              </Button>
            )}
            {canRequestEx && (
              <Button
                size="sm"
                onClick={() => {
                  setTab('exemptions');
                  setShowExForm(true);
                }}
              >
                <Plus size={15} />
                {canApproveEx ? 'Beri Izin / Exempt' : 'Ajukan Izin'}
              </Button>
            )}
          </div>
        }
      />

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-[var(--border-subtle)]">
        {(
          [
            ['daily', 'Daily'],
            ['weekly', 'Weekly'],
            ['monthly', 'Monthly'],
            ['custom', 'Custom Period'],
            ['exemptions', 'Exemptions'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`border-b-2 px-4 py-2.5 text-sm font-medium cursor-pointer ${
              tab === key
                ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Filters */}
      {tab !== 'exemptions' && (
        <div className="flex flex-wrap items-end gap-3">
          {(tab === 'daily' || tab === 'weekly') && (
            <Input
              label={tab === 'daily' ? 'Tanggal (WIB)' : 'Tanggal Acuan Minggu'}
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          )}
          {tab === 'monthly' && (
            <Input
              label="Bulan (WIB)"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          )}
          {tab === 'custom' && (
            <>
              <Input label="Dari Tanggal" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              <Input label="Sampai Tanggal" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </>
          )}
          <Select label="Gang" value={gangId} onChange={(e) => setGangId(e.target.value)}>
            <option value="">Semua Gang</option>
            {gangsQuery.data?.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </Select>
          {tab === 'daily' && (
            <Select label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">Semua</option>
              <option value="PRESENT">Present</option>
              <option value="PARTIAL">Partial</option>
              <option value="ABSENT">Absent</option>
              <option value="EXEMPT">Exempt</option>
            </Select>
          )}
          <div className="min-w-[200px] flex-1">
            <Input
              label="Cari Anggota"
              placeholder="Nama karakter atau Citizen ID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
      )}

      {/* Exemptions Tab */}
      {tab === 'exemptions' ? (
        <div className="space-y-4">
          {showExForm && canRequestEx && (
            <Panel className="p-5">
              <h2 className="text-sm font-semibold">
                {canApproveEx ? 'Buat Pengecualian Absensi (Langsung Disetujui)' : 'Ajukan Permohonan Izin Anggota'}
              </h2>
              <form
                className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  createExMutation.mutate();
                }}
              >
                <Select
                  label="Gang"
                  value={exForm.gangId}
                  onChange={(e) => setExForm({ ...exForm, gangId: e.target.value, playerId: '' })}
                  required
                >
                  <option value="">Pilih Gang</option>
                  {gangsQuery.data?.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Karakter Anggota"
                  value={exForm.playerId}
                  onChange={(e) => setExForm({ ...exForm, playerId: e.target.value })}
                  required
                >
                  <option value="">Pilih Anggota</option>
                  {playersQuery.data?.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.characterName} ({p.citizenId})
                    </option>
                  ))}
                </Select>
                <Input
                  label="Alasan Izin"
                  placeholder="Cuti kuliah / dinas luar kota"
                  value={exForm.reason}
                  onChange={(e) => setExForm({ ...exForm, reason: e.target.value })}
                  required
                />
                <Input
                  label="Tanggal Mulai (WIB)"
                  type="date"
                  value={exForm.startDate}
                  onChange={(e) => setExForm({ ...exForm, startDate: e.target.value })}
                  required
                />
                <Input
                  label="Tanggal Selesai (WIB)"
                  type="date"
                  value={exForm.endDate}
                  onChange={(e) => setExForm({ ...exForm, endDate: e.target.value })}
                  required
                />
                <div className="flex items-end gap-2">
                  <Button type="submit" disabled={createExMutation.isPending}>
                    Simpan Izin
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => setShowExForm(false)}>
                    Batal
                  </Button>
                </div>
              </form>
            </Panel>
          )}

          <Panel>
            {exemptionsQuery.isLoading ? (
              <TableSkeleton rows={5} cols={5} />
            ) : !exemptionsQuery.data || exemptionsQuery.data.length === 0 ? (
              <EmptyState
                title="Belum ada data pengecualian absensi"
                description="Pengecualian izin yang disetujui otomatis mengecualikan tanggal tersebut dari perhitungan absen dan inaktivitas."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-xs text-[var(--text-secondary)]">
                    <tr>
                      <th className="px-4 py-3">Anggota & Gang</th>
                      <th className="px-4 py-3">Rentang Tanggal (WIB)</th>
                      <th className="px-4 py-3">Alasan</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Tindakan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {exemptionsQuery.data.map((ex) => (
                      <tr key={ex.id}>
                        <td className="px-4 py-3">
                          <div className="font-medium">{ex.player.characterName}</div>
                          <div className="text-xs text-[var(--text-secondary)]">{ex.gang.label}</div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">
                          {ex.startDate} s.d. {ex.endDate}
                        </td>
                        <td className="px-4 py-3 text-xs text-[var(--text-secondary)]">{ex.reason}</td>
                        <td className="px-4 py-3">
                          <StatusBadge tone={statusToTone(ex.status)}>{ex.status}</StatusBadge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {canApproveEx && ex.status === 'PENDING' && (
                            <div className="inline-flex gap-1.5">
                              <Button
                                size="sm"
                                onClick={() => reviewExMutation.mutate({ id: ex.id, status: 'APPROVED' })}
                              >
                                Setujui
                              </Button>
                              <Button
                                size="sm"
                                variant="danger"
                                onClick={() => reviewExMutation.mutate({ id: ex.id, status: 'REJECTED' })}
                              >
                                Tolak
                              </Button>
                            </div>
                          )}
                          {canApproveEx && ex.status === 'APPROVED' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => reviewExMutation.mutate({ id: ex.id, status: 'REVOKED' })}
                            >
                              Cabut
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
        </div>
      ) : attendanceQuery.error ? (
        <ErrorState message={(attendanceQuery.error as Error).message} onRetry={() => void attendanceQuery.refetch()} />
      ) : (
        <Panel>
          {attendanceQuery.isLoading ? (
            <TableSkeleton rows={7} cols={6} />
          ) : !attendanceQuery.data || attendanceQuery.data.records.length === 0 ? (
            <EmptyState
              title="Tidak ada catatan absensi pada periode ini"
              description="Sesuaikan tanggal/gang atau tunggu sesi bermain pertama terekam dari server FiveM."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-xs text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-3">Karakter</th>
                    <th className="px-4 py-3">Gang</th>
                    <th className="px-4 py-3">Playtime</th>
                    <th className="px-4 py-3">Sesi</th>
                    <th className="px-4 py-3">{tab === 'daily' ? 'Status' : 'Hadir / Izin / Rate'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {attendanceQuery.data.records.map((rec: any, idx: number) => (
                    <tr key={rec.id ?? `${rec.player.id}-${idx}`} className="hover:bg-[var(--bg-elevated)]/40">
                      <td className="px-4 py-3">
                        <Link href={`/members/${rec.player.id}`} className="font-medium hover:text-[var(--accent-primary)]">
                          {rec.player.characterName}
                        </Link>
                        <div className="font-mono text-xs text-[var(--text-secondary)]">{rec.player.citizenId}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">{rec.gang.label}</td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">
                        {formatDuration(rec.totalPlaytimeSec)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">{rec.sessionCount}</td>
                      <td className="px-4 py-3">
                        {tab === 'daily' ? (
                          <StatusBadge tone={statusToTone(rec.status)}>{rec.status}</StatusBadge>
                        ) : (
                          <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                            <span className="text-emerald-500">{rec.presentDays}h</span>
                            <span className="text-slate-400">{rec.exemptDays}i</span>
                            <StatusBadge tone={rec.attendanceRate >= 70 ? 'present' : 'warning'}>
                              {rec.attendanceRate}%
                            </StatusBadge>
                          </div>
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
