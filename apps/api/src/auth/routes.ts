import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { badRequest, HttpError, unauthorized } from '../lib/errors.js';
import { clientIp, companyUser, guard, parse, SESSION_COOKIE } from '../lib/http.js';
import { sha256 } from '../lib/ids.js';
import {
  AuthError,
  authenticate,
  changePassword,
  createSession,
  destroySession,
  linkAccounts,
  listLinked,
  loadSwitchTarget,
  unlinkAccount,
} from './service.js';
import type { AuthUser } from '../context.js';

const loginBody = z.object({
  company: z.string().max(100).optional(),
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(200),
});

const publicUser = (u: AuthUser) => ({
  id: u.id,
  username: u.username,
  displayName: u.displayName,
  role: u.role,
  companyId: u.companyId,
  companySlug: u.companySlug,
  companyName: u.companyName,
  mustChangePassword: u.mustChangePassword,
});

export function authRoutes(app: FastifyInstance): void {
  const { ctx } = app;
  const cookieOptions = {
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: ctx.config.COOKIE_SECURE,
    path: '/',
    maxAge: 7 * 24 * 3600,
  };
  const loginLimit = {
    config: {
      rateLimit: { max: ctx.config.NODE_ENV === 'test' ? 1000 : 10, timeWindow: '1 minute' },
    },
  };

  app.post('/api/auth/login', loginLimit, async (request, reply) => {
    const body = parse(loginBody, request.body);
    try {
      const user = await authenticate(
        ctx,
        body.company?.trim() ? body.company : null,
        body.username,
        body.password,
      );
      const token = await createSession(
        ctx,
        user.id,
        clientIp(request),
        request.headers['user-agent'],
      );
      await audit(ctx.db, { companyId: user.companyId, user, action: 'auth.login' });
      void reply.setCookie(SESSION_COOKIE, token, cookieOptions);
      return { user: publicUser(user) };
    } catch (error) {
      if (error instanceof AuthError) {
        await audit(ctx.db, {
          companyId: null,
          action: 'auth.login_failed',
          details: {
            username: body.username,
            company: body.company ?? null,
            ip: clientIp(request),
          },
        });
        throw error.kind === 'locked'
          ? new HttpError(423, 'locked', error.message)
          : unauthorized(error.message);
      }
      throw error;
    }
  });

  app.post('/api/auth/logout', async (request, reply) => {
    if (request.sessionToken) await destroySession(ctx, request.sessionToken);
    void reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get(
    '/api/auth/me',
    { preHandler: guard(undefined, { allowPasswordChange: true }) },
    async (request) => ({
      user: publicUser(request.auth as AuthUser),
    }),
  );

  const changeBody = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(1).max(200),
  });
  app.post(
    '/api/auth/change-password',
    { preHandler: guard(undefined, { allowPasswordChange: true }) },
    async (request) => {
      const body = parse(changeBody, request.body);
      const user = request.auth as AuthUser;
      if (body.currentPassword === body.newPassword)
        throw badRequest('New password must be different');
      await changePassword(ctx, user.id, body.currentPassword, body.newPassword, {
        keepSessionId: request.sessionToken ? sha256(request.sessionToken) : '',
      });
      return { ok: true };
    },
  );

  app.get('/api/auth/linked', { preHandler: guard() }, async (request) => ({
    accounts: await listLinked(ctx, request.auth as AuthUser),
  }));

  const switchBody = z.object({ userId: z.string().min(1) });
  app.post('/api/auth/switch', { preHandler: guard() }, async (request, reply) => {
    const body = parse(switchBody, request.body);
    const target = await loadSwitchTarget(ctx, request.auth as AuthUser, body.userId);
    const token = await createSession(
      ctx,
      target.id,
      clientIp(request),
      request.headers['user-agent'],
    );
    if (request.sessionToken) await destroySession(ctx, request.sessionToken);
    await audit(ctx.db, {
      companyId: target.companyId,
      user: target,
      action: 'auth.switch_company',
    });
    void reply.setCookie(SESSION_COOKIE, token, cookieOptions);
    return { user: publicUser(target) };
  });

  const linkBody = z.object({
    company: z.string().min(1),
    username: z.string().min(1),
    password: z.string().min(1),
  });
  app.post('/api/auth/link', { ...loginLimit, preHandler: guard() }, async (request) => {
    const me = companyUser(request);
    const body = parse(linkBody, request.body);
    let other: AuthUser;
    try {
      other = await authenticate(ctx, body.company, body.username, body.password);
    } catch (error) {
      if (error instanceof AuthError) throw badRequest(error.message);
      throw error;
    }
    await linkAccounts(ctx, me.id, other.id, me);
    return { accounts: await listLinked(ctx, me) };
  });

  app.delete('/api/auth/link', { preHandler: guard() }, async (request) => {
    const me = companyUser(request);
    await unlinkAccount(ctx.db, me.id);
    await audit(ctx.db, {
      companyId: me.companyId,
      user: me,
      action: 'user.unlink',
      targetType: 'user',
      targetId: me.id,
    });
    return { ok: true };
  });
}
