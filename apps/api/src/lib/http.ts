import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { ZodType } from 'zod';
import type { AppContext, AuthUser } from '../context.js';
import { badRequest, forbidden, unauthorized } from './errors.js';
import { can, type Permission } from '../auth/permissions.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthUser | null;
    sessionToken: string | null;
  }
  interface FastifyInstance {
    ctx: AppContext;
  }
}

export const SESSION_COOKIE = 'bp_session';
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_VALUE = 'bigpicture';

export function parse<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw badRequest(
      issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join('; '),
      issues,
    );
  }
  return result.data;
}

/** Requires an authenticated caller (and optionally a permission). */
export function guard(
  permission?: Permission,
  opts: { allowPasswordChange?: boolean } = {},
): preHandlerHookHandler {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    const auth = request.auth;
    if (!auth) throw unauthorized();
    if (auth.mustChangePassword && !opts.allowPasswordChange) {
      throw forbidden('You must change your password first');
    }
    if (permission && !can(auth.role, permission)) throw forbidden();
    if (auth.via === 'token' && permission && !auth.scopes?.includes(permission))
      throw forbidden('Token lacks the required scope');
  };
}

/** Returns the authenticated user bound to a company (never superadmin). */
export function companyUser(request: FastifyRequest): AuthUser & { companyId: string } {
  const auth = request.auth;
  if (!auth) throw unauthorized();
  if (!auth.companyId) throw forbidden('This action needs a company account');
  return auth as AuthUser & { companyId: string };
}

export function clientIp(request: FastifyRequest): string {
  return request.ip;
}
