import { Router } from 'express';
import { prisma } from '@ytbot/db';
import { redis } from '../lib/redis';
import { asyncHandler } from '../lib/http';

export const healthRouter = Router();

healthRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const [db, redisPong] = await Promise.all([prisma.$queryRaw`SELECT 1 AS ok`, redis.ping()]);
    const heartbeatRaw = await redis.get('ytbot:worker:last-heartbeat');
    const heartbeat = parseWorkerHeartbeat(heartbeatRaw);

    res.json({
      ok: true,
      service: 'api',
      uptime: process.uptime(),
      database: Array.isArray(db) ? 'ok' : 'unknown',
      redis: redisPong === 'PONG' ? 'ok' : 'unknown',
      worker: heartbeat,
    });
  }),
);

healthRouter.get(
  '/capture',
  asyncHandler(async (_req, res) => {
    const raw = await redis.get('ytbot:worker:last-heartbeat');
    const pulse = parseWorkerHeartbeat(raw);
    const counts = raw && pulse.online ? JSON.parse(raw).counts : null;
    const stale = await prisma.stream.count({
      where: {
        deletedAt: null,
        OR: [
          {
            status: 'CAPTURING',
            OR: [{ lastReadAt: null }, { lastReadAt: { lt: new Date(Date.now() - 45000) } }],
          },
          { status: 'RETRYING' },
          { status: 'PENDING', updatedAt: { lt: new Date(Date.now() - 90000) } },
        ],
      },
    });
    const ok =
      pulse.online && !stale && counts && !counts.failed && !counts.delayed && counts.waiting < 50;
    res
      .status(ok ? 200 : 503)
      .json({ ok: Boolean(ok), stale, counts, heartbeat: pulse.lastHeartbeatAt });
  }),
);

function parseWorkerHeartbeat(value: string | null) {
  if (!value) {
    return {
      online: false,
      activeStreams: 0,
      workerId: null,
      lastHeartbeatAt: null,
    };
  }

  try {
    const parsed = JSON.parse(value) as {
      workerId?: string;
      activeStreams?: number;
      at?: string;
    };
    return {
      online: Boolean(parsed.at && Date.now() - Date.parse(parsed.at) < 30000),
      activeStreams: parsed.activeStreams ?? 0,
      workerId: parsed.workerId ?? null,
      lastHeartbeatAt: parsed.at ?? null,
    };
  } catch {
    return {
      online: false,
      activeStreams: 0,
      workerId: null,
      lastHeartbeatAt: null,
    };
  }
}
