// apps/api/src/modules/reports/export.service.ts
// Generates CSV (UTF-8 BOM), 5-sheet XLSX (ExcelJS), and 10-section PDF (PDFKit)

import { createWriteStream, mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { prisma } from '@gas/db';
import {
  formatDuration,
  formatSqlDate,
  formatWibDateTime,
  parseSqlDate,
} from '@gas/shared';
import { env } from '../../config/env.js';
import {
  computeInactivityList,
  computeMemberRanking,
} from '../attendance/attendance.engine.js';

export interface ExportFilters {
  reportType: string;
  startDate: string;
  endDate: string;
  gangId?: string;
  gangIds?: string[];
  playerId?: string;
  status?: string;
  generatedByName: string;
}

async function gatherReportDataset(filters: ExportFilters) {
  const startSql = parseSqlDate(filters.startDate);
  const endSql = parseSqlDate(filters.endDate);

  const scopedGangIds = filters.gangId
    ? [filters.gangId]
    : filters.gangIds && filters.gangIds.length > 0
      ? filters.gangIds
      : undefined;

  const [gangs, dailyRows, sessions, ranking, inactivity] = await Promise.all([
    prisma.gang.findMany({
      where: scopedGangIds ? { id: { in: scopedGangIds } } : { isArchived: false },
      include: { _count: { select: { currentMembers: true } } },
    }),
    prisma.attendanceDaily.findMany({
      where: {
        attendanceDate: { gte: startSql, lte: endSql },
        ...(scopedGangIds ? { gangId: { in: scopedGangIds } } : {}),
        ...(filters.playerId ? { playerId: filters.playerId } : {}),
        ...(filters.status ? { status: filters.status as 'PRESENT' | 'PARTIAL' | 'ABSENT' | 'EXEMPT' } : {}),
      },
      include: { player: true, gang: true },
      orderBy: [{ attendanceDate: 'desc' }, { totalPlaytimeSec: 'desc' }],
    }),
    prisma.session.findMany({
      where: {
        loginAt: { gte: startSql },
        status: { not: 'INVALID' },
        ...(scopedGangIds ? { gangId: { in: scopedGangIds } } : {}),
        ...(filters.playerId ? { playerId: filters.playerId } : {}),
      },
      include: { player: true, gang: true },
      orderBy: { loginAt: 'desc' },
      take: 2000,
    }),
    computeMemberRanking({
      startDate: filters.startDate,
      endDate: filters.endDate,
      gangIds: scopedGangIds,
      metric: 'total_playtime',
      limit: 100,
    }),
    computeInactivityList({
      gangIds: scopedGangIds,
    }),
  ]);

  const totalPlaytimeSec = dailyRows.reduce((s, r) => s + r.totalPlaytimeSec, 0);
  const presentCount = dailyRows.filter((r) => r.status === 'PRESENT').length;
  const exemptCount = dailyRows.filter((r) => r.status === 'EXEMPT').length;
  const absentCount = dailyRows.filter((r) => r.status === 'ABSENT' || r.status === 'PARTIAL').length;

  return {
    gangs,
    dailyRows,
    sessions,
    ranking,
    inactivity,
    summary: {
      totalGangs: gangs.length,
      totalMembers: gangs.reduce((s, g) => s + g._count.currentMembers, 0),
      totalPlaytimeSec,
      presentCount,
      absentCount,
      exemptCount,
      totalRecords: dailyRows.length,
    },
  };
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function generateCsvString(filters: ExportFilters): Promise<string> {
  const data = await gatherReportDataset(filters);
  const headers = [
    'Tanggal (WIB)',
    'Gang',
    'Citizen ID',
    'Nama Karakter',
    'Playtime (Detik)',
    'Playtime',
    'Jumlah Sesi',
    'Status Kehadiran',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of data.dailyRows) {
    lines.push(
      [
        formatSqlDate(row.attendanceDate),
        row.gang.label,
        row.player.citizenId,
        row.player.characterName,
        row.totalPlaytimeSec,
        formatDuration(row.totalPlaytimeSec),
        row.sessionCount,
        row.status,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  // UTF-8 BOM for clean Excel compatibility on Windows
  return `\uFEFF${lines.join('\r\n')}`;
}

export async function generateXlsxFile(jobId: string, filters: ExportFilters): Promise<{ filePath: string; sizeBytes: number }> {
  const data = await gatherReportDataset(filters);
  const storageDir = resolve(env.EXPORT_STORAGE_DIR);
  mkdirSync(storageDir, { recursive: true });
  const filePath = join(storageDir, `gas-report-${jobId}.xlsx`);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Gang Attendance System';
  workbook.created = new Date();

  // Sheet 1: Summary
  const s1 = workbook.addWorksheet('Summary');
  s1.columns = [
    { header: 'Field', key: 'field', width: 28 },
    { header: 'Value', key: 'value', width: 42 },
  ];
  s1.addRows([
    { field: 'Report Type', value: filters.reportType },
    { field: 'Period (WIB)', value: `${filters.startDate} s.d. ${filters.endDate}` },
    { field: 'Generated At', value: formatWibDateTime(new Date()) },
    { field: 'Generated By', value: filters.generatedByName },
    { field: 'Total Gangs', value: data.summary.totalGangs },
    { field: 'Total Registered Members', value: data.summary.totalMembers },
    { field: 'Total Playtime', value: formatDuration(data.summary.totalPlaytimeSec) },
    { field: 'Present Records', value: data.summary.presentCount },
    { field: 'Absent / Partial Records', value: data.summary.absentCount },
    { field: 'Exempt Records', value: data.summary.exemptCount },
  ]);

  // Sheet 2: Member Attendance
  const s2 = workbook.addWorksheet('Member Attendance');
  s2.views = [{ state: 'frozen', ySplit: 1 }];
  s2.columns = [
    { header: 'Tanggal (WIB)', key: 'date', width: 15 },
    { header: 'Gang', key: 'gang', width: 20 },
    { header: 'Citizen ID', key: 'citizenId', width: 16 },
    { header: 'Nama Karakter', key: 'name', width: 26 },
    { header: 'Playtime', key: 'playtime', width: 14 },
    { header: 'Sesi', key: 'sessions', width: 10 },
    { header: 'Status', key: 'status', width: 14 },
  ];
  for (const r of data.dailyRows) {
    s2.addRow({
      date: formatSqlDate(r.attendanceDate),
      gang: r.gang.label,
      citizenId: r.player.citizenId,
      name: r.player.characterName,
      playtime: formatDuration(r.totalPlaytimeSec),
      sessions: r.sessionCount,
      status: r.status,
    });
  }

  // Sheet 3: Session History
  const s3 = workbook.addWorksheet('Session History');
  s3.views = [{ state: 'frozen', ySplit: 1 }];
  s3.columns = [
    { header: 'Session ID', key: 'id', width: 38 },
    { header: 'Gang', key: 'gang', width: 18 },
    { header: 'Karakter', key: 'name', width: 24 },
    { header: 'Grade', key: 'grade', width: 16 },
    { header: 'Login (WIB)', key: 'login', width: 24 },
    { header: 'Logout (WIB)', key: 'logout', width: 24 },
    { header: 'Durasi', key: 'duration', width: 14 },
    { header: 'Status', key: 'status', width: 14 },
  ];
  for (const s of data.sessions) {
    s3.addRow({
      id: s.id,
      gang: s.gang.label,
      name: s.player.characterName,
      grade: s.gradeName,
      login: formatWibDateTime(s.loginAt),
      logout: formatWibDateTime(s.logoutAt),
      duration: formatDuration(s.durationSec),
      status: s.status,
    });
  }

  // Sheet 4: Gang Ranking
  const s4 = workbook.addWorksheet('Gang Ranking');
  s4.views = [{ state: 'frozen', ySplit: 1 }];
  s4.columns = [
    { header: 'Rank', key: 'rank', width: 8 },
    { header: 'Karakter', key: 'name', width: 24 },
    { header: 'Gang', key: 'gang', width: 18 },
    { header: 'Total Playtime', key: 'playtime', width: 16 },
    { header: 'Hari Hadir', key: 'present', width: 12 },
    { header: 'Attendance Rate', key: 'rate', width: 16 },
    { header: 'Consistency', key: 'consistency', width: 14 },
  ];
  for (const r of data.ranking) {
    s4.addRow({
      rank: r.rank,
      name: r.characterName,
      gang: r.gangLabel,
      playtime: formatDuration(r.totalPlaytimeSec),
      present: r.presentDays,
      rate: `${r.attendanceRate}%`,
      consistency: r.consistencyScore,
    });
  }

  // Sheet 5: Inactive Members
  const s5 = workbook.addWorksheet('Inactive Members');
  s5.views = [{ state: 'frozen', ySplit: 1 }];
  s5.columns = [
    { header: 'Tier', key: 'tier', width: 12 },
    { header: 'Gang', key: 'gang', width: 18 },
    { header: 'Karakter', key: 'name', width: 24 },
    { header: 'Citizen ID', key: 'citizenId', width: 16 },
    { header: 'Terakhir Aktif', key: 'lastActive', width: 16 },
    { header: 'Hari Tidak Aktif', key: 'days', width: 16 },
    { header: 'Izin Aktif', key: 'exempt', width: 16 },
  ];
  for (const row of data.inactivity.filter((i) => i.tier !== 'NORMAL')) {
    s5.addRow({
      tier: row.tier,
      gang: row.gangLabel,
      name: row.characterName,
      citizenId: row.citizenId,
      lastActive: row.lastActiveDate,
      days: row.inactiveDays,
      exempt: row.hasActiveExemption ? `Ya (s.d. ${row.exemptionUntil})` : 'Tidak',
    });
  }

  await workbook.xlsx.writeFile(filePath);
  return { filePath, sizeBytes: statSync(filePath).size };
}

export async function generatePdfFile(jobId: string, filters: ExportFilters): Promise<{ filePath: string; sizeBytes: number }> {
  const data = await gatherReportDataset(filters);
  const storageDir = resolve(env.EXPORT_STORAGE_DIR);
  mkdirSync(storageDir, { recursive: true });
  const filePath = join(storageDir, `gas-report-${jobId}.pdf`);

  await new Promise<void>((resolveDone, rejectDone) => {
    const doc = new PDFDocument({ size: 'A4', margin: 44 });
    const stream = createWriteStream(filePath);
    doc.pipe(stream);

    // 1. Report Title & 2. Reporting Period
    doc.fontSize(18).font('Helvetica-Bold').text('GANG ATTENDANCE SYSTEM — OFFICIAL REPORT');
    doc.moveDown(0.3);
    doc
      .fontSize(10)
      .font('Helvetica')
      .fillColor('#52525B')
      .text(`Report Type: ${filters.reportType}  |  Periode (WIB): ${filters.startDate} s.d. ${filters.endDate}`);
    doc.text(`Generated Date: ${formatWibDateTime(new Date())}  |  Generated By: ${filters.generatedByName}`);
    doc.moveDown(1);

    // 3. Gang Information & 4. Total Members
    doc.fillColor('#09090B').fontSize(13).font('Helvetica-Bold').text('1. Ringkasan Gang & Anggota');
    doc.moveDown(0.3);
    doc.fontSize(10).font('Helvetica');
    const gangNames = data.gangs.map((g) => `${g.label} (${g._count.currentMembers} anggota)`).join(', ') || 'Semua Gang';
    doc.text(`Cakupan Gang: ${gangNames}`);
    doc.text(`Total Gang: ${data.summary.totalGangs}  |  Total Anggota Terdaftar: ${data.summary.totalMembers}`);
    doc.moveDown(0.8);

    // 5. Attendance Summary & 6. Playtime Summary
    doc.fontSize(13).font('Helvetica-Bold').text('2. Ringkasan Kehadiran & Playtime');
    doc.moveDown(0.3);
    doc.fontSize(10).font('Helvetica');
    doc.text(`Total Playtime Periode: ${formatDuration(data.summary.totalPlaytimeSec)}`);
    doc.text(
      `Catatan Hadir: ${data.summary.presentCount}  |  Tidak Hadir/Partial: ${data.summary.absentCount}  |  Izin (Exempt): ${data.summary.exemptCount}`
    );
    doc.moveDown(0.8);

    // 7. Member Ranking
    doc.fontSize(13).font('Helvetica-Bold').text('3. Top Member Ranking');
    doc.moveDown(0.3);
    doc.fontSize(9).font('Helvetica');
    const top15 = data.ranking.slice(0, 15);
    if (top15.length === 0) {
      doc.text('Belum ada data ranking pada periode ini.');
    } else {
      for (const r of top15) {
        doc.text(
          `#${r.rank}  ${r.characterName} (${r.gangLabel}) — ${formatDuration(r.totalPlaytimeSec)} | Hadir: ${r.presentDays} hari | Rate: ${r.attendanceRate}%`
        );
      }
    }
    doc.moveDown(0.8);

    // 8. Inactive Members
    doc.fontSize(13).font('Helvetica-Bold').text('4. Anggota Tidak Aktif (Warning / Inactive / Critical)');
    doc.moveDown(0.3);
    doc.fontSize(9).font('Helvetica');
    const inactives = data.inactivity.filter((i) => i.tier !== 'NORMAL').slice(0, 20);
    if (inactives.length === 0) {
      doc.text('Seluruh anggota aktif sesuai ambang batas.');
    } else {
      for (const item of inactives) {
        doc.text(
          `[${item.tier}] ${item.characterName} (${item.gangLabel}) — ${item.inactiveDays} hari tanpa aktivitas (terakhir: ${item.lastActiveDate})`
        );
      }
    }

    // 9 & 10 Footer metadata
    doc.moveDown(1.2);
    doc
      .fontSize(8)
      .fillColor('#71717A')
      .text(
        `Dokumen ini dihasilkan otomatis oleh Gang Attendance System pada ${formatWibDateTime(new Date())} oleh ${filters.generatedByName}.`
      );

    doc.end();
    stream.on('finish', resolveDone);
    stream.on('error', rejectDone);
  });

  return { filePath, sizeBytes: statSync(filePath).size };
}
