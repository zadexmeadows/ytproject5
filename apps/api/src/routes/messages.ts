import { Router } from 'express';
import { countMessages, findMessages, prisma, type MessageQueryFilters } from '@ytbot/db';
import { messageFilterSchema } from '@ytbot/shared';
import { z } from 'zod';
import { asyncHandler, validateQuery } from '../lib/http';

export const messagesRouter = Router();

const messageHistoryQuerySchema = z
  .object({
    streamId: z.string().uuid().optional(),
    from: z.string().datetime(),
    to: z.string().datetime(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(500).default(200)
  })
  .refine((value) => new Date(value.from).getTime() <= new Date(value.to).getTime(), {
    message: 'Start time must be before end time',
    path: ['from']
  });

messagesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const filters = validateQuery(messageFilterSchema, req.query);
    const page = filters.page ?? 1;
    const pageSize = filters.pageSize ?? 50;
    const messageFilters: MessageQueryFilters = {};
    for (const [key, value] of Object.entries(filters)) {
      if (key !== 'page' && key !== 'pageSize' && value !== undefined) {
        (messageFilters as any)[key] = value;
      }
    }
    const [messages, total] = await Promise.all([
      findMessages(prisma, messageFilters, { page, pageSize }),
      countMessages(prisma, messageFilters)
    ]);

    res.json({
      messages,
      pagination: {
        page,
        pageSize,
        total,
        pageCount: Math.ceil(total / pageSize)
      }
    });
  }),
);

messagesRouter.get(
  '/history',
  asyncHandler(async (req, res) => {
    const filters = validateQuery(messageHistoryQuerySchema, req.query);
    const page = filters.page ?? 1;
    const pageSize = filters.pageSize ?? 200;
    const messageFilters: MessageQueryFilters = {
      from: filters.from,
      to: filters.to
    };
    if (filters.streamId) messageFilters.streamId = filters.streamId;

    const [messages, total] = await Promise.all([
      findMessages(prisma, messageFilters, { page, pageSize, order: 'asc' }),
      countMessages(prisma, messageFilters)
    ]);

    res.json({
      messages,
      pagination: {
        page,
        pageSize,
        total,
        pageCount: Math.ceil(total / pageSize)
      }
    });
  }),
);

const contextQuery = z.object({
  size: z.coerce.number().int().min(1).max(100).default(15),
  direction: z.enum(['around', 'before', 'after']).default('around'),
});

messagesRouter.get(
  '/:id/context',
  asyncHandler(async (req, res) => {
    const { size = 15, direction = 'around' } = validateQuery(contextQuery, req.query);
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: 'Invalid message ID' });
      return;
    }
    const anchor = await prisma.chatMessage.findFirst({
      where: { id: id.data, stream: { deletedAt: null } },
      include: { stream: { select: { title: true, videoId: true } } }
    });
    if (!anchor) {
      res.status(404).json({ error: 'This message is no longer available.' });
      return;
    }
    // A capture batch shares a timestamp. Match the history view's UUID tie-breaker.
    const neighbors = (order: 'asc' | 'desc') => prisma.chatMessage.findMany({
      where: { streamId: anchor.streamId },
      cursor: { id: anchor.id },
      skip: 1,
      orderBy: [{ capturedAt: order }, { id: order }],
      take: size + 1
    });
    const [before, after] = await Promise.all([
      direction === 'after' ? [] : neighbors('desc'),
      direction === 'before' ? [] : neighbors('asc')
    ]);
    res.set('Cache-Control', 'no-store').json({
      messages: [
        ...before.slice(0, size).reverse(),
        ...(direction === 'around' ? [anchor] : []),
        ...after.slice(0, size)
      ],
      stream: anchor.stream,
      hasBefore: before.length > size,
      hasAfter: after.length > size
    });
  }),
);

messagesRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const message = await prisma.chatMessage.findUnique({
      where: { id: String(req.params.id) },
      include: { stream: true, author: true }
    });

    if (!message) {
      res.status(404).json({ error: 'Message not found', code: 'NOT_FOUND' });
      return;
    }

    res.json({ message });
  }),
);
