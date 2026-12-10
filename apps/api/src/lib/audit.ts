import type { Queryable } from '../db/types.js';
import type { AuthUser } from '../context.js';

export interface AuditEntry {
  companyId: string | null;
  user?: Pick<AuthUser, 'id' | 'displayName'> | null;
  action: string;
  targetType?: string;
  targetId?: string;
  details?: Record<string, unknown>;
}

export async function audit(q: Queryable, e: AuditEntry): Promise<void> {
  await q.query(
    `INSERT INTO audit_log (company_id, user_id, user_name, action, target_type, target_id, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      e.companyId,
      e.user?.id ?? null,
      e.user?.displayName ?? null,
      e.action,
      e.targetType ?? null,
      e.targetId ?? null,
      e.details ? JSON.stringify(e.details) : null,
    ],
  );
}
