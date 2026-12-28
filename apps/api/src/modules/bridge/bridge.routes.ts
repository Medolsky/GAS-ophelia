// apps/api/src/modules/bridge/bridge.routes.ts
// FiveM Qbox Bridge API endpoints (HMAC authenticated, idempotent, zero duplicate active sessions)

import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { prisma, type IdentifierType, type Prisma } from '@gas/db';
import {
  bridgeCheckpointSchema,
  bridgeEventsBatchSchema,
  bridgeGangsSyncSchema,
  bridgeHeartbeatSchema,
  bridgeReconcileSchema,
  bridgeRegisterSchema,
  bridgeRosterSyncSchema,
  bridgeSessionCloseSchema,
  bridgeSessionStartSchema,
  toWibDateString,
} from '@gas/shared';
import { AppError, ok } from '../../lib/errors.js';
import { sseBus } from '../../lib/sse-bus.js';
import { requireBridgeAuth } from '../../plugins/bridge-auth.js';
import {
  recomputeDailyAttendanceForGang,
  syncSessionDailySegments,
} from '../attendance/attendance.engine.js';
import { dispatchDiscordNotification } from '../discord/notification.service.js';
import { enqueueGangRosterBoard } from '../discord/gang-board.service.js';

async function upsertPlayerAndIdentifiers(
  tx: Prisma.TransactionClient,
  serverId: string,
  character: {
    citizenId: string;
    firstName?: string | null;
    lastName?: string | null;
    characterName: string;
  },
  identifiers: {
    steamHex?: string | null;
    license?: string | null;
    license2?: string | null;
    discordId?: string | null;
    fivemId?: string | null;
  },
  now: Date
) {
  const player = await tx.player.upsert({
    where: { serverId_citizenId: { serverId, citizenId: character.citizenId } },
    update: {
      characterName: character.characterName,
      firstName: character.firstName ?? undefined,
      lastName: character.lastName ?? undefined,
      primaryLicense: identifiers.license ?? undefined,
      lastSeenAt: now,
    },
    create: {
      serverId,
      citizenId: character.citizenId,
      primaryLicense: identifiers.license ?? null,
      characterName: character.characterName,
      firstName: character.firstName ?? null,
      lastName: character.lastName ?? null,
      firstSeenAt: now,
      lastSeenAt: now,
    },
  });

  const pairs: Array<[IdentifierType, string | null]> = [
    ['STEAM_HEX', identifiers.steamHex ?? null],
    ['LICENSE', identifiers.license ?? null],
    ['LICENSE2', identifiers.license2 ?? null],
    ['DISCORD_ID', identifiers.discordId ?? null],
    ['FIVEM_ID', identifiers.fivemId ?? null],
    ['CITIZEN_ID', character.citizenId],
  ];

  for (const [identifierType, identifierValue] of pairs) {
    await tx.playerIdentifier.upsert({
      where: { playerId_identifierType: { playerId: player.id, identifierType } },
      update: { identifierValue, lastSeenAt: now },
      create: {
        playerId: player.id,
        serverId,
        identifierType,
        identifierValue,
        lastSeenAt: now,
      },
    });
  }

  return player;
}

