'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DownloadSimple, FileArrowDown } from '@phosphor-icons/react';
import { addCalendarDays, formatWibDateTime, toWibDateString } from '@gas/shared';
import { API_BASE_URL, apiFetch } from '@/lib/api';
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

interface ReportJobRow {
  id: string;
  reportType: string;
  format: 'PDF' | 'XLSX' | 'CSV';
  status: string;
  fileSizeBytes: number | null;
  createdAt: string;
  completedAt: string | null;
  requestedByUser?: { displayName: string };
}

export default function ReportsPage() {
  const qc = useQueryClient();
  const today = toWibDateString(new Date());

  const [reportType, setReportType] = useState('GANG_WEEKLY');
  const [format, setFormat] = useState<'PDF' | 'XLSX' | 'CSV'>('XLSX');
  const [gangId, setGangId] = useState('');
  const [startDate, setStartDate] = useState(addCalendarDays(today, -6));
  const [endDate, setEndDate] = useState(today);

  const gangsQuery = useQuery({
    queryKey: ['gangs', 'reports-select'],
    queryFn: async () => (await apiFetch<Array<{ id: string; label: string }>>('/gangs')).data,
  });

  const jobsQuery = useQuery({
    queryKey: ['reports', 'jobs'],
    queryFn: async () => (await apiFetch<ReportJobRow[]>('/reports/jobs')).data,
    refetchInterval: 4_000,
  });

  const createJobMutation = useMutation({
    mutationFn: async () =>
      apiFetch('/reports/jobs', {
        method: 'POST',
        body: JSON.stringify({
          reportType,
          format,
          gangId: gangId || undefined,
          startDate,
          endDate,
        }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reports', 'jobs'] }),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports & Export"
        description="Buat laporan resmi PDF (10 bagian), Excel multi-sheet (5 sheet), atau CSV sesuai hak akses role."
      />

      <Panel className="p-5">
        <h2 className="text-sm font-semibold">Generate Paket Laporan Baru</h2>
        <form
          className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3 lg:grid-cols-6"
          onSubmit={(e) => {
            e.preventDefault();
            createJobMutation.mutate();
          }}
        >
          <Select label="Jenis Laporan" value={reportType} onChange={(e) => setReportType(e.target.value)}>
            <option value="GANG_DAILY">Gang Daily Report</option>
            <option value="GANG_WEEKLY">Gang Weekly Report</option>
            <option value="GANG_MONTHLY">Gang Monthly Report</option>
            <option value="GLOBAL">Global Attendance Report</option>
            <option value="INACTIVE">Inactive Member Report</option>
            <option value="RANKING">Ranking Report</option>
            <option value="MEMBER">Member Report</option>
          </Select>

          <Select label="Format File" value={format} onChange={(e) => setFormat(e.target.value as any)}>
            <option value="XLSX">Excel (.xlsx — 5 Sheet)</option>
            <option value="PDF">PDF (.pdf — 10 Bagian)</option>
            <option value="CSV">CSV (.csv — UTF-8 BOM)</option>
          </Select>

          <Select label="Gang (Opsional)" value={gangId} onChange={(e) => setGangId(e.target.value)}>
            <option value="">Semua Gang Sesuai Akses</option>
            {gangsQuery.data?.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </Select>

          <Input label="Mulai (WIB)" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
          <Input label="Selesai (WIB)" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />

          <div className="flex items-end">
            <Button type="submit" disabled={createJobMutation.isPending} className="w-full">
              <FileArrowDown size={16} />
              {createJobMutation.isPending ? 'Memproses...' : 'Generate'}
            </Button>
          </div>
        </form>
      </Panel>

      {jobsQuery.error ? (
        <ErrorState message={(jobsQuery.error as Error).message} onRetry={() => void jobsQuery.refetch()} />
      ) : (
        <Panel>
          <div className="border-b border-[var(--border-subtle)] px-4 py-3">
            <h2 className="text-sm font-semibold">Antrean & Riwayat Export (Retensi 24 Jam)</h2>
          </div>
          {jobsQuery.isLoading ? (
            <TableSkeleton rows={5} cols={5} />
          ) : !jobsQuery.data || jobsQuery.data.length === 0 ? (
            <EmptyState
              title="Belum ada laporan yang dibuat"
              description="Pilih jenis laporan dan rentang tanggal di atas untuk menghasilkan PDF, XLSX, atau CSV."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-xs text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-3">Laporan</th>
                    <th className="px-4 py-3">Format</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Dibuat (WIB)</th>
                    <th className="px-4 py-3 text-right">Unduh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {jobsQuery.data.map((j) => (
                    <tr key={j.id}>
                      <td className="px-4 py-3">
                        <div className="font-medium">{j.reportType}</div>
                        <div className="text-xs text-[var(--text-secondary)]">
                          Oleh: {j.requestedByUser?.displayName ?? '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">{j.format}</td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={statusToTone(j.status)}>{j.status}</StatusBadge>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">
                        {formatWibDateTime(j.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {j.status === 'COMPLETED' && (
                          <a
                            href={`${API_BASE_URL}/reports/jobs/${j.id}/download`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <Button variant="secondary" size="sm">
                              <DownloadSimple size={14} />
                              Download
                            </Button>
                          </a>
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
