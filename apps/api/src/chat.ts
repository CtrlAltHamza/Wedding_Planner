import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import type { Socket } from 'socket.io';
import { decodeJwt } from 'jose';
import { ZodError } from 'zod';
import { chatRoomSchema, chatMessageSchema, chatTypingSchema } from '@wedding-planner/shared';
import { ApiError, asyncHandler } from './errors.js';
import { Router } from 'express';
import { requireAuth } from './auth.js';
import { requireWeddingRole } from './authorization.js';
import type { AppConfig } from './config.js';
import type { AuthService } from './services/auth.js';
import type { AuthorizationService } from './services/authorization.js';
import type { ChatService } from './services/chat.js';

export class RateGate {
  private readonly slots = new Map<string, { until: number; count: number }>();
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now = Date.now,
  ) {}
  take(key: string) {
    const now = this.now();
    for (const [k, v] of this.slots) if (v.until <= now) this.slots.delete(k);
    let slot = this.slots.get(key);
    if (!slot) {
      if (this.slots.size >= 10000) throw new ApiError(429, 'RATE_LIMITED', 'Try again later');
      slot = { until: now + this.windowMs, count: 0 };
      this.slots.set(key, slot);
    }
    if (++slot.count > this.limit)
      throw new ApiError(429, 'RATE_LIMITED', 'Slow down and try again shortly');
  }
}
const roomName = (weddingId: string, eventId: string) => 'event:' + weddingId + ':' + eventId;
export class RealtimeChat {
  readonly io: Server;
  private readonly messages: RateGate;
  private readonly activity = new RateGate(100, 60000);
  private readonly typing = new RateGate(10, 10000);
  constructor(
    http: HttpServer,
    private readonly auth: AuthService,
    private readonly chat: ChatService,
    config: AppConfig,
  ) {
    this.messages = new RateGate(config.chatMessageRateMax, 60000);
    this.io = new Server(http, {
      serveClient: false,
      maxHttpBufferSize: 24576,
      perMessageDeflate: false,
      cors: { origin: config.webOrigins, credentials: false },
      allowRequest: (req, callback) =>
        callback(null, !req.headers.origin || config.webOrigins.includes(req.headers.origin)),
      connectionStateRecovery: undefined,
    });
    this.io.use((socket, next) => {
      const credentials: unknown = socket.handshake.auth;
      const token =
        credentials && typeof credentials === 'object' && 'token' in credentials
          ? credentials.token
          : undefined;
      if (typeof token !== 'string' || token.length > 4096) {
        next(new Error('UNAUTHENTICATED'));
        return;
      }
      void auth.authenticate(token).then(
        (actor) => {
          socket.data.token = token;
          socket.data.actor = actor;
          socket.data.rooms = new Set<string>();
          next();
        },
        () => next(new Error('UNAUTHENTICATED')),
      );
    });
    this.io.on('connection', (socket) => {
      const actor = socket.data.actor;
      void socket.join('session:' + actor.sessionId);
      void socket.join('user:' + actor.userId);
      const expires = Number(decodeJwt(socket.data.token).exp) * 1000;
      const timer = setTimeout(
        () => socket.disconnect(true),
        Math.max(1, expires - Date.now()),
      ).unref();
      socket.once('disconnect', () => clearTimeout(timer));
      const handler = (name: string, work: (input: unknown) => Promise<unknown>) => {
        socket.on(name, (input: unknown, ack: unknown) => {
          if (typeof ack !== 'function') return;
          void this.live(socket)
            .then(() => work(input))
            .then(
              (data) => ack({ ok: true, data }),
              (error) => {
                const code =
                  error instanceof ApiError
                    ? error.code
                    : error instanceof ZodError
                      ? 'VALIDATION_ERROR'
                      : 'INTERNAL_ERROR';
                ack({
                  ok: false,
                  error: {
                    code,
                    message:
                      code === 'INTERNAL_ERROR'
                        ? 'The operation could not be completed'
                        : 'Check your access and submitted values',
                  },
                });
                if (code === 'UNAUTHENTICATED') socket.disconnect(true);
              },
            );
        });
      };
      handler('chat:join', async (input) => {
        const r = chatRoomSchema.parse(input),
          room = roomName(r.weddingId, r.eventId);
        this.activity.take(actor.userId);
        if (!socket.data.rooms.has(room) && socket.data.rooms.size >= 20)
          throw new ApiError(429, 'ROOM_LIMIT', 'Leave an event before joining another');
        const alreadyJoined = socket.data.rooms.has(room);
        socket.data.rooms.add(room);
        try {
          await chat.withRead(actor.userId, r, async () => {
            await socket.join(room);
          });
        } catch (error) {
          if (!alreadyJoined) socket.data.rooms.delete(room);
          throw error;
        }
        return { eventId: r.eventId };
      });
      handler('chat:leave', async (input) => {
        const r = chatRoomSchema.parse(input),
          room = roomName(r.weddingId, r.eventId);
        await socket.leave(room);
        socket.data.rooms.delete(room);
        return { eventId: r.eventId };
      });
      handler('chat:message', async (input) => {
        const d = chatMessageSchema.parse(input);
        this.messages.take(actor.userId);
        if (!socket.data.rooms.has(roomName(d.weddingId, d.eventId)))
          throw new ApiError(403, 'ROOM_REQUIRED', 'Join the event first');
        const result = await chat.post(actor.userId, d);
        if (result.created)
          await this.broadcast(d.weddingId, d.eventId, 'chat:message', result.message);
        return result.message;
      });
      handler('chat:typing', async (input) => {
        const d = chatTypingSchema.parse(input);
        this.typing.take(actor.userId);
        if (!socket.data.rooms.has(roomName(d.weddingId, d.eventId)))
          throw new ApiError(403, 'ROOM_REQUIRED', 'Join the event first');
        await chat.withRead(
          actor.userId,
          { weddingId: d.weddingId, eventId: d.eventId },
          () => undefined,
        );
        await this.broadcast(
          d.weddingId,
          d.eventId,
          'chat:typing',
          { eventId: d.eventId, userId: actor.userId, typing: d.typing },
          socket.id,
        );
        return { eventId: d.eventId };
      });
    });
  }
  private async live(socket: Socket) {
    const actor = await this.auth.authenticate(socket.data.token);
    socket.data.actor = actor;
    return actor;
  }
  private async broadcast(
    weddingId: string,
    eventId: string,
    event: string,
    payload: unknown,
    exclude?: string,
  ) {
    const room = roomName(weddingId, eventId),
      sockets = await this.io.in(room).fetchSockets();
    for (const candidate of sockets) {
      if (candidate.id === exclude) continue;
      const socket = this.io.sockets.sockets.get(candidate.id);
      if (!socket) continue;
      try {
        const actor = await this.live(socket);
        await this.chat.withRead(actor.userId, { weddingId, eventId }, () => {
          socket.emit(event, payload);
        });
      } catch {
        await socket.leave(room);
        socket.data.rooms.delete(room);
      }
    }
  }
  revokeSession(sessionId: string) {
    this.io.in('session:' + sessionId).disconnectSockets(true);
  }
  revokeMembership(weddingId: string, userId: string) {
    // Disconnect all tabs for that user; reconnect must recheck each room.
    void weddingId;
    this.io.in('user:' + userId).disconnectSockets(true);
  }
  disconnectAll() {
    this.io.disconnectSockets(true);
  }
  close() {
    return new Promise<void>((resolve) => this.io.close(() => resolve()));
  }
}
export function chatRouter(auth: AuthService, access: AuthorizationService, chat: ChatService) {
  const router = Router();
  router.get(
    '/:weddingId/events/:eventId/messages',
    requireAuth(auth),
    requireWeddingRole(access),
    asyncHandler(async (req, res) => {
      res.json(
        await chat.history(
          res.locals.actor.userId,
          { weddingId: req.params.weddingId, eventId: req.params.eventId },
          req.query,
        ),
      );
    }),
  );
  return router;
}
