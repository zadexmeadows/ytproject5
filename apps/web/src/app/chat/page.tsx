'use client';

import { FormEvent, UIEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowDown,
  Copy,
  Clock3,
  ExternalLink,
  Link2Off,
  MessageCircle,
  Pause,
  Play,
  Search,
  SlidersHorizontal,
  ChevronDown,
  UserRound,
  X,
} from 'lucide-react';
import { clsx } from 'clsx';
import { useRouter } from 'next/navigation';
import { DashboardShell } from '@/components/DashboardShell';
import { Button } from '@/components/Button';
import { apiFetch } from '@/lib/api';
import { useRealtime } from '@/components/RealtimeProvider';
import { ChatFeed, streamColor } from '@/components/ChatFeed';
import { formatDate, formatTime, parsePakistanDateTimeInput } from '@/lib/format';

interface MessageRow {
  id: string;
  authorId?: string | null;
  streamId: string;
  videoId: string;
  streamTitle: string | null;
  authorName: string;
  authorAvatarUrl: string | null;
  authorChannelId: string | null;
  messageText: string;
  messageType: string;
  badges: unknown;
  amount: string | null;
  currency: string | null;
  capturedAt: string;
  rawPayload: unknown;
}

interface StreamRow {
  id: string;
  videoId: string;
  title: string | null;
}

interface ChatAuthor {
  id: string;
  displayName: string;
  authorChannelId: string | null;
  avatarUrl: string | null;
}

interface MessagePart {
  type: 'text' | 'emoji';
  text: string;
  alt?: string | null;
  src?: string | null;
}

function atFeedBottom(feed: HTMLDivElement) {
  return feed.scrollHeight - feed.clientHeight - feed.scrollTop <= 1;
}