async function handleSessionStartCore(params: {
  serverId: string;
  idempotencyKey: string;
  sessionId: string;
  eventAt: Date;
  bridgeVersion: string;
  character: {
    citizenId: string;
    firstName?: string | null;
    lastName?: string | null;
    characterName: string;
  };
  identifiers: {
    steamHex?: string | null;
    license?: string | null;
    license2?: string | null;
    discordId?: string | null;
    fivemId?: string | null;
  };
  gang: { name: string; label: string; gradeName: string; gradeLevel: number };
}) {
  const existingEvt = await prisma.sessionEvent.findUnique({
    where: {
      serverId_idempotencyKey: {
        serverId: params.serverId,
        idempotencyKey: params.idempotencyKey,
      },
    },
  });

  if (existingEvt) {
    return { deduplicated: true, sessionId: existingEvt.sessionId, status: 'DEDUPLICATED' };
  }

  const normalizedGangKey = params.gang.name.toLowerCase().trim();
  if (!normalizedGangKey || normalizedGangKey === 'none') {
    await prisma.sessionEvent.create({
      data: {
        serverId: params.serverId,
        eventType: 'SESSION_START',
        idempotencyKey: params.idempotencyKey,
        eventAt: params.eventAt,
        payload: { ignored: true, gangKey: normalizedGangKey },
      },
    });
    return { deduplicated: false, ignored: true, reason: 'NO_GANG' };
  }

  // Auto-discover any Qbox gang on first sight; still respect admin pause/archive overrides
  let gang = await prisma.gang.findUnique({
    where: { serverId_gangKey: { serverId: params.serverId, gangKey: normalizedGangKey } },
  });

  if (!gang) {
    gang = await prisma.gang.create({
      data: {
        serverId: params.serverId,
        gangKey: normalizedGangKey,
        label: params.gang.label || normalizedGangKey,
        colorHex: '#3B82F6',
        monitoringEnabled: true,
        isArchived: false,
      },
    });
  }

  if (!gang.monitoringEnabled || gang.isArchived) {
    await prisma.sessionEvent.create({
      data: {
        serverId: params.serverId,
        eventType: 'SESSION_START',
        idempotencyKey: params.idempotencyKey,
        eventAt: params.eventAt,
        payload: { ignored: true, gangKey: normalizedGangKey },
      },
    });
    return { deduplicated: false, ignored: true, reason: 'GANG_NOT_MONITORED' };
  }

  let closedPreviousDates: Array<{ gangId: string; date: string }> = [];
  let membershipAdded = false;

  const result = await prisma.$transaction(async (tx) => {
    const player = await upsertPlayerAndIdentifiers(
      tx,
      params.serverId,
      params.character,
      params.identifiers,
      params.eventAt
    );

    // Sync gang grade dictionary
    await tx.gangGrade.upsert({
      where: { gangId_gradeLevel: { gangId: gang.id, gradeLevel: params.gang.gradeLevel } },
      update: { gradeName: params.gang.gradeName },
      create: {
        gangId: gang.id,
        gradeLevel: params.gang.gradeLevel,
        gradeName: params.gang.gradeName,
      },
    });

    // Ensure current gang membership matches
    const currentMem = await tx.gangMembership.findFirst({
      where: { playerId: player.id, isCurrent: true },
    });

    let membershipId: string;
    if (!currentMem) {
      membershipAdded = true;
      const createdMem = await tx.gangMembership.create({
        data: {
          serverId: params.serverId,
          playerId: player.id,
          gangId: gang.id,
          gradeLevel: params.gang.gradeLevel,
          gradeName: params.gang.gradeName,
          joinedAt: params.eventAt,
          isCurrent: true,
          currentKey: player.id,
        },
      });
      membershipId = createdMem.id;
    } else if (currentMem.gangId !== gang.id) {
      membershipAdded = true;
      await tx.gangMembership.update({
        where: { id: currentMem.id },
        data: {
          isCurrent: false,
          currentKey: null,
          leftAt: params.eventAt,
          leaveReason: 'GANG_SWITCH',
        },
      });
      const createdMem = await tx.gangMembership.create({
        data: {
          serverId: params.serverId,
          playerId: player.id,
          gangId: gang.id,
          gradeLevel: params.gang.gradeLevel,
          gradeName: params.gang.gradeName,
          joinedAt: params.eventAt,
          isCurrent: true,
          currentKey: player.id,
        },
      });
      membershipId = createdMem.id;
    } else {
      await tx.gangMembership.update({
        where: { id: currentMem.id },
        data: { gradeLevel: params.gang.gradeLevel, gradeName: params.gang.gradeName },
      });
      membershipId = currentMem.id;
    }

    // Close any stale ACTIVE session for this player before creating new one (prevents duplicate active sessions)
    const activeKey = `${params.serverId}:${player.id}`;
    const prevActive = await tx.session.findUnique({ where: { activeKey } });
    if (prevActive) {
      const endAt =
        prevActive.lastHeartbeatAt > prevActive.loginAt ? prevActive.lastHeartbeatAt : params.eventAt;
      const closedPrev = await tx.session.update({
        where: { id: prevActive.id },
        data: {
          status: 'INTERRUPTED',
          activeKey: null,
          logoutAt: endAt,
          durationSec: Math.max(0, Math.floor((endAt.getTime() - prevActive.loginAt.getTime()) / 1000)),
          closeReason: 'SUPERSEDED_BY_NEW_SESSION',
        },
      });
      const dates = await syncSessionDailySegments(tx, closedPrev);
      closedPreviousDates = dates.map((d) => ({ gangId: closedPrev.gangId, date: d }));
    }

    const session = await tx.session.create({
      data: {
        id: params.sessionId,
        serverId: params.serverId,
        playerId: player.id,
        gangId: gang.id,
        membershipId,
        gradeLevel: params.gang.gradeLevel,
        gradeName: params.gang.gradeName,
        primaryIdentifier: params.identifiers.license ?? params.identifiers.steamHex ?? null,
        loginAt: params.eventAt,
        lastHeartbeatAt: params.eventAt,
        status: 'ACTIVE',
        activeKey,
        bridgeVersion: params.bridgeVersion,
      },
    });

    await tx.player.update({
      where: { id: player.id },
      data: {
        currentGangId: gang.id,
        currentGradeLevel: params.gang.gradeLevel,
        currentGradeName: params.gang.gradeName,
        isOnline: true,
        lastSeenAt: params.eventAt,
      },
    });

    await tx.sessionEvent.create({
      data: {
        serverId: params.serverId,
        sessionId: session.id,
        playerId: player.id,
        eventType: 'SESSION_START',
        idempotencyKey: params.idempotencyKey,
        eventAt: params.eventAt,
        sequenceNo: BigInt(0),
        payload: {
          gangKey: gang.gangKey,
          gradeName: params.gang.gradeName,
          gradeLevel: params.gang.gradeLevel,
        },
      },
    });

    return { session, player };
  });

  for (const item of closedPreviousDates) {
    await recomputeDailyAttendanceForGang(params.serverId, item.gangId, item.date);
  }
  await recomputeDailyAttendanceForGang(params.serverId, gang.id, toWibDateString(params.eventAt));

  sseBus.publish({
    event: 'session.started',
    serverId: params.serverId,
    gangId: gang.id,
    timestamp: params.eventAt.toISOString(),
    payload: {
      sessionId: result.session.id,
      playerId: result.player.id,
      characterName: result.player.characterName,
      gangLabel: gang.label,
    },
  });

  await dispatchDiscordNotification({
    serverId: params.serverId,
    gangId: gang.id,
    category: 'PLAYER_LOGIN',
    title: `Anggota Login — ${result.player.characterName}`,
    payload: {
      characterName: result.player.characterName,
      citizenId: result.player.citizenId,
      gangLabel: gang.label,
      gradeName: params.gang.gradeName,
      timestamp: params.eventAt.toISOString(),
    },
  });

  if (membershipAdded) {
    await enqueueGangRosterBoard(gang.id, { updateInPlace: true }).catch(() => {});
    await dispatchDiscordNotification({
      serverId: params.serverId,
      gangId: gang.id,
      category: 'GANG_MEMBER_ADDED',
      title: `Anggota Gang Baru Terdeteksi — ${result.player.characterName}`,
      payload: {
        characterName: result.player.characterName,
        gangLabel: gang.label,
        gradeName: params.gang.gradeName,
      },
    });
  }

  return {
    deduplicated: false,
    sessionId: result.session.id,
    playerId: result.player.id,
    gangId: gang.id,
    status: result.session.status,
  };
}

