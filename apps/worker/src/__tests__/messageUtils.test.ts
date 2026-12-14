import { describe, expect, it } from 'vitest';
import { detectMessageType, parseAmount, stableMessageId, resolveChannel } from '../capture/messageUtils';

describe('channel evidence', () => {
  const id = 'UC' + 'a'.repeat(22);
  const row = { tagName: 'text', authorName: '@same', badges: [], messageText: 'hello',
    domId: 'message-1', rendererMessageId: 'message-1', rendererChannelId: id };
  it('requires a matching renderer and a valid channel ID', () => {
    expect(resolveChannel(row).id).toBe(id);
    expect(resolveChannel({ ...row, rendererMessageId: 'other' }).id).toBeNull();
    expect(resolveChannel({ ...row, rendererChannelId: 'UCshort' }).id).toBeNull();
  });
  it('accepts only direct YouTube channel links as fallback', () => {
    const unknown = { ...row, rendererChannelId: null };
    expect(resolveChannel({ ...unknown, rawAuthorUrl: '/channel/' + id }).id).toBe(id);
    for (const rawAuthorUrl of ['/@same', 'https://fake.example/channel/' + id, 'https://[']) {
      expect(resolveChannel({ ...unknown, rawAuthorUrl }).id).toBeNull();
    }
  });
  it('rejects conflicting evidence even with the same name', () => {
    expect(resolveChannel({ ...row, rawAuthorUrl: '/channel/' + id.toUpperCase() }).id).toBeNull();
  });
});

describe('message utilities', () => {
  it('detects paid messages', () => {
    expect(
      detectMessageType({
        tagName: 'yt-live-chat-paid-message-renderer',
        authorName: 'Ada',
        messageText: 'Great stream',
        amountText: '$10.00',
        badges: []
      }),
    ).toBe('SUPERCHAT');
  });

  it('creates stable fallback IDs', () => {
    const raw = {
      tagName: 'yt-live-chat-text-message-renderer',
      authorName: 'Ada',
      messageText: 'hello',
      timestampText: '12:30',
      badges: []
    };
    expect(stableMessageId('abcDEF_123-', raw)).toBe(stableMessageId('abcDEF_123-', raw));
  });

  it('parses visible Super Chat amounts', () => {
    expect(parseAmount('$10.50')).toEqual({ amount: 10.5, currency: '$' });
    expect(parseAmount('USD 2.00')).toEqual({ amount: 2, currency: 'USD' });
  });
});
