import { prisma } from '@ytbot/db';
import { Supervisor } from './capture/Supervisor';
import { PublicYouTubeLiveChatAdapter } from './capture/PublicYouTubeLiveChatAdapter';
import { writer, journal } from './capture/Journal';
import { redis } from './lib/redis';
import { logger } from './lib/logger';
const supervisor = new Supervisor(new PublicYouTubeLiveChatAdapter());
const reconcile = () =>
  void supervisor.sweep().catch((err) => logger.error({ err }, 'Reconciliation delayed'));
const timer = setInterval(reconcile, 3000);
reconcile();
let cleaning = false;
const cleanup = setInterval(() => {
  if (cleaning) return;
  cleaning = true;
  void cleanupRetention()
    .finally(() => {
      cleaning = false;
    })
    .catch((error) => {
      logger.warn({ err: error }, 'Retention cleanup failed');
    });
}, 60 * 60_000);

async function cleanupRetention() {
  const setting = await prisma.systemSetting.findUnique({ where: { key: 'retentionDays' } });
  const retentionDays = Number(setting?.value ?? 365);
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60_000);
  if (!Number.isInteger(retentionDays) || retentionDays < 1) return;
  for (let i = 0; i < 100; i++) {
    const removed = await prisma.$executeRaw`DELETE FROM chat_messages WHERE id IN
      (SELECT id FROM chat_messages WHERE captured_at < ${cutoff} ORDER BY captured_at LIMIT 2000)`;
    if (removed < 2000) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function stop() {
  clearInterval(timer);
  clearInterval(cleanup);
  await supervisor.shutdown();
  await writer.close();
  await journal.close();
  await prisma.$disconnect();
  await redis.quit();
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void stop());
