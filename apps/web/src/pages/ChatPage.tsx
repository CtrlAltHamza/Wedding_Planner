import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useOutletContext } from 'react-router-dom';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { chatBodySchema } from '@wedding-planner/shared';
import { configuredBackendOrigin } from '../lib/endpoints';
import { api, refreshSession, socketToken } from '../lib/api';
import { useAuth } from '../lib/auth';
import { queryClient } from '../lib/query';
import { mergeMessages } from '../lib/chat';
import type { ChatHistory, ChatMessage } from '../lib/chat';
import type { EventRecord, Page, WeddingOutlet } from '../lib/types';
import { eventTime } from '../lib/time';
import { Button, ErrorPanel, Icon, Spinner } from '../components/ui';
type Ack<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
function emit<T>(socket: Socket, name: string, data: unknown) {
  return new Promise<T>((resolve, reject) => {
    socket.timeout(10000).emit(name, data, (error: Error | null, result: Ack<T>) => {
      if (error) reject(new Error('Connection timed out. You can retry this message.'));
      else if (!result.ok) reject(new Error(result.error.message));
      else resolve(result.data);
    });
  });
}
export function ChatPage() {
  const { wedding } = useOutletContext<WeddingOutlet>(),
    { user } = useAuth(),
    [selected, setSelected] = useState(''),
    [connection, setConnection] = useState('Connecting…'),
    [live, setLive] = useState<Record<string, ChatMessage[]>>({}),
    [unread, setUnread] = useState<Record<string, number>>({}),
    [typing, setTyping] = useState<Record<string, number>>({}),
    [draft, setDraft] = useState(''),
    [error, setError] = useState(''),
    [sending, setSending] = useState(false),
    [retry, setRetry] = useState<{ body: string; id: string } | null>(null),
    [nearBottom, setNearBottom] = useState(true),
    [newCount, setNewCount] = useState(0);
  const socket = useRef<Socket | null>(null),
    current = useRef(selected),
    scroller = useRef<HTMLDivElement>(null),
    top = useRef<HTMLDivElement>(null),
    lastTyped = useRef(0),
    atBottom = useRef(true),
    joined = useRef(new Set<string>()),
    seen = useRef(new Set<string>());
  current.current = selected;
  atBottom.current = nearBottom;
  const events = useQuery({
    queryKey: ['chat-events', wedding.id],
    queryFn: async ({ signal }) => {
      const items: EventRecord[] = [];
      for (let offset = 0; offset < 10000; offset += 100) {
        const page = await api<Page<EventRecord>>(
          '/api/weddings/' + wedding.id + '/events?limit=100&offset=' + offset,
          { signal },
        );
        items.push(...page.items);
        if (items.length >= page.total) break;
      }
      return items;
    },
  });
  useEffect(() => {
    if (!selected && events.data?.length) setSelected(events.data[0]!.id);
  }, [events.data, selected]);
  const roomIds = events.data?.map((event) => event.id).join(',') ?? '';
  useEffect(() => {
    if (!roomIds) return;
    const rooms = joined.current;
    let stopped = false,
      reconnect: ReturnType<typeof setTimeout> | undefined;
    const client = io(configuredBackendOrigin, {
      autoConnect: false,
      transports: ['websocket', 'polling'],
      auth: (callback) => {
        void refreshSession()
          .then(() => socketToken())
          .then((token) => {
            if (!stopped) callback({ token });
          })
          .catch(() => {
            if (!stopped) setConnection('Sign in again to reconnect.');
          });
      },
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
    });
    socket.current = client;
    client.on('connect', () => {
      void queryClient.invalidateQueries({ queryKey: ['chat-history', wedding.id] });
      setConnection('Connected');
      rooms.clear();
      const ids = roomIds.split(','),
        active = current.current;
      const subscriptions = [...new Set([active, ...ids].filter(Boolean))].slice(0, 20);
      for (const eventId of subscriptions)
        void emit(client, 'chat:join', { weddingId: wedding.id, eventId })
          .then(() => {
            joined.current.add(eventId);
          })
          .catch(() => {
            if (eventId === current.current) setConnection('This event is unavailable.');
          });
    });
    client.on('disconnect', (reason: string) => {
      rooms.clear();
      setConnection('Reconnecting…');
      if (reason === 'io server disconnect')
        reconnect = setTimeout(() => {
          if (!stopped) client.connect();
        }, 1500);
    });
    client.on('connect_error', () => setConnection('Connection unavailable. Retrying…'));
    client.on('chat:message', (message: ChatMessage) => {
      if (
        message.weddingId !== wedding.id ||
        !roomIds.split(',').includes(message.eventId) ||
        seen.current.has(message.id)
      )
        return;
      seen.current.add(message.id);
      if (seen.current.size > 10000) seen.current.delete(seen.current.values().next().value!);
      setLive((old) => ({
        ...old,
        [message.eventId]: mergeMessages(old[message.eventId] ?? [], [message]).slice(-1000),
      }));
      if (message.senderId !== user?.id) {
        if (message.eventId !== current.current || document.visibilityState !== 'visible')
          setUnread((old) => ({ ...old, [message.eventId]: (old[message.eventId] ?? 0) + 1 }));
        else if (!atBottom.current) setNewCount((old) => old + 1);
      }
      if (message.eventId === current.current && atBottom.current)
        requestAnimationFrame(() => {
          scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
        });
    });
    client.on('chat:typing', (data: { eventId: string; userId: string; typing: boolean }) => {
      if (data.eventId === current.current && data.userId !== user?.id)
        setTyping((old) => ({ ...old, [data.userId]: data.typing ? Date.now() + 4000 : 0 }));
    });
    client.connect();
    const timer = setInterval(
      () =>
        setTyping((old) =>
          Object.fromEntries(Object.entries(old).filter(([, until]) => until > Date.now())),
        ),
      1000,
    );
    return () => {
      stopped = true;
      clearTimeout(reconnect);
      clearInterval(timer);
      client.removeAllListeners();
      client.disconnect();
      socket.current = null;
      rooms.clear();
    };
  }, [roomIds, wedding.id, user?.id]);
  const history = useInfiniteQuery({
    queryKey: ['chat-history', wedding.id, selected],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      api<ChatHistory>(
        '/api/weddings/' +
          wedding.id +
          '/events/' +
          selected +
          '/messages?limit=50' +
          (pageParam ? '&cursor=' + encodeURIComponent(pageParam) : ''),
        { signal },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: !!selected,
    staleTime: 0,
  });
  useEffect(() => {
    setTyping({});
    setNewCount(0);
    setDraft('');
    setRetry(null);
    setError('');
    setUnread((old) => ({ ...old, [selected]: 0 }));
    setNearBottom(true);
    const client = socket.current;
    if (client?.connected && selected && !joined.current.has(selected)) {
      const oldest = joined.current.values().next().value;
      if (joined.current.size >= 20 && oldest) {
        void emit(client, 'chat:leave', { weddingId: wedding.id, eventId: oldest });
        joined.current.delete(oldest);
      }
      void emit(client, 'chat:join', { weddingId: wedding.id, eventId: selected })
        .then(() => joined.current.add(selected))
        .catch(() => setConnection('This event is unavailable.'));
    }
    requestAnimationFrame(() => {
      scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
    });
  }, [selected, wedding.id]);
  useEffect(() => {
    const clear = () => {
      if (document.visibilityState === 'visible')
        setUnread((old) => ({ ...old, [current.current]: 0 }));
    };
    document.addEventListener('visibilitychange', clear);
    return () => document.removeEventListener('visibilitychange', clear);
  }, []);
  const older = useRef<() => void>(() => {});
  older.current = () => {
    if (!history.hasNextPage || history.isFetchingNextPage) return;
    const element = scroller.current,
      height = element?.scrollHeight ?? 0;
    void history.fetchNextPage().then(() =>
      requestAnimationFrame(() => {
        if (element) element.scrollTop += element.scrollHeight - height;
      }),
    );
  };
  useEffect(() => {
    const target = top.current,
      root = scroller.current;
    if (!target || !root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) older.current();
      },
      { root, rootMargin: '60px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [selected, history.hasNextPage, history.isPending]);
  useEffect(() => {
    if (history.data?.pages.length === 1)
      requestAnimationFrame(() => {
        scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
      });
  }, [selected, history.data?.pages.length]);
  const messages = mergeMessages(
    ...(history.data?.pages.map((page) => page.items) ?? []),
    live[selected] ?? [],
  );
  const send = async () => {
    const client = socket.current;
    if (!client?.connected || !joined.current.has(selected)) {
      setError('Wait for the event connection before sending.');
      return;
    }
    const parsed = chatBodySchema.safeParse(draft);
    if (!parsed.success) {
      setError('Write a message of 1 to 4,000 characters.');
      return;
    }
    const attempt =
      retry?.body === parsed.data ? retry : { id: crypto.randomUUID(), body: parsed.data };
    setSending(true);
    setError('');
    setRetry(attempt);
    try {
      const message = await emit<ChatMessage>(client, 'chat:message', {
        weddingId: wedding.id,
        eventId: selected,
        clientMessageId: attempt.id,
        body: attempt.body,
      });
      setLive((old) => ({
        ...old,
        [selected]: mergeMessages(old[selected] ?? [], [message]).slice(-1000),
      }));
      setDraft('');
      setRetry(null);
      setNewCount(0);
      setNearBottom(true);
      requestAnimationFrame(() => {
        scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Message could not be sent.');
    } finally {
      setSending(false);
    }
  };
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">A LITTLE LESS BACK & FORTH</p>
          <h1>Conversations, together.</h1>
          <p className="muted">Keep each celebration’s details in its own conversation.</p>
        </div>
        <span className="status-pill" role="status">
          {connection}
        </span>
      </div>
      {events.isPending ? (
        <Spinner label="Loading event conversations…" />
      ) : events.isError ? (
        <ErrorPanel message="Events could not be loaded." retry={() => void events.refetch()} />
      ) : !events.data.length ? (
        <section className="surface empty-state">Add an event to start a conversation.</section>
      ) : (
        <div className="chat-layout surface">
          <aside className="chat-rooms" aria-label="Event conversations">
            {events.data.map((event) => (
              <button
                type="button"
                key={event.id}
                className={selected === event.id ? 'active' : ''}
                aria-current={selected === event.id ? 'true' : undefined}
                disabled={sending}
                onClick={() => setSelected(event.id)}
              >
                <Icon name="chat" size={18} />
                <span>{event.name}</span>
                {!!unread[event.id] && (
                  <span className="unread-badge" aria-label={unread[event.id] + ' unread messages'}>
                    {unread[event.id]}
                  </span>
                )}
              </button>
            ))}
            <p className="field-hint">
              Unread counts cover messages received while this page is connected. Up to 20
              conversations stay live at a time.
            </p>
          </aside>
          <section className="chat-panel" aria-label="Selected conversation">
            <div className="chat-title">
              <h2>{events.data.find((event) => event.id === selected)?.name}</h2>
              <small>{messages.length} loaded messages</small>
            </div>
            <div
              className="chat-messages"
              ref={scroller}
              onScroll={(event) => {
                const element = event.currentTarget,
                  bottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
                setNearBottom(bottom);
                if (bottom) setNewCount(0);
              }}
              tabIndex={0}
              aria-label="Message history"
            >
              <div ref={top} />
              {history.hasNextPage && (
                <Button
                  variant="ghost"
                  disabled={history.isFetchingNextPage}
                  onClick={() => older.current()}
                >
                  {history.isFetchingNextPage ? 'Loading…' : 'Load older messages'}
                </Button>
              )}
              {history.isPending ? (
                <Spinner label="Loading messages…" />
              ) : history.isError ? (
                <ErrorPanel
                  message="Message history could not be loaded."
                  retry={() => void history.refetch()}
                />
              ) : !messages.length ? (
                <p className="empty-state">The conversation starts here.</p>
              ) : (
                messages.map((message) => (
                  <article
                    key={message.id}
                    className={'chat-message ' + (message.senderId === user?.id ? 'own' : '')}
                  >
                    <div>
                      <strong>{message.senderName}</strong>
                      <time dateTime={message.createdAt}>
                        {eventTime(message.createdAt, wedding.timezone)}
                      </time>
                    </div>
                    <p dir="auto">{message.body}</p>
                  </article>
                ))
              )}
            </div>
            {newCount > 0 && (
              <Button
                variant="secondary"
                onClick={() => {
                  scroller.current?.scrollTo({
                    top: scroller.current.scrollHeight,
                    behavior: 'auto',
                  });
                  setNewCount(0);
                  setNearBottom(true);
                }}
              >
                {newCount} new messages · jump to latest
              </Button>
            )}
            <div className="typing-status" role="status">
              {Object.keys(typing).length ? 'Someone is typing…' : ''}
            </div>
            {wedding.role === 'viewer' ? (
              <p className="field-hint">
                Viewers can read this conversation. An editor or owner can send messages.
              </p>
            ) : (
              <form
                className="chat-composer"
                onSubmit={(event) => {
                  event.preventDefault();
                  void send();
                }}
              >
                <label className="sr-only" htmlFor="chat-message">
                  Message
                </label>
                <textarea
                  id="chat-message"
                  maxLength={4000}
                  value={draft}
                  disabled={sending}
                  placeholder="Share a detail, ask a question…"
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setRetry(null);
                    if (
                      Date.now() - lastTyped.current > 1500 &&
                      socket.current?.connected &&
                      joined.current.has(selected)
                    ) {
                      lastTyped.current = Date.now();
                      void emit(socket.current, 'chat:typing', {
                        weddingId: wedding.id,
                        eventId: selected,
                        typing: !!event.target.value.trim(),
                      }).catch(() => {});
                    }
                  }}
                  onKeyDown={(event) => {
                    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                      event.preventDefault();
                      void send();
                    }
                  }}
                />
                <Button disabled={sending || connection !== 'Connected' || !draft.trim()}>
                  {sending ? 'Sending…' : retry ? 'Retry message' : 'Send'}
                </Button>
                <small>Ctrl/⌘ + Enter to send · {draft.length}/4000</small>
                {error && (
                  <p role="alert" className="field-error">
                    {error}
                  </p>
                )}
              </form>
            )}
          </section>
        </div>
      )}
    </>
  );
}