export default function ChatPage() {
  const router = useRouter();
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [streams, setStreams] = useState<StreamRow[]>([]);
  const [selected, setSelected] = useState<MessageRow | null>(null);
  const [tool, setTool] = useState<'filters' | 'extract' | null>(null);
  const [livePaused, setLivePaused] = useState(false);
  // Keep the rows being read stable even when the live buffer rolls over.
  const [reading, setReading] = useState<MessageRow[] | null>(null);
  const [selectedStreamId, setSelectedStreamId] = useState('');
  const [query, setQuery] = useState('');
  const search = query.trim().toLowerCase();
  const loadId = useRef(0);
  const [selectedAuthors, setSelectedAuthors] = useState<ChatAuthor[]>([]);
  const [userQuery, setUserQuery] = useState('');
  const [userResults, setUserResults] = useState<ChatAuthor[]>([]);
  const [userSearchLoading, setUserSearchLoading] = useState(false);
  const [extractFilters, setExtractFilters] = useState({
    streamId: '',
    from: '',
    to: '',
  });
  const [extractError, setExtractError] = useState('');
  const following = useRef(true);
  const renderedMessages = useRef(messages);
  const feedScrollRef = useRef<HTMLDivElement>(null);
  const selectedAuthorIds = useMemo(
    () => new Set(selectedAuthors.map((author) => author.id)),
    [selectedAuthors],
  );
  const messageMatchesSelectedAuthors = useCallback(
    (message: MessageRow) => selectedAuthors.length === 0 || selectedAuthors.some(author =>
      author.authorChannelId
        ? author.authorChannelId === message.authorChannelId
        : !message.authorChannelId && message.authorId === author.id
    ),
    [selectedAuthors],
  );

  const matches = useCallback((m: MessageRow) =>
    (!selectedStreamId || m.streamId === selectedStreamId) && messageMatchesSelectedAuthors(m) &&
    (!search || [m.authorName, m.messageText, m.streamTitle, m.videoId]
      .some(value => value?.toLowerCase().includes(search))),
    [messageMatchesSelectedAuthors, search, selectedStreamId]);
  const visibleMessages = useMemo(
    () => (reading ?? messages).filter(matches),
    [reading, messages, matches],
  );

  const load = useCallback(async () => {
    const request = ++loadId.current;
    const params = new URLSearchParams();
    if (selectedStreamId) params.set('streamId', selectedStreamId);
    params.set('pageSize', '200');
    const data = await apiFetch<{ messages: MessageRow[] }>(`/messages?${params}`);
    if (request === loadId.current) setMessages(data.messages.reverse());
  }, [selectedStreamId]);

  useEffect(() => {
    void apiFetch<{ streams: StreamRow[] }>('/streams').then((data) => setStreams(data.streams));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const query = userQuery.trim();
    if (query.length < 2) {
      setUserResults([]);
      setUserSearchLoading(false);
      return;
    }

    setUserSearchLoading(true);
    const timeout = window.setTimeout(() => {
      void apiFetch<{ users: ChatAuthor[] }>(`/users/search?q=${encodeURIComponent(query)}`)
        .then((data) => setUserResults(data.users))
        .catch(() => setUserResults([]))
        .finally(() => setUserSearchLoading(false));
    }, 250);

    return () => window.clearTimeout(timeout);
  }, [userQuery]);

  useRealtime(
    useCallback(
      (event) => {
        if (event.type === 'stream.status') {
          const data = JSON.parse(event.data) as {
            payload: {
              streamId: string;
              title?: string | null;
            };
          };

          if ('title' in data.payload) {
            setStreams((current) =>
              current.map((stream) =>
                stream.id === data.payload.streamId
                  ? { ...stream, title: data.payload.title ?? null }
                  : stream,
              ),
            );
            setMessages((current) =>
              current.map((message) =>
                message.streamId === data.payload.streamId
                  ? { ...message, streamTitle: data.payload.title ?? null }
                  : message,
              ),
            );
            setSelected((current) =>
              current && current.streamId === data.payload.streamId
                ? { ...current, streamTitle: data.payload.title ?? null }
                : current,
            );
          }
          return;
        }

        if (event.type !== 'chat.message') return;
        const data = JSON.parse(event.data) as {
          payload: MessageRow;
        };
        const message = data.payload as MessageRow;
        if (livePaused) return;
        if (selectedStreamId && message.streamId !== selectedStreamId) return;

        // WebKit may deliver scroll events after an incoming message.
        const feed = feedScrollRef.current;
        if (following.current && feed && !atFeedBottom(feed)) {
          following.current = false;
          setReading(renderedMessages.current);
        }
        setMessages((current) => [...current.slice(-249), message]);
      },
      [livePaused, selectedStreamId],
    ),
  );

  useLayoutEffect(() => {
    following.current = true;
    setReading(null);
  }, [selectedStreamId]);

  const handleFeedScroll = (event: UIEvent<HTMLDivElement>) => {
    const feed = event.currentTarget;
    const atBottom = atFeedBottom(feed);
    following.current = atBottom;
    if (atBottom) setReading(null);
    else if (!reading) setReading(messages);
  };

  useLayoutEffect(() => {
    const feed = feedScrollRef.current;
    renderedMessages.current = reading ?? messages;
    if (feed && !reading && following.current) feed.scrollTop = feed.scrollHeight;
  }, [visibleMessages, reading, messages]);

  useLayoutEffect(() => {
    const feed = feedScrollRef.current;
    if (!feed) return;
    let height = feed.clientHeight;
    const observer = new ResizeObserver(() => {
      if (feed.clientHeight === height) return;
      height = feed.clientHeight;
      if (following.current) feed.scrollTop = feed.scrollHeight;
      else if (feed.scrollHeight <= height) {
        following.current = true;
        setReading(null);
      }
    });
    observer.observe(feed);
    return () => observer.disconnect();
  }, []);

  const toggleDisplayPause = () => {
    if (livePaused) void load();
    setLivePaused(!livePaused);
  };

  function addSelectedAuthor(author: ChatAuthor) {
    if (selectedAuthorIds.has(author.id)) return;
    setSelectedAuthors((current) => [...current, author]);
    setUserQuery('');
    setUserResults([]);
  }

  function removeSelectedAuthor(authorId: string) {
    setSelectedAuthors((current) => current.filter((author) => author.id !== authorId));
  }

  function clearSelectedAuthors() {
    setSelectedAuthors([]);
  }

  function openPastExtract(event: FormEvent) {
    event.preventDefault();
    setExtractError('');

    if (!extractFilters.from || !extractFilters.to) {
      setExtractError('Choose both start and end time.');
      return;
    }

    const from = parsePakistanDateTimeInput(extractFilters.from);
    const to = parsePakistanDateTimeInput(extractFilters.to);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      setExtractError('Choose a valid time range.');
      return;
    }

    if (from.getTime() > to.getTime()) {
      setExtractError('Start time must be before end time.');
      return;
    }

    const params = new URLSearchParams({
      from: from.toISOString(),
      to: to.toISOString(),
    });
    if (extractFilters.streamId) params.set('streamId', extractFilters.streamId);
    router.push(`/chat/history?${params.toString()}`);
  }

  return (
    <DashboardShell hideHeader mainClassName="max-w-none px-3 py-3 sm:px-4 lg:px-5">
      <div
        className="app-live-chat-page flex min-w-0 flex-col gap-1"
        onKeyDown={(event) => {
          if (event.key === 'Escape') setTool(null);
        }}
      >
        <div className="ledger-tools">
          <h1 className="font-semibold tracking-tight">
            {livePaused ? 'Feed paused' : 'Live Chat'}
          </h1>
          <label className="ledger-search">
            <Search size={17} aria-hidden />
            <input type="search" value={query} aria-label="Search recent messages"
              placeholder="Search messages" onChange={e => setQuery(e.target.value)} />
          </label>
          {(
            [
              {
                id: 'filters',
                label: 'Display Filters',
                Icon: SlidersHorizontal,
              },
              { id: 'extract', label: 'Past Chat Extract', Icon: Archive },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              aria-controls={'chat-' + id}
              aria-label={label}
              title={label}
              aria-expanded={tool === id}
              className="chat-tool"
              onClick={() => setTool((current) => (current === id ? null : id))}
            >
              <Icon size={17} />
              <span className="hidden xl:inline">{label}</span>
              {id === 'filters' && (selectedStreamId || selectedAuthors.length > 0) ? (
                <span className="rounded-full bg-blue-600 px-1.5 text-xs text-white">
                  {Number(Boolean(selectedStreamId)) + selectedAuthors.length}
                </span>
              ) : null}
              <ChevronDown
                size={14}
                className={clsx('hidden xl:block', tool === id && 'rotate-180')}
              />
            </button>
          ))}
          <button
            type="button"
            aria-label={livePaused ? 'Resume visible feed' : 'Pause visible feed'}
            title={livePaused ? 'Resume visible feed' : 'Pause visible feed'}
            onClick={toggleDisplayPause}
            className="chat-tool shrink-0"
          >
            {livePaused ? <Play size={16} /> : <Pause size={16} />}
            <span className="hidden sm:inline">{livePaused ? 'Resume' : 'Pause'}</span>
          </button>
        </div>
        <div className="ledger-streams" role="group" aria-label="Filter by stream">
          <button type="button" aria-pressed={!selectedStreamId} onClick={() => setSelectedStreamId('')}>
            All streams
          </button>
          {streams.map(s => (
            <button key={s.id} type="button" aria-pressed={selectedStreamId===s.id}
              title={s.title || s.videoId} onClick={() => setSelectedStreamId(s.id)}>
              <i aria-hidden className={streamColor(s.videoId)} />
              <span className="truncate">{s.title || s.videoId}</span>
            </button>
          ))}
        </div>
        <div id="chat-filters" hidden={tool !== 'filters'} className="app-live-chat-controls">
          {' '}
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className="grid min-w-0 content-start gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Stream
              </span>
              <select
                value={selectedStreamId}
                onChange={(event) => setSelectedStreamId(event.target.value)}
                className="h-10 min-w-0 w-full rounded-md border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">All streams</option>
                {streams.map((stream) => (
                  <option key={stream.id} value={stream.id}>
                    {stream.title ?? stream.videoId}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid gap-2">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Users
                </span>
                {selectedAuthors.length > 0 ? (
                  <button
                    type="button"
                    onClick={clearSelectedAuthors}
                    className="text-xs font-semibold text-blue-600 hover:text-blue-500 dark:text-blue-300"
                  >
                    Clear
                  </button>
                ) : null}
              </div>

              <div className="relative">
                <Search
                  size={15}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  value={userQuery}
                  onChange={(event) => setUserQuery(event.target.value)}
                  aria-label="Search users to add"
                  placeholder="Search users to add"
                  className="h-10 w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              {userQuery.trim().length >= 2 ? (
                <div className="max-h-52 overflow-y-auto rounded-md border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-950">
                  {userSearchLoading ? (
                    <div className="px-3 py-2 text-sm text-slate-500">Searching users...</div>
                  ) : userResults.length > 0 ? (
                    userResults.map((author) => (
                      <button
                        key={author.id}
                        type="button"
                        disabled={selectedAuthorIds.has(author.id)}
                        onClick={() => addSelectedAuthor(author)}
                        className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left text-sm transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-slate-900"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <SmallAuthorAvatar author={author} />
                          <span className="truncate font-medium">{author.displayName} <small className="text-slate-400">{author.authorChannelId ? '…' + author.authorChannelId.slice(-6) : 'Unresolved'}</small></span>
                        </span>
                      </button>
                    ))
                  ) : (
                    <div className="px-3 py-2 text-sm text-slate-500">No matching users found.</div>
                  )}
                </div>
              ) : null}

              <div className="flex flex-wrap gap-2 empty:hidden">
                {selectedAuthors.length > 0 &&
                  selectedAuthors.map((author) => (
                    <span
                      key={author.id}
                      className="inline-flex max-w-full items-center gap-2 rounded-md bg-blue-50 px-2 py-1.5 text-sm font-medium text-blue-700 dark:bg-blue-950/70 dark:text-blue-200"
                    >
                      <SmallAuthorAvatar author={author} size="sm" />
                      <span className="truncate">{author.displayName}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${author.displayName}`}
                        onClick={() => removeSelectedAuthor(author.id)}
                        className="rounded-full p-0.5 hover:bg-blue-100 dark:hover:bg-blue-900"
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ))}
              </div>
            </div>
          </div>
        </div>
        <div id="chat-extract" hidden={tool !== 'extract'} className="app-live-chat-controls">
          {' '}
          <form
            className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_14rem_14rem_auto] items-end"
            onSubmit={openPastExtract}
          >
            <label>
              Stream
              <select
                value={extractFilters.streamId}
                onChange={(event) =>
                  setExtractFilters((current) => ({
                    ...current,
                    streamId: event.target.value,
                  }))
                }
                className="h-10 w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">All streams</option>
                {streams.map((stream) => (
                  <option key={stream.id} value={stream.id}>
                    {stream.title ?? stream.videoId}
                  </option>
                ))}
              </select>
            </label>
            <label>
              From (PKT)
              <input
                type="datetime-local"
                value={extractFilters.from}
                aria-label="Start time (Pakistan Standard Time)"
                onChange={(event) =>
                  setExtractFilters((current) => ({
                    ...current,
                    from: event.target.value,
                  }))
                }
                className="h-10 w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
            <label>
              To (PKT)
              <input
                type="datetime-local"
                value={extractFilters.to}
                aria-label="End time (Pakistan Standard Time)"
                onChange={(event) =>
                  setExtractFilters((current) => ({
                    ...current,
                    to: event.target.value,
                  }))
                }
                className="h-10 w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
            <Button type="submit" className="h-10 whitespace-nowrap">
              <ExternalLink size={16} />
              Open Extract
            </Button>
            {extractError ? (
              <div className="col-span-full rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-200">
                {extractError}
              </div>
            ) : null}
          </form>
        </div>
        <ChatFeed
          title="Live Chat"
          ledger
          live={!livePaused}
          showHeader={false}
          compact
          density="tight"
          messages={visibleMessages}
          onMessageClick={(message) => setSelected(message as MessageRow)}
          bodyRef={feedScrollRef}
          onBodyScroll={handleFeedScroll}
          className={clsx("app-live-chat-feed min-h-0 flex-1 rounded-xl", selectedStreamId && "single-stream")}
          bodyClassName="h-full px-3 py-3 pb-10 sm:px-4"
          emptyText={
            search ? 'No matching messages in the recent feed' : selectedAuthors.length > 0
              ? 'No live messages from selected users yet'
              : 'No messages found'
          }
          bodyOverlay={
            <>
              {reading ? (
                <button
                  type="button"
                  onClick={() => { following.current = true; setReading(null); }}
                  className="pointer-events-auto absolute bottom-4 left-1/2 inline-flex -translate-x-1/2 items-center gap-2 rounded-full border border-blue-400/30 bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-lg shadow-blue-950/40 transition hover:bg-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-300"
                >
                  <ArrowDown size={14} />
                  Latest
                </button>
              ) : null}
            </>
          }
        />
      </div>

      {selected ? <MessageInspector message={selected} onClose={() => setSelected(null)} /> : null}
    </DashboardShell>
  );
}

function SmallAuthorAvatar({ author, size = 'md' }: { author: ChatAuthor; size?: 'sm' | 'md' }) {
  const className = size === 'sm' ? 'h-5 w-5' : 'h-7 w-7';
  if (author.avatarUrl) {
    return (
      <img
        src={author.avatarUrl}
        alt=""
        className={`${className} rounded-full object-cover ring-1 ring-white/10`}
      />
    );
  }

  return (
    <span
      className={`${className} inline-flex shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-semibold text-white`}
    >
      {Array.from(author.displayName.replace(/^@/, '').trim())[0]?.toUpperCase() ?? '?'}
    </span>
  );
}

function MessageInspector({ message, onClose }: { message: MessageRow; onClose: () => void }) {
  const channelUrl = getPublicChannelUrl(message);
  const [copyStatus, setCopyStatus] = useState('Copy ID');
  const badges = getVisibleBadges(message);
  const streamLabel = message.streamTitle ?? message.videoId;

  return (
    <aside className="fixed inset-y-0 right-0 z-50 w-full max-w-lg border-l border-slate-800 bg-[#070b12] text-slate-100 shadow-[0_24px_80px_rgba(2,6,23,0.55)]">
      <div className="flex h-16 items-center justify-between border-b border-white/10 px-5">
        <div>
          <h2 className="text-base font-semibold">Message Inspector</h2>
          <p className="text-xs text-slate-400">Clean view of the selected chat message</p>
        </div>
        <Button
          variant="ghost"
          className="h-8 w-8 p-0 text-slate-200 hover:bg-white/10"
          aria-label="Close"
          onClick={onClose}
        >
          <X size={16} />
        </Button>
      </div>

      <div className="h-[calc(100%-4rem)] space-y-4 overflow-y-auto p-4 sm:p-5">
        <InspectorSection icon={<UserRound size={17} />} title="User">
          <div className="flex items-start gap-4">
            <Avatar name={message.authorName} url={message.authorAvatarUrl} />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Channel Username
              </div>
              <div className="mt-1 break-words text-base font-medium text-[#b6c4d6]">
                {message.authorName}
              </div>
              {message.authorChannelId ? (
                <div className="mt-2 text-xs text-slate-400">
                  <div className="text-emerald-300">Channel ID confirmed</div>
                  <code className="select-all break-all">{message.authorChannelId}</code>
                  <button type="button" className="ml-2 inline-flex items-center gap-1 text-blue-300" onClick={async () => {
                    try { await navigator.clipboard.writeText(message.authorChannelId!); setCopyStatus('Copied'); }
                    catch { setCopyStatus('Select ID to copy'); }
                  }}><Copy size={12}/>{copyStatus}</button>
                </div>
              ) : <div className="mt-2 text-xs text-slate-400">Channel ID unresolved</div>}
            </div>
          </div>

          <div className="mt-4">
            <div className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">
              Badges
            </div>
            {badges.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {badges.map((badge) => (
                  <span
                    key={badge}
                    className="rounded-md bg-violet-500/20 px-2.5 py-1 text-xs font-semibold text-violet-100"
                  >
                    {badge}
                  </span>
                ))}
              </div>
            ) : (
              <div className="text-sm text-slate-400">No public badges visible.</div>
            )}
          </div>
        </InspectorSection>

        <InspectorSection icon={<MessageCircle size={17} />} title="Message">
          <ChatFeed title="Message" messages={[message]} compact showHeader={false} contextButton />
        </InspectorSection>

        <InspectorSection icon={<Clock3 size={17} />} title="Message Information">
          <div className="grid gap-3 sm:grid-cols-2">
            <InfoTile
              label="Message Time"
              value={formatMessageTime(message.capturedAt)}
              helper={formatDate(message.capturedAt)}
            />
            <InfoTile label="Message Type" value={friendlyMessageType(message)} />
            <InfoTile
              label="Stream"
              value={streamLabel}
              helper={message.streamTitle ? message.videoId : undefined}
              wide
            />
          </div>
        </InspectorSection>

        <InspectorSection title="Channel">
          {channelUrl ? (
            <a
              href={channelUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-blue-600 px-4 text-sm font-semibold text-white transition hover:bg-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-400"
            >
              <ExternalLink size={16} />
              Open YouTube Channel
            </a>
          ) : (
            <div>
              <button
                type="button"
                disabled
                className="inline-flex h-11 w-full cursor-not-allowed items-center justify-center gap-2 rounded-md border border-white/10 bg-white/[0.03] px-4 text-sm font-semibold text-slate-500"
              >
                <Link2Off size={16} />
                Open YouTube Channel
              </button>
              <p className="mt-2 text-center text-xs text-slate-500">Channel link unavailable.</p>
            </div>
          )}
        </InspectorSection>
      </div>
    </aside>
  );
}

function InspectorSection({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: React.ReactNode | undefined;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 shadow-[0_18px_44px_rgba(0,0,0,0.22)]">
      <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-100">
        {icon ? <span className="text-blue-300">{icon}</span> : null}
        {title}
      </div>
      {children}
    </section>
  );
}

function InfoTile({
  label,
  value,
  helper,
  wide = false,
}: {
  label: string;
  value: string;
  helper?: string | undefined;
  wide?: boolean;
}) {
  return (
    <div
      className={clsx('rounded-xl border border-white/10 bg-black/20 p-3', wide && 'sm:col-span-2')}
    >
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 break-words text-sm font-semibold text-slate-100">{value}</div>
      {helper ? <div className="mt-1 break-words text-xs text-slate-500">{helper}</div> : null}
    </div>
  );
}

function Avatar({ name, url }: { name: string; url?: string | null }) {
  if (url) {
    return (
      <img src={url} alt="" className="h-16 w-16 rounded-2xl object-cover ring-1 ring-white/10" />
    );
  }

  return (
    <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500 to-violet-600 text-xl font-semibold text-white ring-1 ring-white/10">
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}

function getMessageParts(message: MessageRow): MessagePart[] {
  if (!isRecord(message.rawPayload)) return [];
  const parts = message.rawPayload.messageParts;
  if (!Array.isArray(parts)) return [];

  return parts
    .map((part): MessagePart | null => {
      if (!isRecord(part)) return null;
      const type = part.type === 'emoji' ? 'emoji' : 'text';
      const text = typeof part.text === 'string' ? part.text : '';
      if (!text && type !== 'emoji') return null;

      return {
        type,
        text: text || '[emoji]',
        alt: typeof part.alt === 'string' ? part.alt : null,
        src: typeof part.src === 'string' ? part.src : null,
      };
    })
    .filter((part): part is MessagePart => Boolean(part));
}

function getVisibleBadges(message: MessageRow) {
  if (!Array.isArray(message.badges)) return [];
  const labels = new Set<string>();

  for (const badge of message.badges) {
    if (!isRecord(badge)) continue;
    const label = typeof badge.label === 'string' && badge.label.trim() ? badge.label.trim() : null;
    const type = typeof badge.type === 'string' && badge.type.trim() ? badge.type.trim() : null;
    if (label) labels.add(label);
    else if (type) labels.add(type.charAt(0).toUpperCase() + type.slice(1));
  }

  return Array.from(labels);
}

function getPublicChannelUrl(message: MessageRow) {
  if (message.authorChannelId) return 'https://www.youtube.com/channel/' + encodeURIComponent(message.authorChannelId);
  if (!isRecord(message.rawPayload)) return youtubeHandleUrl(message.authorName);
  const rawAuthorUrl = message.rawPayload.rawAuthorUrl;
  if (typeof rawAuthorUrl !== 'string' || !rawAuthorUrl.trim())
    return youtubeHandleUrl(message.authorName);

  try {
    const parsed = new URL(rawAuthorUrl, 'https://www.youtube.com');
    const host = parsed.hostname.replace(/^www\./, '');
    const isYoutube = host === 'youtube.com' || host === 'm.youtube.com';
    const isChannelPath =
      parsed.pathname.startsWith('/channel/') ||
      parsed.pathname.startsWith('/@') ||
      parsed.pathname.startsWith('/c/') ||
      parsed.pathname.startsWith('/user/');

    if (!isYoutube || !isChannelPath) return youtubeHandleUrl(message.authorName);
    return `https://www.youtube.com${parsed.pathname}`;
  } catch {
    return youtubeHandleUrl(message.authorName);
  }
}

function youtubeHandleUrl(authorName: string) {
  if (!authorName.trim().startsWith('@')) return null;
  const handle = authorName.trim().replace(/^@+/, '');
  if (!handle) return null;
  return `https://www.youtube.com/@${encodeURIComponent(handle)}`;
}

function friendlyMessageType(message: MessageRow) {
  const type = message.messageType.toUpperCase();
  if (type === 'SUPERCHAT')
    return message.amount
      ? `Super Chat (${message.currency ?? ''}${message.amount})`
      : 'Super Chat';
  if (type === 'MEMBERSHIP') return 'Membership';
  if (type === 'PINNED') return 'Pinned';
  if (type === 'MODERATOR') return 'Moderator';
  if (type === 'OWNER') return 'Owner';
  if (type === 'SYSTEM') return 'System';

  const parts = getMessageParts(message);
  if (parts.length > 0 && parts.every((part) => part.type === 'emoji')) return 'Emoji';
  return 'Text';
}

function formatMessageTime(value: string) {
  return formatTime(value);
}


function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
