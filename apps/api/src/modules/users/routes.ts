import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { linkAccounts, createCompany } from '../../auth/service.js';
import type { AuthUser } from '../../context.js';
import { audit } from '../../lib/audit.js';
import { notFound } from '../../lib/errors.js';
import { companyUser, guard, parse } from '../../lib/http.js';
import {
  createCompanyUser,
  deleteCompanyUser,
  listUsers,
  resetCompanyUserPassword,
  updateCompanyUser,
} from './service.js';

const role = z.enum(['admin', 'editor', 'viewer']);

const newUser = z.object({
  username: z.string().min(3).max(100),
  displayName: z.string().max(100).optional(),
  role,
  password: z.string().min(1).max(200),
  mustChangePassword: z.boolean().optional(),
});
const patchUser = z.object({
  displayName: z.string().max(100).optional(),
  role: role.optional(),
  disabled: z.boolean().optional(),
});
const resetBody = z.object({ password: z.string().min(1).max(200) });

export function userRoutes(app: FastifyInstance): void {
  const { ctx } = app;

  // ---- company admin: own company
  app.get('/api/users', { preHandler: guard('users.manage') }, async (request) => ({
    users: await listUsers(ctx, companyUser(request).companyId),
  }));
  app.post('/api/users', { preHandler: guard('users.manage') }, async (request, reply) => {
    const me = companyUser(request);
    const id = await createCompanyUser(ctx, me, me.companyId, parse(newUser, request.body));
    void reply.code(201);
    return { id };
  });
  app.patch('/api/users/:id', { preHandler: guard('users.manage') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    await updateCompanyUser(ctx, me, me.companyId, id, parse(patchUser, request.body));
    return { ok: true };
  });
  app.post(
    '/api/users/:id/reset-password',
    { preHandler: guard('users.manage') },
    async (request) => {
      const me = companyUser(request);
      const { id } = request.params as { id: string };
      await resetCompanyUserPassword(
        ctx,
        me,
        me.companyId,
        id,
        parse(resetBody, request.body).password,
      );
      return { ok: true };
    },
  );
  app.delete('/api/users/:id', { preHandler: guard('users.manage') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    await deleteCompanyUser(ctx, me, me.companyId, id);
    return { ok: true };
  });

  // ---- platform administrator
  const newCompany = z.object({
    name: z.string().min(1).max(100),
    slug: z.string().max(40).optional(),
    adminUsername: z.string().min(3).max(50),
    adminDisplayName: z.string().max(100).optional(),
    adminPassword: z.string().min(1).max(200),
  });

  app.get('/api/platform/companies', { preHandler: guard('platform.manage') }, async () => ({
    companies: await ctx.db.query(
      `SELECT c.id, c.name, c.slug, c.disabled, c.created_at AS "createdAt",
              (SELECT count(*)::int FROM users u WHERE u.company_id = c.id) AS "userCount",
              (SELECT count(*)::int FROM diagrams d WHERE d.company_id = c.id) AS "diagramCount"
       FROM companies c ORDER BY c.name`,
    ),
  }));

  app.post(
    '/api/platform/companies',
    { preHandler: guard('platform.manage') },
    async (request, reply) => {
      const body = parse(newCompany, request.body);
      const actor = request.auth as AuthUser;
      const company = await createCompany(
        ctx,
        { name: body.name, ...(body.slug ? { slug: body.slug } : {}) },
        actor,
      );
      try {
        await createCompanyUser(ctx, actor, company.id, {
          username: body.adminUsername,
          ...(body.adminDisplayName ? { displayName: body.adminDisplayName } : {}),
          role: 'admin',
          password: body.adminPassword,
          mustChangePassword: true,
        });
      } catch (error) {
        await ctx.db.query('DELETE FROM companies WHERE id = $1', [company.id]);
        throw error;
      }
      void reply.code(201);
      return { company };
    },
  );

  const patchCompany = z.object({
    name: z.string().min(1).max(100).optional(),
    disabled: z.boolean().optional(),
  });
  app.patch(
    '/api/platform/companies/:id',
    { preHandler: guard('platform.manage') },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = parse(patchCompany, request.body);
      const row = await ctx.db.one('SELECT 1 AS x FROM companies WHERE id = $1', [id]);
      if (!row) throw notFound('Company');
      await ctx.db.tx(async (q) => {
        if (body.name !== undefined)
          await q.query('UPDATE companies SET name = $2 WHERE id = $1', [id, body.name.trim()]);
        if (body.disabled !== undefined) {
          await q.query('UPDATE companies SET disabled = $2 WHERE id = $1', [id, body.disabled]);
          if (body.disabled)
            await q.query(
              'DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE company_id = $1)',
              [id],
            );
        }
        await audit(q, {
          companyId: id,
          user: request.auth,
          action: 'company.update',
          targetType: 'company',
          targetId: id,
          details: { ...body },
        });
      });
      return { ok: true };
    },
  );

  app.get(
    '/api/platform/companies/:id/users',
    { preHandler: guard('platform.manage') },
    async (request) => {
      const { id } = request.params as { id: string };
      return { users: await listUsers(ctx, id) };
    },
  );
  app.post(
    '/api/platform/companies/:id/users',
    { preHandler: guard('platform.manage') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const row = await ctx.db.one('SELECT 1 AS x FROM companies WHERE id = $1', [id]);
      if (!row) throw notFound('Company');
      const userId = await createCompanyUser(
        ctx,
        request.auth as AuthUser,
        id,
        parse(newUser, request.body),
      );
      void reply.code(201);
      return { id: userId };
    },
  );
  app.patch(
    '/api/platform/companies/:companyId/users/:id',
    { preHandler: guard('platform.manage') },
    async (request) => {
      const { companyId, id } = request.params as { companyId: string; id: string };
      await updateCompanyUser(
        ctx,
        request.auth as AuthUser,
        companyId,
        id,
        parse(patchUser, request.body),
      );
      return { ok: true };
    },
  );
  app.post(
    '/api/platform/companies/:companyId/users/:id/reset-password',
    { preHandler: guard('platform.manage') },
    async (request) => {
      const { companyId, id } = request.params as { companyId: string; id: string };
      await resetCompanyUserPassword(
        ctx,
        request.auth as AuthUser,
        companyId,
        id,
        parse(resetBody, request.body).password,
      );
      return { ok: true };
    },
  );

  const linkBody = z.object({ targetUserId: z.string().min(1) });
  app.post(
    '/api/platform/users/:id/link',
    { preHandler: guard('platform.manage') },
    async (request) => {
      const { id } = request.params as { id: string };
      await linkAccounts(
        ctx,
        id,
        parse(linkBody, request.body).targetUserId,
        request.auth as AuthUser,
      );
      return { ok: true };
    },
  );
}
