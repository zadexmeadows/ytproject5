import { Queue, Worker } from 'bullmq';
import { prisma, Prisma } from '@ytbot/db';
import { env } from '../lib/env';
import { logger } from '../lib/logger';
import { publishRealtime, nowEventTime } from '../lib/realtime';
import { getExcludedChatUsers } from '../lib/settings';
import { deliverFcmNotificationsForMessage } from '../notifications/fcmNotifier';
import { isExcludedAuthor } from './messageUtils';
import type { CapturedChatMessage } from './types';

type Batch = { streamId: string; observed: number; rows: CapturedChatMessage[] };
const connection = { url: env.REDIS_URL, maxRetriesPerRequest: null };
export const journal = new Queue<Batch>('capture-journal', { connection });

// Redis AOF receives observations before the reader suppresses repeated DOM snapshots.
// Successful jobs are removed. Failed jobs stay available for inspection and replay.
export async function append(streamId: string, rows: CapturedChatMessage[]) {
  if (!rows.length) return;
  const backlog = await journal.getJobCounts('waiting', 'delayed', 'failed');
  if (Object.values(backlog).reduce((sum, n) => sum + n, 0) >= 10000)
    throw Error('Recording backlog full');
  await journal.add(
    'write',
    { streamId, observed: Date.now(), rows },
    {
      attempts: 100,
      backoff: { type: 'fixed', delay: 15000 },
      removeOnComplete: true,
      removeOnFail: false,
    },
  );
}

export const writer = new Worker<Batch>(
  'capture-journal',
  async ({ data }) => {
    const { streamId, rows, observed } = data;
    const excluded = await getExcludedChatUsers();
    const stream = await prisma.stream.findFirst({ where: { id: streamId, deletedAt: null } });
    if (!stream) return;
    if (['STOPPED', 'PAUSED'].includes(stream.status) && observed >= stream.updatedAt.getTime()) return;
    const at = new Date(observed);
    const saved = await prisma.$transaction(
      async (tx) => {
        const records: Prisma.ChatMessageCreateManyInput[] = [];
        const authors = new Map<string, string>();
        for (const m of rows) {
          if (isExcludedAuthor(m.authorName, m.authorChannelId, excluded)) continue;
          const channel = m.authorChannelId || null;
          // A name alone is provisional and scoped to the current video.
          const key = channel || 'name:' + m.authorName;
          let authorId = authors.get(key);
          if (!authorId) {
            const profile = { displayName: m.authorName, avatarUrl: m.authorAvatarUrl ?? null };
            const author = channel
              ? await tx.chatAuthor.upsert({
                  where: { authorChannelId: channel },
                  create: { ...profile, authorChannelId: channel },
                  update: { ...profile, lastSeenAt: at },
                })
              : await tx.chatAuthor.upsert({
                  where: { provisionalKey: streamId + '|' + m.authorName },
                  create: { ...profile, provisionalKey: streamId + '|' + m.authorName },
                  update: { lastSeenAt: at },
                });
            authorId = author.id;
            authors.set(key, author.id);
          }
          records.push({
            ...m,
            streamId,
            authorId,
            capturedAt: at,
            badges: m.badges as Prisma.InputJsonValue,
            rawPayload: m.rawPayload as Prisma.InputJsonValue,
          });
        }
        if (!records.length) return [];
        const added = await tx.chatMessage.createManyAndReturn({ data: records, skipDuplicates: true });
        // A reload can expose new evidence for an already saved message.
        if (added.length < records.length) {
          const fresh = new Set(added.map(row => row.messageId));
          for (const row of records) {
            if (!row.authorChannelId || fresh.has(row.messageId) ||
                row.messageId.startsWith('dom-') || !row.authorId) continue;
            await tx.chatMessage.updateMany({
              where: {
                streamId, messageId: row.messageId, authorChannelId: null,
                authorName: row.authorName, messageText: row.messageText,
                rawPayload: { path: ['domId'], equals: row.messageId },
              },
              data: {
                authorChannelId: row.authorChannelId, authorId: row.authorId,
                rawPayload: row.rawPayload,
              },
            });
          }
        }
        if (added.length)
          await tx.stream.updateMany({
            where: { id: streamId, OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: at } }] },
            data: { lastMessageAt: at },
          });
        return added;
      },
      { timeout: 30000 },
    );
    for (const row of saved) {
      const {
        id,
        videoId,
        authorId,
        authorName,
        authorAvatarUrl,
        authorChannelId,
        messageText,
        messageType,
        badges,
        currency,
        rawPayload,
      } = row;
      await publishRealtime({
        type: 'chat.message',
        at: nowEventTime(),
        payload: {
          id,
          streamId,
          videoId,
          streamTitle: stream.title,
          authorId,
          authorChannelId,
          authorName,
          authorAvatarUrl,
          messageText,
          messageType,
          badges,
          amount: row.amount?.toString() ?? null,
          currency,
          capturedAt: at.toISOString(),
          rawPayload,
        },
      }).catch((err) => logger.warn({ err }, 'Live view unavailable'));
      void deliverFcmNotificationsForMessage({
        chatMessageId: id,
        authorId,
        authorName,
        streamName: stream.title ?? videoId,
        messageText,
      }).catch((err) => logger.warn({ err }, 'Push failed'));
    }
  },
  { connection, concurrency: 1 },
);
writer.on('failed', (job, err) => logger.error({ job: job?.id, err }, 'Journal write failed'));
writer.on('error', (err) => logger.error({ err }, 'Journal unavailable'));
