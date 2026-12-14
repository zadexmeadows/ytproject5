import crypto from 'node:crypto';
import type { MessageType } from '@ytbot/shared';
import type { ExcludedChatUser } from '../lib/settings';

export interface RawDomMessage {
  domId?: string | null;
  tagName: string;
  authorName: string;
  authorAvatarUrl?: string | null;
  rawAuthorUrl?: string | null;
  rendererChannelId?: string | null;
  rendererMessageId?: string | null;
  messageText: string;
  messageParts?: Array<{
    type: 'text' | 'emoji';
    text: string;
    alt?: string | null;
    src?: string | null;
    emojiId?: string | null;
  }>;
  timestampText?: string | null;
  badges: Array<{ type?: string; label?: string; text?: string }>;
  amountText?: string | null;
}

const channelIdPattern = /^UC[A-Za-z0-9_-]{22}$/;

export function resolveChannel(raw: RawDomMessage) {
  const direct = raw.domId && raw.domId === raw.rendererMessageId &&
    raw.rendererChannelId && channelIdPattern.test(raw.rendererChannelId)
    ? raw.rendererChannelId : null;
  let link: string | null = null;
  if (raw.rawAuthorUrl) {
    try {
      const url = new URL(raw.rawAuthorUrl, 'https://www.youtube.com');
      if (url.protocol === 'https:' && /^(?:www\.|m\.)?youtube\.com$/.test(url.hostname)) {
        link = url.pathname.match(/^\/channel\/(UC[A-Za-z0-9_-]{22})\/?$/)?.[1] ?? null;
      }
    } catch { /* An invalid link is not evidence. */ }
  }
  if (direct && link && direct !== link) return { id: null, source: 'conflict' };
  return { id: direct ?? link, source: direct ? 'renderer' : link ? 'channel-link' : 'unresolved' };
}

export function isExcludedAuthor(
  authorName: string,
  authorChannelId: string | null | undefined,
  excludedUsers: ExcludedChatUser[],
): boolean {
  const normalizedAuthorName = authorName.trim().toLowerCase();
  return excludedUsers.some((user) => {
    if (!user.authorId) return user.displayName.trim().toLowerCase() === normalizedAuthorName;
    if (authorChannelId) return user.authorChannelId === authorChannelId;
    return !user.authorChannelId && user.displayName.trim().toLowerCase() === normalizedAuthorName;
  });
}

export function stableMessageId(videoId: string, raw: RawDomMessage): string {
  if (raw.domId && raw.domId.length > 6) {
    return raw.domId;
  }

  const hash = crypto
    .createHash('sha256')
    .update([videoId, raw.tagName, raw.authorName, raw.messageText, raw.timestampText ?? ''].join('|'))
    .digest('hex')
    .slice(0, 32);

  return `dom-${hash}`;
}

export function detectMessageType(raw: RawDomMessage): MessageType {
  const tag = raw.tagName.toLowerCase();
  const badgeTypes = raw.badges.map((badge) => String(badge.type ?? badge.label ?? '').toLowerCase());

  if (tag.includes('paid') || raw.amountText) return 'SUPERCHAT';
  if (tag.includes('membership')) return 'MEMBERSHIP';
  if (tag.includes('banner')) return 'PINNED';
  if (tag.includes('viewer-engagement')) return 'SYSTEM';
  if (badgeTypes.some((badge) => badge.includes('owner'))) return 'OWNER';
  if (badgeTypes.some((badge) => badge.includes('moderator'))) return 'MODERATOR';
  return 'NORMAL';
}

export function parseAmount(amountText?: string | null): { amount?: number; currency?: string } {
  if (!amountText) return {};
  const trimmed = amountText.trim();
  const numeric = trimmed.match(/[0-9]+(?:[.,][0-9]+)?/)?.[0]?.replace(',', '.');
  const amount = numeric ? Number(numeric) : undefined;
  const currency =
    trimmed.match(/[A-Z]{3}/)?.[0] ?? trimmed.match(/^[^\d\s]+/)?.[0] ?? trimmed.match(/[^\d\s]+$/)?.[0];
  const result: { amount?: number; currency?: string } = {};
  if (typeof amount === 'number' && Number.isFinite(amount)) result.amount = amount;
  if (currency) result.currency = currency;
  return result;
}

export function parseTimestamp(timestampText?: string | null): Date | null {
  if (!timestampText) return null;
  const match = timestampText.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]),
    second = Number(match[3] ?? 0);
  if (minute > 59 || second > 59 || hour > 23 || (match[4] && (hour < 1 || hour > 12))) return null;
  if (match[4]) hour = (hour % 12) + (match[4].toLowerCase() === 'pm' ? 12 : 0);
  const date = new Date();
  date.setHours(hour, minute, second, 0);
  if (date.getTime() > Date.now() + 60000) date.setDate(date.getDate() - 1);
  return date;
}
