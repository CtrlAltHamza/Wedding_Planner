import type { PoolClient } from 'pg';
import {
  chatRoomSchema,
  chatMessageSchema,
  chatHistorySchema,
  chatCursorSchema,
} from '@wedding-planner/shared';
import { ApiError } from '../errors.js';
import { AuthorizationService } from './authorization.js';

const missing = () => new ApiError(404, 'NOT_FOUND', 'The requested event was not found');
const projection =
  'm.id,m.event_id,m.wedding_id,m.sender_id,m.client_message_id,m.body,m.created_at,u.display_name AS sender_name,to_char(m.created_at AT TIME ZONE \'UTC\',\'YYYY-MM-DD"T"HH24:MI:SS.US"Z"\') AS cursor_time';
type Row = {
  id: string;
  event_id: string;
  wedding_id: string;
  sender_id: string | null;
  client_message_id: string;
  body: string;
  created_at: Date;
  sender_name: string | null;
  cursor_time: string;
};
export class ChatService {
  constructor(private readonly access: AuthorizationService) {}
  private async event(c: PoolClient, weddingId: string, eventId: string) {
    if (
      !(await c.query('SELECT 1 FROM events WHERE wedding_id=$1 AND id=$2', [weddingId, eventId]))
        .rowCount
    )
      throw missing();
  }
  private dto(row: Row) {
    return {
      id: row.id,
      eventId: row.event_id,
      weddingId: row.wedding_id,
      senderId: row.sender_id,
      senderName: row.sender_name ?? 'Former member',
      clientMessageId: row.client_message_id,
      body: row.body,
      createdAt: row.created_at,
    };
  }
  async withRead<T>(actorId: string, input: unknown, work: () => T | Promise<T>) {
    const r = chatRoomSchema.parse(input);
    return this.access.withRole(r.weddingId, actorId, 'viewer', async (c) => {
      await this.event(c, r.weddingId, r.eventId);
      return work();
    });
  }
  async post(actorId: string, input: unknown) {
    const d = chatMessageSchema.parse(input);
    return this.access.withRole(d.weddingId, actorId, 'editor', async (c) => {
      await this.event(c, d.weddingId, d.eventId);
      const inserted = (
        await c.query<{ id: string }>(
          'INSERT INTO messages(wedding_id,event_id,sender_id,client_message_id,body) VALUES($1,$2,$3,$4,$5) ON CONFLICT(event_id,sender_id,client_message_id) DO NOTHING RETURNING id',
          [d.weddingId, d.eventId, actorId, d.clientMessageId, d.body],
        )
      ).rows[0];
      const row = (
        await c.query<Row>(
          'SELECT ' +
            projection +
            ' FROM messages m LEFT JOIN users u ON u.id=m.sender_id WHERE m.wedding_id=$1 AND m.event_id=$2 AND m.sender_id=$3 AND m.client_message_id=$4',
          [d.weddingId, d.eventId, actorId, d.clientMessageId],
        )
      ).rows[0]!;
      if (row.body !== d.body)
        throw new ApiError(409, 'MESSAGE_CONFLICT', 'Retry identifiers must keep the same message');
      if (inserted)
        await c.query(
          "INSERT INTO audit_logs(wedding_id,actor_id,action,entity_type,entity_id) VALUES($1,$2,'message.created','message',$3)",
          [d.weddingId, actorId, row.id],
        );
      return { message: this.dto(row), created: !!inserted };
    });
  }
  async history(actorId: string, room: unknown, input: unknown) {
    const r = chatRoomSchema.parse(room),
      p = chatHistorySchema.parse(input);
    let cursor: { id: string; createdAt: string } | undefined;
    if (p.cursor) {
      try {
        cursor = chatCursorSchema.parse(
          JSON.parse(Buffer.from(p.cursor, 'base64url').toString('utf8')),
        );
      } catch {
        throw new ApiError(400, 'INVALID_CURSOR', 'Use the cursor returned by message history');
      }
    }
    return this.access.withRole(r.weddingId, actorId, 'viewer', async (c) => {
      await this.event(c, r.weddingId, r.eventId);
      const rows = (
        await c.query<Row>(
          'SELECT ' +
            projection +
            ' FROM messages m LEFT JOIN users u ON u.id=m.sender_id WHERE m.wedding_id=$1 AND m.event_id=$2 AND ($3::timestamptz IS NULL OR (m.created_at,m.id)<($3::timestamptz,$4::uuid)) ORDER BY m.created_at DESC,m.id DESC LIMIT $5',
          [r.weddingId, r.eventId, cursor?.createdAt ?? null, cursor?.id ?? null, p.limit + 1],
        )
      ).rows;
      const page = rows.slice(0, p.limit),
        oldest = page.at(-1);
      return {
        items: page.map((row) => this.dto(row)).reverse(),
        nextCursor:
          rows.length > p.limit && oldest
            ? Buffer.from(
                JSON.stringify({ id: oldest.id, createdAt: oldest.cursor_time }),
              ).toString('base64url')
            : null,
      };
    });
  }
}
