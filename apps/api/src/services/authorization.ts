import type { Pool, PoolClient } from 'pg';
import { uuidSchema, memberRoleSchema } from '@wedding-planner/shared';
import type { WeddingRole } from '@wedding-planner/shared';
import { withTransaction } from '../db.js';
import { ApiError } from '../errors.js';

const rank: Record<WeddingRole, number> = { viewer: 0, editor: 1, owner: 2 };
export class AuthorizationService {
  constructor(
    private readonly db: Pool,
    private readonly onMembershipChanged?: (weddingId: string, userId: string) => void,
  ) {}
  async requireRole(
    weddingId: string,
    userId: string,
    minimum: WeddingRole = 'viewer',
    client: Pool | PoolClient = this.db,
  ) {
    uuidSchema.parse(weddingId);
    uuidSchema.parse(userId);
    const row = (
      await client.query<{ role: WeddingRole }>(
        'SELECT role FROM wedding_members WHERE wedding_id=$1 AND user_id=$2',
        [weddingId, userId],
      )
    ).rows[0];
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'The requested wedding was not found');
    if (rank[row.role] < rank[minimum])
      throw new ApiError(403, 'FORBIDDEN', 'Your role cannot perform this action');
    return row.role;
  }
  async withRole<T>(
    weddingId: string,
    actorId: string,
    minimum: WeddingRole,
    work: (client: PoolClient, role: WeddingRole) => Promise<T>,
  ) {
    uuidSchema.parse(weddingId);
    uuidSchema.parse(actorId);
    return withTransaction(this.db, async (c) => {
      // All membership and domain mutations take this lock before checking current permissions.
      await c.query('SELECT id FROM weddings WHERE id=$1 FOR UPDATE', [weddingId]);
      const role = await this.requireRole(weddingId, actorId, minimum, c);
      return work(c, role);
    });
  }
  private async changeMember(
    weddingId: string,
    actorId: string,
    userId: string,
    role: WeddingRole | null,
    requestId: string | null,
  ) {
    uuidSchema.parse(userId);
    const result = await this.withRole(weddingId, actorId, 'owner', async (c) => {
      const target = (
        await c.query<{ role: WeddingRole }>(
          'SELECT role FROM wedding_members WHERE wedding_id=$1 AND user_id=$2',
          [weddingId, userId],
        )
      ).rows[0];
      if (!target) throw new ApiError(404, 'NOT_FOUND', 'The requested member was not found');
      if (target.role === 'owner' && role !== 'owner') {
        const owners = (
          await c.query<{ n: number }>(
            "SELECT count(*)::int AS n FROM wedding_members WHERE wedding_id=$1 AND role='owner'",
            [weddingId],
          )
        ).rows[0]!.n;
        if (owners <= 1)
          throw new ApiError(409, 'LAST_OWNER', 'Keep at least one owner in the wedding');
      }
      if (role)
        await c.query('UPDATE wedding_members SET role=$3 WHERE wedding_id=$1 AND user_id=$2', [
          weddingId,
          userId,
          role,
        ]);
      else
        await c.query('DELETE FROM wedding_members WHERE wedding_id=$1 AND user_id=$2', [
          weddingId,
          userId,
        ]);
      await c.query(
        'INSERT INTO audit_logs(wedding_id,actor_id,action,entity_type,entity_id,request_id,metadata) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [
          weddingId,
          actorId,
          role ? 'member.role_changed' : 'member.removed',
          'member',
          userId,
          requestId,
          JSON.stringify(role ? { role } : {}),
        ],
      );
      return { userId, role };
    });
    this.onMembershipChanged?.(weddingId, userId);
    return result;
  }
  setMemberRole(
    weddingId: string,
    actorId: string,
    userId: string,
    input: unknown,
    requestId: string | null = null,
  ) {
    const { role } = memberRoleSchema.parse(input);
    return this.changeMember(weddingId, actorId, userId, role, requestId);
  }
  removeMember(
    weddingId: string,
    actorId: string,
    userId: string,
    requestId: string | null = null,
  ) {
    return this.changeMember(weddingId, actorId, userId, null, requestId);
  }
}
