import { Queue } from 'bullmq';
import {
  EXPORT_QUEUE_NAME,
  ExportQueueJob
} from '@ytbot/shared';
import { env } from './env';

const connection = {
  url: env.REDIS_URL,
  maxRetriesPerRequest: null
};



export const exportQueue = new Queue<ExportQueueJob>(EXPORT_QUEUE_NAME, {
  connection
});
