import { featureFlagNameSchema, featureFlagSchema } from '@wedding-planner/shared';
import type { AuthorizationService } from './authorization.js';
export class FeatureFlagService {
  constructor(private readonly access: AuthorizationService) {}
  get(weddingId: string, actorId: string) {
    return this.access.withRole(weddingId, actorId, 'viewer', async (c) => {
      const result = await c.query<{ value: unknown }>(
        "SELECT value FROM feature_flags WHERE wedding_id=$1 AND name='expense_charts'",
        [weddingId],
      );
      const flag = featureFlagSchema.safeParse(result.rows[0]?.value);
      return { expenseCharts: flag.success ? flag.data.enabled : true };
    });
  }
  set(
    weddingId: string,
    actorId: string,
    name: unknown,
    input: unknown,
    requestId: string | null = null,
  ) {
    const key = featureFlagNameSchema.parse(name),
      value = featureFlagSchema.parse(input);
    return this.access.withRole(weddingId, actorId, 'owner', async (c) => {
      const row = (
        await c.query<{ id: string }>(
          'INSERT INTO feature_flags(wedding_id,updated_by,name,value) VALUES($1,$2,$3,$4) ON CONFLICT(wedding_id,name) DO UPDATE SET updated_by=$2,value=$4 RETURNING id',
          [weddingId, actorId, key, JSON.stringify(value)],
        )
      ).rows[0]!;
      await c.query(
        "INSERT INTO audit_logs(wedding_id,actor_id,action,entity_type,entity_id,request_id,metadata) VALUES($1,$2,'feature_flag.changed','feature_flag',$3,$4,$5)",
        [
          weddingId,
          actorId,
          row.id,
          requestId,
          JSON.stringify({ name: key, enabled: value.enabled }),
        ],
      );
      return { expenseCharts: value.enabled };
    });
  }
}
