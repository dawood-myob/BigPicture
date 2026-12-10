import {
  createUser,
  destroyUserSessions,
  changePassword,
  unlinkAccount,
} from '../../auth/service.js';
import type { Role } from '../../auth/permissions.js';
import type { AppContext, AuthUser } from '../../context.js';
import { audit } from '../../lib/audit.js';
import { badRequest, notFound } from '../../lib/errors.js';

export interface UserSummary {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  disabled: boolean;
  mustChangePassword: boolean;
  linked: boolean;
  createdAt: Date;
}

export async function listUsers(ctx: AppContext, companyId: string): Promise<UserSummary[]> {
  const rows = await ctx.db.query<{
    id: string;
    username: string;
    display_name: string;
    role: Role;
    disabled: boolean;
    must_change_password: boolean;
    link_group: string | null;
    created_at: Date;
  }>(
    'SELECT id, username, display_name, role, disabled, must_change_password, link_group, created_at FROM users WHERE company_id = $1 ORDER BY username_key',
    [companyId],
  );
  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    role: r.role,
    disabled: r.disabled,
    mustChangePassword: r.must_change_password,
    linked: r.link_group !== null,
    createdAt: r.created_at,
  }));
}

async function loadTarget(ctx: AppContext, companyId: string, userId: string) {
  const row = await ctx.db.one<{ id: string; username: string; role: Role; disabled: boolean }>(
    'SELECT id, username, role, disabled FROM users WHERE id = $1 AND company_id = $2',
    [userId, companyId],
  );
  if (!row) throw notFound('User');
  return row;
}

/** A company must always keep at least one active admin. */
async function assertAdminRemains(
  ctx: AppContext,
  companyId: string,
  excludingUserId: string,
): Promise<void> {
  const other = await ctx.db.one(
    "SELECT 1 AS x FROM users WHERE company_id = $1 AND role = 'admin' AND disabled = FALSE AND id <> $2",
    [companyId, excludingUserId],
  );
  if (!other) throw badRequest('A company must keep at least one active admin');
}

export async function createCompanyUser(
  ctx: AppContext,
  actor: AuthUser,
  companyId: string,
  input: {
    username: string;
    displayName?: string | undefined;
    role: Role;
    password: string;
    mustChangePassword?: boolean | undefined;
  },
): Promise<string> {
  if (input.role === 'superadmin') throw badRequest('Invalid role');
  return createUser(
    ctx,
    { companyId, ...input, mustChangePassword: input.mustChangePassword ?? true },
    actor,
  );
}

export async function updateCompanyUser(
  ctx: AppContext,
  actor: AuthUser,
  companyId: string,
  userId: string,
  patch: {
    displayName?: string | undefined;
    role?: Role | undefined;
    disabled?: boolean | undefined;
  },
): Promise<void> {
  const target = await loadTarget(ctx, companyId, userId);
  if (patch.role === 'superadmin') throw badRequest('Invalid role');
  const losesAdmin =
    target.role === 'admin' && ((patch.role && patch.role !== 'admin') || patch.disabled === true);
  if (losesAdmin) await assertAdminRemains(ctx, companyId, userId);
  if (actor.id === userId && patch.disabled)
    throw badRequest('You cannot disable your own account');
  await ctx.db.tx(async (q) => {
    if (patch.displayName !== undefined)
      await q.query('UPDATE users SET display_name = $2 WHERE id = $1', [
        userId,
        patch.displayName.trim() || target.username,
      ]);
    if (patch.role !== undefined)
      await q.query('UPDATE users SET role = $2 WHERE id = $1', [userId, patch.role]);
    if (patch.disabled !== undefined) {
      await q.query('UPDATE users SET disabled = $2 WHERE id = $1', [userId, patch.disabled]);
      if (patch.disabled) {
        await destroyUserSessions(q, userId);
        await unlinkAccount(q, userId); // disabling an account breaks its links
      }
    }
    if (patch.role !== undefined) await destroyUserSessions(q, userId);
    await audit(q, {
      companyId,
      user: actor,
      action: 'user.update',
      targetType: 'user',
      targetId: userId,
      details: { ...patch },
    });
  });
}

export async function resetCompanyUserPassword(
  ctx: AppContext,
  actor: AuthUser,
  companyId: string,
  userId: string,
  password: string,
): Promise<void> {
  await loadTarget(ctx, companyId, userId);
  await changePassword(ctx, userId, null, password, { mustChange: true, actor });
}

export async function deleteCompanyUser(
  ctx: AppContext,
  actor: AuthUser,
  companyId: string,
  userId: string,
): Promise<void> {
  const target = await loadTarget(ctx, companyId, userId);
  if (actor.id === userId) throw badRequest('You cannot delete your own account');
  if (target.role === 'admin') await assertAdminRemains(ctx, companyId, userId);
  await ctx.db.tx(async (q) => {
    await unlinkAccount(q, userId);
    await q.query('DELETE FROM users WHERE id = $1', [userId]);
    await audit(q, {
      companyId,
      user: actor,
      action: 'user.delete',
      targetType: 'user',
      targetId: userId,
      details: { username: target.username },
    });
  });
}
