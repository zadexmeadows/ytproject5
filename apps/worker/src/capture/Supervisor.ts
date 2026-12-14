import { randomUUID } from 'node:crypto';
import { prisma } from '@ytbot/db';
import { env } from '../lib/env';
import { redis } from '../lib/redis';
import { logger } from '../lib/logger';
import { getWorkerSettings } from '../lib/settings';
import { deliverFcmStreamRecoveryAlert } from '../notifications/fcmNotifier';
import { append, journal } from './Journal';
import type { ChatCaptureAdapter } from './types';

type Reader = { token: string; controller: AbortController; last: number; done?: Promise<void> };
const lease = () => new Date(Date.now() + 60000);
export class Supervisor {
  private readers = new Map<string, Reader>();
  private stopping = false;
  private busy = false;
  private lastSweep = Date.now();
  constructor(private adapter: ChatCaptureAdapter) {}

  async sweep() {
    if (this.stopping) return;
    if (Date.now() - this.lastSweep > 120000) {
      logger.fatal('Unresponsive supervisor, restarting');
      process.exit(1);
    }
    if (this.busy) return;
    this.busy = true;
    try {
      const settings = await getWorkerSettings();
      const targets = await prisma.stream.findMany({
        where: { deletedAt: null, status: { in: ['PENDING', 'CAPTURING', 'RETRYING'] } },
        orderBy: { createdAt: 'asc' },
      });
      for (const [id, r] of this.readers) {
        const target = targets.find((s) => s.id === id);
        if (!target || target.leaseToken !== r.token || Date.now() - r.last > 90000) {
          r.controller.abort();
          if (Date.now() - r.last > 130000) process.exit(1);
        }
      }
      for (const s of targets) {
        if (
          this.stopping ||
          this.readers.size >= Math.min(settings.maxConcurrentStreams, env.MAX_CONCURRENT_STREAMS)
        )
          break;
        if (this.readers.has(s.id) || (s.recoveryNextAttemptAt && s.recoveryNextAttemptAt > new Date()))
          continue;
        const token = randomUUID();
        const claim = await prisma.stream.updateMany({
          where: {
            id: s.id,
            deletedAt: null,
            status: { in: ['PENDING', 'CAPTURING', 'RETRYING'] },
            OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }],
          },
          data: {
            leaseToken: token,
            leaseUntil: lease(),
            status: 'PENDING',
            recoveryNextAttemptAt: null,
          },
        });
        if (!claim.count || this.stopping) continue;
        const reader: Reader = { token, controller: new AbortController(), last: Date.now() };
        this.readers.set(s.id, reader);
        reader.done = this.run(s.id, s.videoId, reader, settings.captureSpeedMs)
          .catch((err) => logger.error({ err }, 'Reader cleanup failed'))
          .finally(() => {
            this.readers.delete(s.id);
          });
      }
      const counts = await journal.getJobCounts('waiting', 'active', 'delayed', 'failed');
      await redis.set(
        'ytbot:worker:last-heartbeat',
        JSON.stringify({
          workerId: env.WORKER_ID,
          activeStreams: this.readers.size,
          at: new Date().toISOString(),
          counts,
        }),
        'EX',
        45,
      );
      this.lastSweep = Date.now();
    } finally {
      this.busy = false;
    }
  }

  private async run(id: string, videoId: string, r: Reader, captureSpeedMs: number) {
    const where = { id, leaseToken: r.token, deletedAt: null };
    const signal = r.controller.signal;
    let sessionId: string | undefined;
    let deadline = r.last + 60000;
    let lastCommit = 0;
    let failure: string | null = null;
    let ended = false;
    try {
      await prisma.captureSession.updateMany({
        where: { streamId: id, status: 'RUNNING' },
        data: { status: 'FAILED', errorMessage: 'Previous reader lost contact' },
      });
      const session = await prisma.captureSession.create({
        data: { streamId: id, workerId: env.WORKER_ID, status: 'RUNNING' },
      });
      sessionId = session.id;
      await this.adapter.capture(
        { streamId: id, videoId, signal, captureSpeedMs },
        {
          onMetadata: async (m) => {
            if (m.channelId) await prisma.stream.updateMany({ where, data: { channelId: m.channelId } });
            if (m.title)
              await prisma.stream.updateMany({
                where: { ...where, title: null },
                data: { title: m.title },
              });
          },
          onLog: async (level, message) => {
            logger[level]({ id }, message);
          },
          onEnded: async () => {
            ended = true;
          },
          onBatch: async (rows) => {
            if (signal.aborted) return;
            // Record observed rows before any database round trip. Only the active
            // session may enqueue, and readers stop when the local lease expires.
            if (Date.now() > deadline) throw Error('Reader lease expired');
            await append(id, rows);
            if (Date.now() - lastCommit > 10000) {
              const renewal = lease();
              const result = await prisma.stream.updateMany({
                where: { ...where, leaseUntil: { gt: new Date() } },
                data: {
                  leaseUntil: renewal,
                  lastReadAt: new Date(),
                  status: 'CAPTURING',
                  ...(lastCommit
                    ? {}
                    : {
                        startedAt: new Date(),
                        endedAt: null,
                        errorMessage: null,
                        recoveryStatus: null,
                        recoveryLastError: null,
                        recoveryAttempts: 0,
                      }),
                },
              });
              if (!result.count) {
                r.controller.abort();
                throw Error('Reader superseded');
              }
              deadline = renewal.getTime();
              lastCommit = Date.now();
            }
            if (Date.now() - r.last > 10000 || Date.now() - session.heartbeatAt.getTime() > 15000) {
              session.heartbeatAt = new Date();
              await prisma.captureSession.update({
                where: { id: session.id },
                data: { heartbeatAt: session.heartbeatAt },
              });
            }
            r.last = Date.now();
          },
        },
      );
    } catch (error) {
      failure = String(error).split('\n')[0]!.slice(0, 250);
    } finally {
      const now = new Date();
      const current = await prisma.stream.findFirst({ where });
      if (current && !this.stopping && !ended) {
        const attempt = current.recoveryAttempts + 1;
        const delay = Math.min(300, 5 * 2 ** Math.min(6, attempt - 1)) + Math.random() * 3;
        const reason = failure || 'Reader stopped responding';
        const updated = await prisma.stream.updateMany({
          where,
          data: {
            status: 'RETRYING',
            leaseToken: null,
            leaseUntil: null,
            errorMessage: reason,
            recoveryStatus: 'WAITING',
            recoveryAttempts: attempt,
            recoveryStartedAt: attempt === 1 ? now : current.recoveryStartedAt,
            recoveryNextAttemptAt: new Date(Date.now() + delay * 1000),
            recoveryLastError: reason,
          },
        });
        if (updated.count && attempt === 1)
          void deliverFcmStreamRecoveryAlert({
            streamId: id,
            videoId,
            streamName: current.title || videoId,
          }).catch((err) => logger.warn({ err }, 'Alert failed'));
      } else {
        await prisma.stream.updateMany({
          where,
          data: {
            leaseToken: null,
            leaseUntil: null,
            ...(ended
              ? { status: 'ENDED' as const, endedAt: now, recoveryStatus: null }
              : { status: 'PENDING' as const }),
          },
        });
      }
      if (sessionId)
        await prisma.captureSession.update({
          where: { id: sessionId },
          data: { status: failure ? 'FAILED' : 'STOPPED', endedAt: now, errorMessage: failure },
        });
    }
  }
  async shutdown() {
    this.stopping = true;
    const readers = [...this.readers.values()];
    readers.forEach((r) => r.controller.abort());
    await Promise.allSettled(readers.map((r) => r.done));
  }
}
