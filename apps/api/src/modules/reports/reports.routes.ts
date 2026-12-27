// apps/api/src/modules/reports/reports.routes.ts

import { createReadStream, existsSync } from 'node:fs';
import { basename } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { prisma } from '@gas/db';
import {
  addCalendarDays,
  createReportJobSchema,
  PERMISSIONS,
  toWibDateString,
} from '@gas/shared';
import { recordAuditLog } from '../../lib/audit-logger.js';
import { AppError, ok } from '../../lib/errors.js';
import {
  assertGangScope,
  requireAnyPermission,
} from '../../plugins/auth-context.js';
import {
  generateCsvString,
  generatePdfFile,
  generateXlsxFile,
  type ExportFilters,
} from './export.service.js';

export async function reportsRoutes(app: FastifyInstance) {
  app.get(
    '/reports/export',
    {
      preHandler: [
        requireAnyPermission(PERMISSIONS.REPORTS_EXPORT_GLOBAL, PERMISSIONS.REPORTS_EXPORT_OWN_GANG),
      ],
    },
    async (request, reply) => {
      const user = request.authUser!;
      const q = request.query as {
        format?: 'csv' | 'CSV';
        reportType?: string;
        gangId?: string;
        playerId?: string;
        startDate?: string;
        endDate?: string;
        status?: string;
      };

      const today = toWibDateString(new Date());
      const endDate = q.endDate ?? today;
      const startDate = q.startDate ?? addCalendarDays(endDate, -6);

      if (q.gangId) assertGangScope(user, q.gangId);
      if (user.scope.type !== 'GLOBAL' && !q.gangId && user.scope.gangIds.length === 0) {
        throw new AppError(403, 'FORBIDDEN_GANG_SCOPE', 'Anda hanya dapat mengekspor data gang sendiri.');
      }

      const filters: ExportFilters = {
        reportType: q.reportType ?? 'ATTENDANCE_EXPORT',
        startDate,
        endDate,
        gangId: q.gangId,
        gangIds: user.scope.type === 'GLOBAL' ? undefined : user.scope.gangIds,
        playerId: q.playerId,
        status: q.status,
        generatedByName: user.displayName,
      };

      const csv = await generateCsvString(filters);
      await recordAuditLog({
        actorUserId: user.id,
        action: 'REPORT_EXPORT_CSV',
        targetType: 'Report',
        targetId: `${startDate}_${endDate}`,
        newValue: filters,
        ipAddress: request.ip,
      });

      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header(
        'Content-Disposition',
        `attachment; filename="gas-attendance-${startDate}-to-${endDate}.csv"`
      );
      return reply.send(csv);
    }
  );

  app.get(
    '/reports/jobs',
    {
      preHandler: [
        requireAnyPermission(PERMISSIONS.REPORTS_EXPORT_GLOBAL, PERMISSIONS.REPORTS_EXPORT_OWN_GANG),
      ],
    },
    async (request) => {
      const user = request.authUser!;
      const isGlobal = user.permissions.has(PERMISSIONS.REPORTS_EXPORT_GLOBAL);
      const jobs = await prisma.reportJob.findMany({
        where: isGlobal ? {} : { requestedBy: user.id },
        include: { requestedByUser: { select: { id: true, displayName: true } } },
        orderBy: { createdAt: 'desc' },
        take: 40,
      });

      return ok(
        jobs.map((j) => ({
          ...j,
          fileSizeBytes: j.fileSizeBytes !== null ? Number(j.fileSizeBytes) : null,
        }))
      );
    }
  );

  app.post(
    '/reports/jobs',
    {
      preHandler: [
        requireAnyPermission(PERMISSIONS.REPORTS_EXPORT_GLOBAL, PERMISSIONS.REPORTS_EXPORT_OWN_GANG),
      ],
    },
    async (request, reply) => {
      const user = request.authUser!;
      const body = createReportJobSchema.parse(request.body);

      if (body.gangId) assertGangScope(user, body.gangId);
      if (body.reportType === 'GLOBAL' && !user.permissions.has(PERMISSIONS.REPORTS_EXPORT_GLOBAL)) {
        throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Anda tidak memiliki izin membuat laporan global.');
      }

      const server = await prisma.server.findFirst({ where: { status: 'ACTIVE' } });
      if (!server) throw new AppError(400, 'SERVER_NOT_FOUND', 'Belum ada server aktif.');

      const job = await prisma.reportJob.create({
        data: {
          serverId: server.id,
          requestedBy: user.id,
          reportType: body.reportType,
          format: body.format,
          filtersJson: body,
          status: 'QUEUED',
        },
      });

      const filters: ExportFilters = {
        reportType: body.reportType,
        startDate: body.startDate,
        endDate: body.endDate,
        gangId: body.gangId,
        gangIds: user.scope.type === 'GLOBAL' ? undefined : user.scope.gangIds,
        playerId: body.playerId,
        status: body.status,
        generatedByName: user.displayName,
      };

      // Asynchronous background generation without blocking HTTP response
      setImmediate(async () => {
        try {
          await prisma.reportJob.update({
            where: { id: job.id },
            data: { status: 'PROCESSING' },
          });

          let filePath: string;
          let sizeBytes: number;
          if (body.format === 'XLSX') {
            ({ filePath, sizeBytes } = await generateXlsxFile(job.id, filters));
          } else if (body.format === 'PDF') {
            ({ filePath, sizeBytes } = await generatePdfFile(job.id, filters));
          } else {
            const { mkdirSync, writeFileSync, statSync } = await import('node:fs');
            const { resolve, join } = await import('node:path');
            const { env } = await import('../../config/env.js');
            const csv = await generateCsvString(filters);
            const dir = resolve(env.EXPORT_STORAGE_DIR);
            mkdirSync(dir, { recursive: true });
            filePath = join(dir, `gas-report-${job.id}.csv`);
            writeFileSync(filePath, csv, 'utf8');
            sizeBytes = statSync(filePath).size;
          }

          await prisma.reportJob.update({
            where: { id: job.id },
            data: {
              status: 'COMPLETED',
              filePath,
              fileSizeBytes: BigInt(sizeBytes),
              completedAt: new Date(),
              expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            },
          });
        } catch (err) {
          await prisma.reportJob.update({
            where: { id: job.id },
            data: {
              status: 'FAILED',
              errorMessage: err instanceof Error ? err.message : 'Gagal membuat file laporan',
            },
          });
        }
      });

      await recordAuditLog({
        actorUserId: user.id,
        action: 'REPORT_JOB_CREATE',
        targetType: 'ReportJob',
        targetId: job.id,
        newValue: body,
        ipAddress: request.ip,
      });

      return reply.status(202).send(ok(job));
    }
  );

  app.get(
    '/reports/jobs/:jobId',
    {
      preHandler: [
        requireAnyPermission(PERMISSIONS.REPORTS_EXPORT_GLOBAL, PERMISSIONS.REPORTS_EXPORT_OWN_GANG),
      ],
    },
    async (request) => {
      const { jobId } = request.params as { jobId: string };
      const job = await prisma.reportJob.findUnique({ where: { id: jobId } });
      if (!job) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Report job tidak ditemukan.');

      const user = request.authUser!;
      if (job.requestedBy !== user.id && !user.permissions.has(PERMISSIONS.REPORTS_EXPORT_GLOBAL)) {
        throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Anda tidak memiliki akses ke laporan ini.');
      }

      return ok({
        ...job,
        fileSizeBytes: job.fileSizeBytes !== null ? Number(job.fileSizeBytes) : null,
      });
    }
  );

  app.get(
    '/reports/jobs/:jobId/download',
    {
      preHandler: [
        requireAnyPermission(PERMISSIONS.REPORTS_EXPORT_GLOBAL, PERMISSIONS.REPORTS_EXPORT_OWN_GANG),
      ],
    },
    async (request, reply) => {
      const { jobId } = request.params as { jobId: string };
      const job = await prisma.reportJob.findUnique({ where: { id: jobId } });
      if (!job || job.status !== 'COMPLETED' || !job.filePath || !existsSync(job.filePath)) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'File laporan belum siap atau sudah kedaluwarsa.');
      }

      const user = request.authUser!;
      if (job.requestedBy !== user.id && !user.permissions.has(PERMISSIONS.REPORTS_EXPORT_GLOBAL)) {
        throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Akses unduhan ditolak.');
      }

      const mime =
        job.format === 'PDF'
          ? 'application/pdf'
          : job.format === 'XLSX'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'text/csv; charset=utf-8';

      reply.header('Content-Type', mime);
      reply.header('Content-Disposition', `attachment; filename="${basename(job.filePath)}"`);
      return reply.send(createReadStream(job.filePath));
    }
  );
}
