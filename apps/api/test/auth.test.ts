import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addUser,
  Client,
  createCompanyWithAdmin,
  makeApp,
  PASS,
  PLATFORM,
  platformClient,
  type TestApp,
} from './helpers.js';

let t: TestApp;
let platform: Client;

beforeAll(async () => {
  t = await makeApp();
  platform = await platformClient(t);
});
afterAll(() => t.close());

describe('authentication', () => {
  it('rejects requests without the CSRF header', async () => {
    const c = new Client(t.app, false);
    const res = await c.post('/api/auth/login', {
      username: PLATFORM.username,
      password: PLATFORM.password,
    });
    expect(res.status).toBe(403);
  });

  it('forces the platform admin to change the bootstrap password', async () => {
    const t2 = await makeApp();
    const c = new Client(t2.app);
    const login = await c.login(null, PLATFORM.username, PLATFORM.password);
    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(true);
    expect((await c.get('/api/platform/companies')).status).toBe(403);
    expect((await c.get('/api/auth/me')).status).toBe(200);
    const change = await c.post('/api/auth/change-password', {
      currentPassword: PLATFORM.password,
      newPassword: 'Another-Secret-99',
    });
    expect(change.status).toBe(200);
    expect((await c.get('/api/platform/companies')).status).toBe(200);
    await t2.close();
  });

  it('sets an HttpOnly strict cookie and never returns hashes', async () => {
    const { admin } = await createCompanyWithAdmin(t, platform, 'cookieco');
    const res = await new Client(t.app).request('POST', '/api/auth/login', {
      company: 'cookieco',
      username: 'cookieco-owner',
      password: `${PASS}-x`,
    });
    expect(res.status).toBe(200);
    const raw = String(([] as unknown[]).concat(res.headers['set-cookie'])[0]);
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Strict/i);
    expect(JSON.stringify(res.body)).not.toMatch(/hash|scrypt/i);
    expect((await admin.get('/api/auth/me')).body.user.companySlug).toBe('cookieco');
  });

  it('gives the same error for unknown users and wrong passwords', async () => {
    await createCompanyWithAdmin(t, platform, 'sameerr');
    const c = new Client(t.app);
    const a = await c.login('sameerr', 'nobody', 'whatever-123');
    const b = await c.login('sameerr', 'sameerr-owner', 'wrong-password-1');
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('locks the account after repeated failures', async () => {
    await createCompanyWithAdmin(t, platform, 'lockco');
    const c = new Client(t.app);
    for (let i = 0; i < 5; i++) await c.login('lockco', 'lockco-owner', 'wrong-password-1');
    const locked = await c.login('lockco', 'lockco-owner', `${PASS}-x`);
    expect(locked.status).toBe(423);
  });

  it('logs out and invalidates the session', async () => {
    const { admin } = await createCompanyWithAdmin(t, platform, 'outco');
    const saved = admin.cookie;
    expect((await admin.post('/api/auth/logout')).status).toBe(200);
    const stale = new Client(t.app);
    stale.cookie = saved;
    expect((await stale.get('/api/auth/me')).status).toBe(401);
  });

  it('enforces password strength', async () => {
    const { admin } = await createCompanyWithAdmin(t, platform, 'weakco');
    const res = await admin.post('/api/auth/change-password', {
      currentPassword: `${PASS}-x`,
      newPassword: 'short',
    });
    expect(res.status).toBe(400);
  });

  it('requires a session for protected routes', async () => {
    const c = new Client(t.app);
    expect((await c.get('/api/diagrams')).status).toBe(401);
  });
});

describe('linked accounts', () => {
  it('links accounts across companies and switches between them', async () => {
    const a = await createCompanyWithAdmin(t, platform, 'linka');
    const b = await createCompanyWithAdmin(t, platform, 'linkb');
    const link = await a.admin.post('/api/auth/link', {
      company: 'linkb',
      username: 'linkb-owner',
      password: `${PASS}-x`,
    });
    expect(link.status).toBe(200);
    const linked = await a.admin.get('/api/auth/linked');
    expect(linked.body.accounts).toHaveLength(2);
    const target = linked.body.accounts.find((x: { current: boolean }) => !x.current);
    expect(target.companySlug).toBe('linkb');
    const targetId = target.userId as string;

    const sw = await a.admin.post('/api/auth/switch', { userId: targetId });
    expect(sw.status).toBe(200);
    expect(sw.body.user.companySlug).toBe('linkb');
    expect((await a.admin.get('/api/auth/me')).body.user.companySlug).toBe('linkb');
    void b;
  });

  it('refuses to switch to an unlinked account', async () => {
    const a = await createCompanyWithAdmin(t, platform, 'nolinka');
    const b = await createCompanyWithAdmin(t, platform, 'nolinkb');
    const me = await b.admin.get('/api/auth/me');
    const res = await a.admin.post('/api/auth/switch', { userId: me.body.user.id });
    expect([403, 404]).toContain(res.status);
  });

  it('refuses to link with wrong credentials', async () => {
    const a = await createCompanyWithAdmin(t, platform, 'badlinka');
    await createCompanyWithAdmin(t, platform, 'badlinkb');
    const res = await a.admin.post('/api/auth/link', {
      company: 'badlinkb',
      username: 'badlinkb-owner',
      password: 'not-the-password-1',
    });
    expect(res.status).toBe(400);
  });

  it('unlinks both sides', async () => {
    const a = await createCompanyWithAdmin(t, platform, 'unla');
    await createCompanyWithAdmin(t, platform, 'unlb');
    await a.admin.post('/api/auth/link', {
      company: 'unlb',
      username: 'unlb-owner',
      password: `${PASS}-x`,
    });
    expect((await a.admin.delete('/api/auth/link')).status).toBe(200);
    expect((await a.admin.get('/api/auth/linked')).body.accounts).toHaveLength(0);
  });
});

describe('user management', () => {
  it('lets an admin manage users but not editors or viewers', async () => {
    const { admin } = await createCompanyWithAdmin(t, platform, 'usersco');
    const editor = await addUser(admin, 'usersco', 'eddie', 'editor');
    const viewer = await addUser(admin, 'usersco', 'vivian', 'viewer');
    expect((await admin.get('/api/users')).body.users.length).toBe(3);
    expect((await editor.client.get('/api/users')).status).toBe(403);
    expect(
      (await viewer.client.post('/api/users', { username: 'x', role: 'viewer', password: PASS }))
        .status,
    ).toBe(403);
  });

  it('keeps at least one admin', async () => {
    const { admin } = await createCompanyWithAdmin(t, platform, 'lastadm');
    const me = (await admin.get('/api/auth/me')).body.user.id as string;
    expect((await admin.patch(`/api/users/${me}`, { role: 'editor' })).status).toBe(400);
    expect((await admin.delete(`/api/users/${me}`)).status).toBeGreaterThanOrEqual(400);
  });

  it('disables a user and ends their sessions', async () => {
    const { admin } = await createCompanyWithAdmin(t, platform, 'disco');
    const u = await addUser(admin, 'disco', 'temp', 'editor');
    expect((await u.client.get('/api/diagrams')).status).toBe(200);
    expect((await admin.patch(`/api/users/${u.id}`, { disabled: true })).status).toBe(200);
    expect((await u.client.get('/api/diagrams')).status).toBe(401);
    expect((await new Client(t.app).login('disco', 'temp', PASS)).status).toBe(401);
  });

  it('prevents duplicate usernames within a company only', async () => {
    const a = await createCompanyWithAdmin(t, platform, 'dupa');
    const b = await createCompanyWithAdmin(t, platform, 'dupb');
    await addUser(a.admin, 'dupa', 'sam', 'editor');
    expect(
      (await a.admin.post('/api/users', { username: 'sam', role: 'editor', password: PASS }))
        .status,
    ).toBe(409);
    expect(
      (await b.admin.post('/api/users', { username: 'sam', role: 'editor', password: PASS }))
        .status,
    ).toBe(201);
  });

  it('accepts an email address as a username and signs in with it, ignoring case', async () => {
    const a = await createCompanyWithAdmin(t, platform, 'maila');
    const email = 'Dawood.Ali@myob.com';
    const created = await a.admin.post('/api/users', {
      username: email,
      role: 'editor',
      password: PASS,
    });
    expect(created.status).toBe(201);
    expect(created.body.id).toBeTruthy();
    const listed = await a.admin.get('/api/users');
    expect(listed.body.users.map((u: { username: string }) => u.username)).toContain(email);
    const login = await new Client(t.app).login('maila', 'dawood.ali@MYOB.com', PASS);
    expect(login.status).toBe(200);
    expect(
      (
        await a.admin.post('/api/users', {
          username: 'dawood.ali@myob.com',
          role: 'viewer',
          password: PASS,
        })
      ).status,
    ).toBe(409);
    for (const bad of ['a b@x.com', 'x<y>@x.com', '@bad.com', 'a'.repeat(101)]) {
      expect(
        (await a.admin.post('/api/users', { username: bad, role: 'viewer', password: PASS }))
          .status,
      ).toBe(400);
    }
  });

  it('does not let a company admin touch another company', async () => {
    const a = await createCompanyWithAdmin(t, platform, 'isoa');
    const b = await createCompanyWithAdmin(t, platform, 'isob');
    const other = (await b.admin.get('/api/auth/me')).body.user.id as string;
    expect((await a.admin.patch(`/api/users/${other}`, { disabled: true })).status).toBe(404);
    expect((await a.admin.get('/api/platform/companies')).status).toBe(403);
  });
});