async function handleSessionCloseCore(params: {
  serverId: string;
  idempotencyKey: string;
  sessionId: string;
  eventAt: Date;
  closeReason: string;
  sequenceNo?: number;
}) {
  const existingEvt = await prisma.sessionEvent.findUnique({
    where: {
      serverId_idempotencyKey: {
        serverId: params.serverId,
        idempotencyKey: params.idempotencyKey,
      },
    },
  });

  if (existingEvt) {
    return { deduplicated: true, sessionId: params.sessionId };
  }

  const session = await prisma.session.findFirst({
    where: { id: params.sessionId, serverId: params.serverId },
    include: { player: true, gang: true },
  });

  if (!session) {
    await prisma.sessionEvent.create({
      data: {
        serverId: params.serverId,
        eventType: 'SESSION_CLOSE',
        idempotencyKey: params.idempotencyKey,
        eventAt: params.eventAt,
        payload: { missingSessionId: params.sessionId },
      },
    });
    return { deduplicated: false, notFound: true };
  }

  const effectiveEnd = params.eventAt >= session.loginAt ? params.eventAt : session.lastHeartbeatAt;
  const durationSec = Math.max(
    0,
    Math.floor((effectiveEnd.getTime() - session.loginAt.getTime()) / 1000)
  );
  const nextStatus = session.status === 'INTERRUPTED' ? 'RECOVERED' : 'CLOSED';

  let touchedDates: string[] = [];
  await prisma.$transaction(async (tx) => {
    const updated = await tx.session.update({
      where: { id: session.id },
      data: {
        logoutAt: effectiveEnd,
        lastHeartbeatAt: effectiveEnd > session.lastHeartbeatAt ? effectiveEnd : session.lastHeartbeatAt,
        durationSec,
        status: nextStatus,
        activeKey: null,
        closeReason: params.closeReason,
        lastSeq: params.sequenceNo !== undefined ? BigInt(params.sequenceNo) : session.lastSeq,
      },
    });

    const removedFromGang = params.closeReason === 'GANG_REMOVED';

    await tx.player.update({
      where: { id: session.playerId },
      data: {
        isOnline: removedFromGang ? undefined : false,
        lastSeenAt: effectiveEnd,
        ...(removedFromGang
          ? { currentGangId: null, currentGradeLevel: null, currentGradeName: null }
          : {}),
      },
    });

    if (removedFromGang) {
      await tx.gangMembership.updateMany({
        where: { playerId: session.playerId, gangId: session.gangId, isCurrent: true },
        data: {
          isCurrent: false,
          currentKey: null,
          leftAt: effectiveEnd,
          leaveReason: 'GANG_REMOVED',
        },
      });
    }

    await tx.sessionEvent.create({
      data: {
        serverId: params.serverId,
        sessionId: session.id,
        playerId: session.playerId,
        eventType: 'SESSION_CLOSE',
        idempotencyKey: params.idempotencyKey,
        eventAt: effectiveEnd,
        sequenceNo: params.sequenceNo !== undefined ? BigInt(params.sequenceNo) : null,
        payload: { closeReason: params.closeReason, durationSec },
      },
    });

    touchedDates = await syncSessionDailySegments(tx, updated);
  });

  for (const d of touchedDates) {
    await recomputeDailyAttendanceForGang(params.serverId, session.gangId, d);
  }

  if (params.closeReason === 'GANG_REMOVED') {
    await enqueueGangRosterBoard(session.gangId, { updateInPlace: true }).catch(() => {});
  }

  sseBus.publish({
    event: 'session.closed',
    serverId: params.serverId,
    gangId: session.gangId,
    timestamp: effectiveEnd.toISOString(),
    payload: {
      sessionId: session.id,
      playerId: session.playerId,
      characterName: session.player.characterName,
      gangLabel: session.gang.label,
      durationSec,
    },
  });

  await dispatchDiscordNotification({
    serverId: params.serverId,
    gangId: session.gangId,
    category: 'PLAYER_LOGOUT',
    title: `Anggota Logout — ${session.player.characterName}`,
    payload: {
      characterName: session.player.characterName,
      gangLabel: session.gang.label,
      durationSec,
      timestamp: effectiveEnd.toISOString(),
    },
  });

  return {
    deduplicated: false,
    sessionId: session.id,
    durationSec,
    status: nextStatus,
    datesUpdated: touchedDates,
  };
}

export async function bridgeRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireBridgeAuth);

  // 1. POST /bridge/register
  app.post('/bridge/register', async (request) => {
    const body = bridgeRegisterSchema.parse(request.body);
    const server = request.bridgeServer!;
    const prev = await prisma.bridgeInstance.findUnique({ where: { serverId: server.id } });

    const instance = await prisma.bridgeInstance.upsert({
      where: { serverId: server.id },
      update: {
        bridgeVersion: body.bridgeVersion,
        qboxVersion: body.qboxVersion ?? undefined,
        status: 'ONLINE',
        onlinePlayerCount: body.onlinePlayerCount,
        lastHeartbeatAt: new Date(),
        lastSyncAt: new Date(),
        lastIp: request.ip,
      },
      create: {
        serverId: server.id,
        bridgeVersion: body.bridgeVersion,
        qboxVersion: body.qboxVersion ?? null,
        status: 'ONLINE',
        onlinePlayerCount: body.onlinePlayerCount,
        lastHeartbeatAt: new Date(),
        lastSyncAt: new Date(),
        lastIp: request.ip,
      },
    });

    if (prev && prev.status === 'OFFLINE') {
      await dispatchDiscordNotification({
        serverId: server.id,
        category: 'BRIDGE_RECONNECTED',
        title: `Bridge Reconnected — ${server.name}`,
        payload: {
          serverName: server.name,
          bridgeVersion: body.bridgeVersion,
        },
      });
    }

    sseBus.publish({
      event: 'bridge.status',
      serverId: server.id,
      timestamp: new Date().toISOString(),
      payload: { serverSlug: server.serverSlug, status: 'ONLINE', bridgeVersion: body.bridgeVersion },
    });

    return ok({
      serverId: server.id,
      serverSlug: server.serverSlug,
      configVersion: server.configVersion,
      heartbeatIntervalSec: server.heartbeatIntervalSec,
      bridgeStatus: instance.status,
    });
  });

  // 1b. POST /bridge/gangs/sync (Auto-sync full Qbox shared gangs catalog on bridge startup)
  app.post('/bridge/gangs/sync', async (request) => {
    const body = bridgeGangsSyncSchema.parse(request.body);
    const server = request.bridgeServer!;
    let created = 0;
    let updated = 0;

    for (const g of body.gangs) {
      const gangKey = g.gangKey.toLowerCase().trim();
      if (!gangKey || gangKey === 'none') continue;

      const existing = await prisma.gang.findUnique({
        where: { serverId_gangKey: { serverId: server.id, gangKey } },
      });

      const gangRow = existing
        ? await prisma.gang.update({
            where: { id: existing.id },
            data: { label: g.label || existing.label },
          })
        : await prisma.gang.create({
            data: {
              serverId: server.id,
              gangKey,
              label: g.label || gangKey,
              colorHex: '#3B82F6',
              monitoringEnabled: true,
              isArchived: false,
            },
          });

      if (existing) updated += 1;
      else created += 1;

      for (const grade of g.grades) {
        await prisma.gangGrade.upsert({
          where: { gangId_gradeLevel: { gangId: gangRow.id, gradeLevel: grade.level } },
          update: { gradeName: grade.name, isLeadership: grade.isBoss },
          create: {
            gangId: gangRow.id,
            gradeLevel: grade.level,
            gradeName: grade.name,
            isLeadership: grade.isBoss,
          },
        });
      }
    }

    if (created > 0) {
      await prisma.server.update({
        where: { id: server.id },
        data: { configVersion: { increment: 1 } },
      });
      sseBus.publish({
        event: 'gangs.synced',
        serverId: server.id,
        timestamp: new Date().toISOString(),
        payload: { created, updated },
      });
    }

    return ok({ created, updated, totalSynced: created + updated });
  });

  // 1c. POST /bridge/roster/sync (Sync all existing gang holders — online & offline — from Qbox GetGroupMembers)
  app.post('/bridge/roster/sync', async (request) => {
    const body = bridgeRosterSyncSchema.parse(request.body);
    const server = request.bridgeServer!;
    const now = new Date();
    const todayStr = toWibDateString(now);

    let syncedCount = 0;
    let removedCount = 0;
    const touchedGangIds = new Set<string>();
    const presentCitizenIdsByGang = new Map<string, Set<string>>();

    for (const m of body.members) {
      const gangKey = m.gangKey.toLowerCase().trim();
      if (!gangKey || gangKey === 'none') continue;

      let gang = await prisma.gang.findUnique({
        where: { serverId_gangKey: { serverId: server.id, gangKey } },
      });

      if (!gang) {
        gang = await prisma.gang.create({
          data: {
            serverId: server.id,
            gangKey,
            label: m.gangLabel || gangKey,
            colorHex: '#DC2626',
            monitoringEnabled: true,
            isArchived: false,
          },
        });
      }

      if (gang.isArchived) continue;

      let presentSet = presentCitizenIdsByGang.get(gang.id);
      if (!presentSet) {
        presentSet = new Set<string>();
        presentCitizenIdsByGang.set(gang.id, presentSet);
      }
      presentSet.add(m.citizenId);

      await prisma.$transaction(async (tx) => {
        const existingPlayer = await tx.player.findUnique({
          where: { serverId_citizenId: { serverId: server.id, citizenId: m.citizenId } },
        });

        const player = existingPlayer
          ? await tx.player.update({
              where: { id: existingPlayer.id },
              data: {
                characterName: m.characterName,
                firstName: m.firstName ?? existingPlayer.firstName,
                lastName: m.lastName ?? existingPlayer.lastName,
                primaryLicense: m.primaryLicense ?? existingPlayer.primaryLicense,
                currentGangId: gang.id,
                currentGradeLevel: m.gradeLevel,
                currentGradeName: m.gradeName,
              },
            })
          : await tx.player.create({
              data: {
                serverId: server.id,
                citizenId: m.citizenId,
                primaryLicense: m.primaryLicense ?? null,
                characterName: m.characterName,
                firstName: m.firstName ?? null,
                lastName: m.lastName ?? null,
                currentGangId: gang.id,
                currentGradeLevel: m.gradeLevel,
                currentGradeName: m.gradeName,
                isOnline: false,
                firstSeenAt: now,
                lastSeenAt: now,
              },
            });

        await tx.playerIdentifier.upsert({
          where: { playerId_identifierType: { playerId: player.id, identifierType: 'CITIZEN_ID' } },
          update: { identifierValue: m.citizenId },
          create: {
            playerId: player.id,
            serverId: server.id,
            identifierType: 'CITIZEN_ID',
            identifierValue: m.citizenId,
          },
        });

        if (m.primaryLicense) {
          await tx.playerIdentifier.upsert({
            where: { playerId_identifierType: { playerId: player.id, identifierType: 'LICENSE' } },
            update: { identifierValue: m.primaryLicense },
            create: {
              playerId: player.id,
              serverId: server.id,
              identifierType: 'LICENSE',
              identifierValue: m.primaryLicense,
            },
          });
        }

        const currentMem = await tx.gangMembership.findFirst({
          where: { playerId: player.id, isCurrent: true },
        });

        if (!currentMem) {
          await tx.gangMembership.create({
            data: {
              serverId: server.id,
              playerId: player.id,
              gangId: gang.id,
              gradeLevel: m.gradeLevel,
              gradeName: m.gradeName,
              joinedAt: now,
              isCurrent: true,
              currentKey: player.id,
            },
          });
        } else if (currentMem.gangId !== gang.id) {
          await tx.gangMembership.update({
            where: { id: currentMem.id },
            data: {
              isCurrent: false,
              currentKey: null,
              leftAt: now,
              leaveReason: 'ROSTER_SYNC',
            },
          });
          await tx.gangMembership.create({
            data: {
              serverId: server.id,
              playerId: player.id,
              gangId: gang.id,
              gradeLevel: m.gradeLevel,
              gradeName: m.gradeName,
              joinedAt: now,
              isCurrent: true,
              currentKey: player.id,
            },
          });
        } else {
          await tx.gangMembership.update({
            where: { id: currentMem.id },
            data: { gradeLevel: m.gradeLevel, gradeName: m.gradeName },
          });
        }
      });

      touchedGangIds.add(gang.id);
      syncedCount += 1;
    }

    // Reconcile removals when bridge submits a complete snapshot for a specific gang key
    if (body.reconcileGangKey) {
      const rKey = body.reconcileGangKey.toLowerCase().trim();
      const targetGang = await prisma.gang.findUnique({
        where: { serverId_gangKey: { serverId: server.id, gangKey: rKey } },
      });
      if (targetGang && !targetGang.isArchived) {
        const presentSet = presentCitizenIdsByGang.get(targetGang.id) ?? new Set<string>();
        const existingCurrent = await prisma.gangMembership.findMany({
          where: { gangId: targetGang.id, isCurrent: true },
          include: { player: { select: { id: true, citizenId: true, currentGangId: true } } },
        });

        for (const mem of existingCurrent) {
          if (!presentSet.has(mem.player.citizenId)) {
            await prisma.$transaction(async (tx) => {
              await tx.gangMembership.update({
                where: { id: mem.id },
                data: {
                  isCurrent: false,
                  currentKey: null,
                  leftAt: now,
                  leaveReason: 'GANG_REMOVED',
                },
              });
              if (mem.player.currentGangId === targetGang.id) {
                await tx.player.update({
                  where: { id: mem.player.id },
                  data: {
                    currentGangId: null,
                    currentGradeLevel: null,
                    currentGradeName: null,
                  },
                });
              }
            });
            removedCount += 1;
            touchedGangIds.add(targetGang.id);
          }
        }
      }
    }

    for (const gid of touchedGangIds) {
      await recomputeDailyAttendanceForGang(server.id, gid, todayStr);
      await enqueueGangRosterBoard(gid, { updateInPlace: true }).catch(() => {});
    }

    await prisma.bridgeInstance.updateMany({
      where: { serverId: server.id },
      data: { lastSyncAt: now },
    });

    return ok({ syncedMembers: syncedCount, removedMembers: removedCount, gangsUpdated: touchedGangIds.size });
  });

  // 2. GET /bridge/config
  app.get('/bridge/config', async (request, reply) => {
    const server = request.bridgeServer!;
    const etag = `"cfg-v${server.configVersion}"`;
    if (request.headers['if-none-match'] === etag) {
      return reply.status(304).send();
    }

    const [gangs, defaultRule] = await Promise.all([
      prisma.gang.findMany({
        where: { serverId: server.id },
        include: { attendanceRule: true },
        orderBy: { gangKey: 'asc' },
      }),
      prisma.attendanceRule.findFirst({ where: { serverId: server.id, scopeKey: 'DEFAULT' } }),
    ]);

    await prisma.bridgeInstance.updateMany({
      where: { serverId: server.id },
      data: { appliedConfigVersion: server.configVersion, lastSyncAt: new Date() },
    });

    reply.header('ETag', etag);
    return ok({
      serverId: server.id,
      serverSlug: server.serverSlug,
      configVersion: server.configVersion,
      heartbeatIntervalSec: server.heartbeatIntervalSec,
      minBridgeVersion: '1.0.0',
      autoDiscoverGangs: true,
      defaultMinAttendanceMinutes: defaultRule?.minDailyMinutes ?? 30,
      gangs: gangs.map((g) => ({
        id: g.id,
        gangKey: g.gangKey,
        label: g.label,
        monitoringEnabled: g.monitoringEnabled && !g.isArchived,
        isArchived: g.isArchived,
        minAttendanceMinutes: g.attendanceRule?.minDailyMinutes ?? defaultRule?.minDailyMinutes ?? 30,
      })),
    });
  });

  // 3. POST /bridge/heartbeat
  app.post('/bridge/heartbeat', async (request) => {
    const body = bridgeHeartbeatSchema.parse(request.body);
    const server = request.bridgeServer!;
    const now = new Date();

    const prevInst = await prisma.bridgeInstance.findUnique({ where: { serverId: server.id } });
    await prisma.bridgeInstance.upsert({
      where: { serverId: server.id },
      update: {
        bridgeVersion: body.bridgeVersion,
        status: 'ONLINE',
        onlinePlayerCount: body.sessions.length,
        queueDepth: body.queueDepth,
        lastHeartbeatAt: now,
        lastIp: request.ip,
      },
      create: {
        serverId: server.id,
        bridgeVersion: body.bridgeVersion,
        status: 'ONLINE',
        onlinePlayerCount: body.sessions.length,
        queueDepth: body.queueDepth,
        lastHeartbeatAt: now,
        lastIp: request.ip,
      },
    });

    if (prevInst && prevInst.status === 'OFFLINE') {
      await dispatchDiscordNotification({
        serverId: server.id,
        category: 'BRIDGE_RECONNECTED',
        title: `Bridge Pulih — ${server.name}`,
        payload: { serverName: server.name, onlineCount: body.sessions.length },
      });
    }

    let updatedCount = 0;
    const touchedPairs = new Map<string, { gangId: string; date: string }>();

    for (const s of body.sessions) {
      const ts = new Date(s.timestamp);
      const existing = await prisma.session.findFirst({
        where: { id: s.sessionId, serverId: server.id, status: 'ACTIVE' },
      });
      if (!existing) continue;

      const safeTs = ts >= existing.loginAt ? ts : existing.lastHeartbeatAt;
      const durationSec = Math.max(0, Math.floor((safeTs.getTime() - existing.loginAt.getTime()) / 1000));

      let dates: string[] = [];
      await prisma.$transaction(async (tx) => {
        const updatedSess = await tx.session.update({
          where: { id: existing.id },
          data: {
            lastHeartbeatAt: safeTs,
            durationSec,
            lastSeq: BigInt(s.sequenceNo),
          },
        });
        await tx.player.update({
          where: { id: existing.playerId },
          data: { isOnline: true, lastSeenAt: safeTs },
        });
        dates = await syncSessionDailySegments(tx, updatedSess);
      });

      for (const d of dates) {
        touchedPairs.set(`${existing.gangId}:${d}`, { gangId: existing.gangId, date: d });
      }
      updatedCount += 1;
    }

    for (const pair of touchedPairs.values()) {
      await recomputeDailyAttendanceForGang(server.id, pair.gangId, pair.date);
    }

    const appliedVersion = prevInst?.appliedConfigVersion ?? 0;
    return ok({
      acknowledgedSessions: updatedCount,
      serverConfigVersion: server.configVersion,
      configOutdated: appliedVersion < server.configVersion,
      serverTimeUtc: now.toISOString(),
    });
  });

  // 4. POST /bridge/sessions/start
  app.post('/bridge/sessions/start', async (request, reply) => {
    const body = bridgeSessionStartSchema.parse(request.body);
    const server = request.bridgeServer!;
    const res = await handleSessionStartCore({
      serverId: server.id,
      idempotencyKey: body.idempotencyKey,
      sessionId: body.sessionId,
      eventAt: new Date(body.eventAt),
      bridgeVersion: body.bridgeVersion || request.bridgeVersion || '1.0.0',
      character: body.character,
      identifiers: body.identifiers,
      gang: body.gang,
    });

    return reply.status(res.deduplicated ? 200 : 201).send(
      ok({
        ...res,
        configVersion: server.configVersion,
      })
    );
  });

  // 5. POST /bridge/sessions/close
  app.post('/bridge/sessions/close', async (request) => {
    const body = bridgeSessionCloseSchema.parse(request.body);
    const server = request.bridgeServer!;
    const res = await handleSessionCloseCore({
      serverId: server.id,
      idempotencyKey: body.idempotencyKey,
      sessionId: body.sessionId,
      eventAt: new Date(body.eventAt),
      closeReason: body.closeReason,
      sequenceNo: body.sequenceNo,
    });
    return ok(res);
  });

  // 6. POST /bridge/sessions/checkpoint
  app.post('/bridge/sessions/checkpoint', async (request) => {
    const body = bridgeCheckpointSchema.parse(request.body);
    const server = request.bridgeServer!;
    const eventAt = new Date(body.eventAt);

    const dup = await prisma.sessionEvent.findUnique({
      where: {
        serverId_idempotencyKey: { serverId: server.id, idempotencyKey: body.idempotencyKey },
      },
    });
    if (dup) return ok({ deduplicated: true });

    const session = await prisma.session.findFirst({
      where: { id: body.sessionId, serverId: server.id, status: 'ACTIVE' },
    });
    if (!session) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Sesi aktif tidak ditemukan untuk checkpoint.');
    }

    await prisma.$transaction([
      prisma.session.update({
        where: { id: session.id },
        data: {
          lastHeartbeatAt: eventAt > session.lastHeartbeatAt ? eventAt : session.lastHeartbeatAt,
          lastSeq: BigInt(body.sequenceNo),
        },
      }),
      prisma.sessionEvent.create({
        data: {
          serverId: server.id,
          sessionId: session.id,
          playerId: session.playerId,
          eventType: 'CHECKPOINT',
          idempotencyKey: body.idempotencyKey,
          eventAt,
          sequenceNo: BigInt(body.sequenceNo),
          payload: { sequenceNo: body.sequenceNo },
        },
      }),
    ]);

    return ok({ sessionId: session.id, checkpointAt: eventAt.toISOString() });
  });

  // 7. POST /bridge/events (Offline Queue Batch & Atomic GANG_SWITCH / GRADE_CHANGE)
  app.post('/bridge/events', async (request) => {
    const body = bridgeEventsBatchSchema.parse(request.body);
    const server = request.bridgeServer!;
    const results: Array<{ idempotencyKey: string; status: string }> = [];

    for (const evt of body.events) {
      const eventAt = new Date(evt.eventAt);

      if (evt.eventType === 'SESSION_START' && evt.sessionId && evt.character && evt.gang) {
        const r = await handleSessionStartCore({
          serverId: server.id,
          idempotencyKey: evt.idempotencyKey,
          sessionId: evt.sessionId,
          eventAt,
          bridgeVersion: body.bridgeVersion,
          character: evt.character,
          identifiers: evt.identifiers ?? {},
          gang: evt.gang,
        });
        results.push({
          idempotencyKey: evt.idempotencyKey,
          status: r.deduplicated ? 'DEDUPLICATED' : 'PROCESSED',
        });
        continue;
      }

      if (evt.eventType === 'SESSION_CLOSE' && evt.sessionId) {
        const r = await handleSessionCloseCore({
          serverId: server.id,
          idempotencyKey: evt.idempotencyKey,
          sessionId: evt.sessionId,
          eventAt,
          closeReason: evt.closeReason ?? 'PLAYER_DROPPED',
          sequenceNo: evt.sequenceNo,
        });
        results.push({
          idempotencyKey: evt.idempotencyKey,
          status: r.deduplicated ? 'DEDUPLICATED' : 'PROCESSED',
        });
        continue;
      }

      if (evt.eventType === 'GANG_SWITCH' && evt.character && evt.gang) {
        const dup = await prisma.sessionEvent.findUnique({
          where: { serverId_idempotencyKey: { serverId: server.id, idempotencyKey: evt.idempotencyKey } },
        });
        if (dup) {
          results.push({ idempotencyKey: evt.idempotencyKey, status: 'DEDUPLICATED' });
          continue;
        }

        // 1. Close old active session atomically at eventAt
        if (evt.sessionId) {
          await handleSessionCloseCore({
            serverId: server.id,
            idempotencyKey: `${evt.idempotencyKey}:close`,
            sessionId: evt.sessionId,
            eventAt,
            closeReason: 'GANG_SWITCH',
            sequenceNo: evt.sequenceNo,
          });
        }

        // 2. Open new session at exact same timestamp if new gang is monitored
        const nextSessId = evt.newSessionId ?? randomUUID();
        const startRes = await handleSessionStartCore({
          serverId: server.id,
          idempotencyKey: `${evt.idempotencyKey}:start`,
          sessionId: nextSessId,
          eventAt,
          bridgeVersion: body.bridgeVersion,
          character: evt.character,
          identifiers: evt.identifiers ?? {},
          gang: evt.gang,
        });

        await prisma.sessionEvent.create({
          data: {
            serverId: server.id,
            sessionId: startRes.sessionId ?? evt.sessionId ?? null,
            eventType: 'GANG_SWITCH',
            idempotencyKey: evt.idempotencyKey,
            eventAt,
            payload: {
              previousGangKey: evt.previousGangKey ?? null,
              newGangKey: evt.gang.name,
              characterName: evt.character.characterName,
            },
          },
        });

        await dispatchDiscordNotification({
          serverId: server.id,
          category: 'GANG_CHANGE',
          title: `Perpindahan Gang — ${evt.character.characterName}`,
          payload: {
            characterName: evt.character.characterName,
            fromGang: evt.previousGangKey ?? 'none',
            toGang: evt.gang.label,
            gradeName: evt.gang.gradeName,
            timestamp: eventAt.toISOString(),
          },
        });

        sseBus.publish({
          event: 'gang.switched',
          serverId: server.id,
          timestamp: eventAt.toISOString(),
          payload: {
            characterName: evt.character.characterName,
            fromGang: evt.previousGangKey ?? 'none',
            toGang: evt.gang.label,
          },
        });

        results.push({ idempotencyKey: evt.idempotencyKey, status: 'PROCESSED' });
        continue;
      }

      if (evt.eventType === 'GRADE_CHANGE' && evt.character && evt.gang) {
        const dup = await prisma.sessionEvent.findUnique({
          where: { serverId_idempotencyKey: { serverId: server.id, idempotencyKey: evt.idempotencyKey } },
        });
        if (dup) {
          results.push({ idempotencyKey: evt.idempotencyKey, status: 'DEDUPLICATED' });
          continue;
        }
        const player = await prisma.player.findUnique({
          where: { serverId_citizenId: { serverId: server.id, citizenId: evt.character.citizenId } },
        });
        if (player) {
          await prisma.$transaction([
            prisma.player.update({
              where: { id: player.id },
              data: {
                currentGradeLevel: evt.gang.gradeLevel,
                currentGradeName: evt.gang.gradeName,
              },
            }),
            prisma.gangMembership.updateMany({
              where: { playerId: player.id, isCurrent: true },
              data: {
                gradeLevel: evt.gang.gradeLevel,
                gradeName: evt.gang.gradeName,
              },
            }),
            prisma.session.updateMany({
              where: { serverId: server.id, playerId: player.id, status: 'ACTIVE' },
              data: {
                gradeLevel: evt.gang.gradeLevel,
                gradeName: evt.gang.gradeName,
              },
            }),
            prisma.sessionEvent.create({
              data: {
                serverId: server.id,
                sessionId: evt.sessionId ?? null,
                playerId: player.id,
                eventType: 'GRADE_CHANGE',
                idempotencyKey: evt.idempotencyKey,
                eventAt,
                payload: {
                  gangKey: evt.gang.name,
                  gradeLevel: evt.gang.gradeLevel,
                  gradeName: evt.gang.gradeName,
                },
              },
            }),
          ]);
        }
        results.push({ idempotencyKey: evt.idempotencyKey, status: 'PROCESSED' });
        continue;
      }

      results.push({ idempotencyKey: evt.idempotencyKey, status: 'IGNORED' });
    }

    await prisma.bridgeInstance.updateMany({
      where: { serverId: server.id },
      data: { lastSyncAt: new Date() },
    });

    return ok({ processed: results.length, results });
  });

  // 8. POST /bridge/sessions/reconcile (Crash / Resource Restart Recovery without gap inflation)
  app.post('/bridge/sessions/reconcile', async (request) => {
    const body = bridgeReconcileSchema.parse(request.body);
    const server = request.bridgeServer!;
    const reconciledAt = new Date(body.reconciledAt);
    const checkpointMap = new Map(
      body.previousCheckpoints.map((c) => [c.sessionId, new Date(c.lastCheckpointAt)])
    );

    const activeSessions = await prisma.session.findMany({
      where: { serverId: server.id, status: 'ACTIVE' },
    });

    let recoveredClosed = 0;
    for (const sess of activeSessions) {
      const cp = checkpointMap.get(sess.id);
      const verifiedEnd = cp && cp > sess.lastHeartbeatAt ? cp : sess.lastHeartbeatAt;
      const safeEnd = verifiedEnd >= sess.loginAt ? verifiedEnd : sess.loginAt;
      const durationSec = Math.max(0, Math.floor((safeEnd.getTime() - sess.loginAt.getTime()) / 1000));

      let touchedDates: string[] = [];
      await prisma.$transaction(async (tx) => {
        const updated = await tx.session.update({
          where: { id: sess.id },
          data: {
            status: 'RECOVERED',
            activeKey: null,
            logoutAt: safeEnd,
            durationSec,
            closeReason: 'BRIDGE_RECOVERY',
          },
        });
        await tx.player.update({
          where: { id: sess.playerId },
          data: { isOnline: false },
        });
        touchedDates = await syncSessionDailySegments(tx, updated);
      });

      for (const d of touchedDates) {
        await recomputeDailyAttendanceForGang(server.id, sess.gangId, d);
      }
      recoveredClosed += 1;
    }

    let reopened = 0;
    for (const op of body.onlinePlayers) {
      const res = await handleSessionStartCore({
        serverId: server.id,
        idempotencyKey: `reconcile:${server.id}:${op.sessionId}`,
        sessionId: op.sessionId,
        eventAt: reconciledAt,
        bridgeVersion: body.bridgeVersion,
        character: op.character,
        identifiers: op.identifiers,
        gang: op.gang,
      });
      if (!res.ignored) reopened += 1;
    }

    return ok({
      recoveredClosed,
      reopened,
      reconciledAt: reconciledAt.toISOString(),
    });
  });
}
