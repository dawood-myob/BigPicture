/* eslint-disable @typescript-eslint/no-explicit-any -- JSON response bodies in tests are intentionally loosely typed */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addUser,
  createCompanyWithAdmin,
  makeApp,
  platformClient,
  Client,
  type TestApp,
} from './helpers.js';
import { OPERATIONS, isDocumented } from '../src/modules/openapi/spec.js';

const model = (title: string) => ({
  kind: 'flowchart',
  title,
  nodes: [
    { id: 'n1', label: 'Start', type: 'process', position: { x: 0, y: 0 } },
    { id: 'n2', label: 'Finish', type: 'process', position: { x: 0, y: 100 } },
  ],
  edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
});

describe('publishing: API tokens, share links, OpenAPI', () => {
  let t: TestApp;
  let admin: Client;
  let editor: Client;
  let viewer: Client;
  let other: Client;
  let diagramId: string;
  const clock = Date.parse('2026-03-01T10:00:00Z');

  /** A caller that authenticates with a bearer token only (no cookie, no CSRF header). */
  const bearer = (secret: string) => {
    const c = new Client(t.app, false);
    const call = (method: string, url: string, body?: unknown) =>
      c.request(method, url, body, { authorization: `Bearer ${secret}` });
    return call;
  };
  const makeToken = async (
    c: Client,
    scopes: string[],
    extra: Record<string, unknown> = {},
  ): Promise<{ id: string; secret: string }> => {
    const res = await c.post('/api/tokens', { name: 'ci', scopes, ...extra });
    expect(res.status).toBe(201);
    return res.body.token;
  };

  beforeAll(async () => {
    t = await makeApp({ EMBED_ALLOWED_ORIGINS: 'https://wiki.example.com' });
    t.ctx.now = () => new Date(clock);
    const platform = await platformClient(t);
    admin = (await createCompanyWithAdmin(t, platform, 'pub')).admin;
    editor = (await addUser(admin, 'pub', 'pub-editor', 'editor')).client;
    viewer = (await addUser(admin, 'pub', 'pub-viewer', 'viewer')).client;
    other = (await createCompanyWithAdmin(t, platform, 'pub-other')).admin;
    const created = await editor.post('/api/diagrams', {
      title: 'Public flow',
      model: model('Public flow'),
    });
    diagramId = created.body.diagram.id;
  });
  afterAll(() => t.close());

  describe('API tokens', () => {
    it('returns the secret once and only stores a hash', async () => {
      const res = await editor.post('/api/tokens', { name: 'script', scopes: ['diagrams.read'] });
      expect(res.status).toBe(201);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.token.secret).toMatch(/^bpt_/);
      const list = await editor.get('/api/tokens');
      expect(JSON.stringify(list.body)).not.toContain(res.body.token.secret);
      const row = await t.ctx.db.one<{ token_hash: string }>(
        'SELECT token_hash FROM api_tokens WHERE id = $1',
        [res.body.token.id],
      );
      expect(row?.token_hash).not.toContain(res.body.token.secret);
    });

    it('authenticates on bearer without the CSRF header and enforces scopes', async () => {
      const { secret } = await makeToken(editor, ['diagrams.read']);
      const call = bearer(secret);
      expect((await call('GET', '/api/token-info')).status).toBe(200);
      const list = await call('GET', '/api/diagrams');
      expect(list.status).toBe(200);
      expect(list.body.diagrams.map((d: any) => d.id)).toContain(diagramId);
      // Read-only token cannot write.
      const write = await call('POST', '/api/diagrams', { title: 'nope' });
      expect(write.status).toBe(403);
    });

    it('lets a write token create and update diagrams', async () => {
      const { secret } = await makeToken(editor, ['diagrams.read', 'diagrams.write']);
      const call = bearer(secret);
      const created = await call('POST', '/api/diagrams', {
        title: 'From CI',
        model: model('From CI'),
      });
      expect(created.status).toBe(201);
      const saved = await call('PUT', `/api/diagrams/${created.body.diagram.id}`, {
        model: model('From CI v2'),
        baseVersion: 1,
      });
      expect(saved.status).toBe(200);
    });

    it('never lets a token manage tokens, users, settings or approvals', async () => {
      const { secret } = await makeToken(admin, [
        'diagrams.read',
        'diagrams.write',
        'comments.write',
      ]);
      const call = bearer(secret);
      for (const [method, url, body] of [
        ['GET', '/api/tokens'],
        ['POST', '/api/tokens', { name: 'x', scopes: ['diagrams.read'] }],
        ['GET', '/api/users'],
        ['GET', '/api/ai/providers'],
        ['GET', '/api/audit'],
        ['POST', `/api/diagrams/${diagramId}/shares`, { access: 'public' }],
        ['GET', '/api/auth/linked'],
      ] as const) {
        const res = await call(method, url, body);
        expect(res.status, `${method} ${url}`).toBe(403);
      }
      const approve = await call('POST', `/api/diagrams/${diagramId}/status`, {
        to: 'approved',
        version: 1,
      });
      expect(approve.status).toBe(403);
    });

    it('cannot grant scopes the creator role lacks', async () => {
      const res = await viewer.post('/api/tokens', { name: 'x', scopes: ['diagrams.write'] });
      expect(res.status).toBe(403);
      const ok = await viewer.post('/api/tokens', { name: 'x', scopes: ['diagrams.read'] });
      expect(ok.status).toBe(201);
    });

    it('rejects unknown, malformed and revoked tokens', async () => {
      expect((await bearer('bpt_nope')('GET', '/api/diagrams')).status).toBe(401);
      expect((await bearer('garbage')('GET', '/api/diagrams')).status).toBe(401);
      const tok = await makeToken(editor, ['diagrams.read']);
      expect((await bearer(tok.secret)('GET', '/api/diagrams')).status).toBe(200);
      expect((await editor.delete(`/api/tokens/${tok.id}`)).status).toBe(200);
      expect((await bearer(tok.secret)('GET', '/api/diagrams')).status).toBe(401);
    });

    it('expires tokens', async () => {
      const tok = await makeToken(editor, ['diagrams.read'], { expiresInDays: 1 });
      expect((await bearer(tok.secret)('GET', '/api/diagrams')).status).toBe(200);
      await t.ctx.db.query('UPDATE api_tokens SET expires_at = $2 WHERE id = $1', [
        tok.id,
        new Date(clock - 3_600_000),
      ]);
      expect((await bearer(tok.secret)('GET', '/api/diagrams')).status).toBe(401);
    });

    it('stops working when the user is disabled', async () => {
      const { client, id } = await addUser(admin, 'pub', 'pub-temp', 'editor');
      const tok = await makeToken(client, ['diagrams.read']);
      expect((await bearer(tok.secret)('GET', '/api/diagrams')).status).toBe(200);
      const off = await admin.patch(`/api/users/${id}`, { disabled: true });
      expect(off.status).toBe(200);
      expect((await bearer(tok.secret)('GET', '/api/diagrams')).status).toBe(401);
    });

    it('does not leak across companies or users', async () => {
      const tok = await makeToken(editor, ['diagrams.read']);
      const foreign = await bearer((await makeToken(other, ['diagrams.read'])).secret)(
        'GET',
        `/api/diagrams/${diagramId}`,
      );
      expect(foreign.status).toBe(404);
      // Another editor cannot revoke it; an admin can.
      const { client: peer } = await addUser(admin, 'pub', 'pub-peer', 'editor');
      expect((await peer.delete(`/api/tokens/${tok.id}`)).status).toBe(404);
      expect((await admin.delete(`/api/tokens/${tok.id}`)).status).toBe(200);
    });

    it('records creation and revocation in the audit log', async () => {
      const tok = await makeToken(editor, ['diagrams.read']);
      await editor.delete(`/api/tokens/${tok.id}`);
      const log = await admin.get('/api/audit?limit=100');
      const actions = log.body.entries.map((e: any) => e.action);
      expect(actions).toContain('token.create');
      expect(actions).toContain('token.revoke');
    });
  });

  describe('share links', () => {
    it('only administrators manage links', async () => {
      for (const c of [editor, viewer]) {
        expect(
          (await c.post(`/api/diagrams/${diagramId}/shares`, { access: 'public' })).status,
        ).toBe(403);
        expect((await c.get(`/api/diagrams/${diagramId}/shares`)).status).toBe(403);
      }
      expect(
        (await other.post(`/api/diagrams/${diagramId}/shares`, { access: 'public' })).status,
      ).toBe(404);
    });

    it('opens a public link without signing in and exposes only the diagram', async () => {
      const created = await admin.post(`/api/diagrams/${diagramId}/shares`, { access: 'public' });
      expect(created.status).toBe(201);
      const { token } = created.body.share;
      const anon = new Client(t.app, false);
      const res = await anon.request(
        'POST',
        `/api/share/${token}/open`,
        {},
        {
          'x-requested-with': 'bigpicture',
        },
      );
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.diagram.title).toBe('Public flow');
      expect(res.body.diagram.model.nodes).toHaveLength(2);
      const text = JSON.stringify(res.body);
      expect(text).not.toContain('pub-editor');
      expect(text).not.toContain('companyId');
      const listed = await admin.get(`/api/diagrams/${diagramId}/shares`);
      expect(listed.body.shares[0].viewCount).toBeGreaterThanOrEqual(1);
    });

    it('answers unknown, revoked and expired links with the same 404', async () => {
      const anon = new Client(t.app);
      const unknown = await anon.post(`/api/share/${'a'.repeat(43)}/open`, {});
      expect(unknown.status).toBe(404);

      const revoked = (await admin.post(`/api/diagrams/${diagramId}/shares`, { access: 'public' }))
        .body.share;
      await admin.delete(`/api/diagrams/${diagramId}/shares/${revoked.id}`);
      const afterRevoke = await anon.post(`/api/share/${revoked.token}/open`, {});
      expect(afterRevoke.status).toBe(404);
      expect(afterRevoke.body).toEqual(unknown.body);

      const expiring = (
        await admin.post(`/api/diagrams/${diagramId}/shares`, {
          access: 'public',
          expiresInDays: 1,
        })
      ).body.share;
      expect((await anon.post(`/api/share/${expiring.token}/open`, {})).status).toBe(200);
      await t.ctx.db.query('UPDATE share_links SET expires_at = $2 WHERE id = $1', [
        expiring.id,
        new Date(clock - 3_600_000),
      ]);
      const afterExpiry = await anon.post(`/api/share/${expiring.token}/open`, {});
      expect(afterExpiry.status).toBe(404);
      const listed = await admin.get(`/api/diagrams/${diagramId}/shares`);
      expect(listed.status).toBe(200);
      expect(listed.body.shares.find((s: any) => s.id === expiring.id).status).toBe('expired');
    });

    it('protects links with a password and throttles guessing', async () => {
      const created = await admin.post(`/api/diagrams/${diagramId}/shares`, {
        access: 'password',
        password: 'Open-Sesame-123',
      });
      expect(created.status).toBe(201);
      const { token } = created.body.share;
      const anon = new Client(t.app);
      const none = await anon.post(`/api/share/${token}/open`, {});
      expect(none.status).toBe(401);
      expect(none.body.error.code).toBe('password_required');
      expect(none.body.diagram).toBeUndefined();
      const good = await anon.post(`/api/share/${token}/open`, { password: 'Open-Sesame-123' });
      expect(good.status).toBe(200);
      let last = 0;
      for (let i = 0; i < 12; i++) {
        last = (await anon.post(`/api/share/${token}/open`, { password: `wrong-${i}-password` }))
          .status;
      }
      expect(last).toBe(429);
    });

    it('validates link settings', async () => {
      expect(
        (await admin.post(`/api/diagrams/${diagramId}/shares`, { access: 'password' })).status,
      ).toBe(400);
      expect(
        (
          await admin.post(`/api/diagrams/${diagramId}/shares`, {
            access: 'password',
            password: 'x',
          })
        ).status,
      ).toBe(400);
      expect(
        (await admin.post(`/api/diagrams/${diagramId}/shares`, { access: 'public', password: 'x' }))
          .status,
      ).toBe(400);
    });

    it('does not store the link token in the clear', async () => {
      const share = (await admin.post(`/api/diagrams/${diagramId}/shares`, { access: 'public' }))
        .body.share;
      const row = await t.ctx.db.one<Record<string, string>>(
        'SELECT token_hash, token_enc FROM share_links WHERE id = $1',
        [share.id],
      );
      expect(JSON.stringify(row)).not.toContain(share.token);
    });

    it('allows framing only the embed page, only from configured origins', async () => {
      const embed = await new Client(t.app).get('/embed/anything');
      const csp = String(embed.headers['content-security-policy'] ?? '');
      // No web build is served in tests, so the SPA fallback is a 404, but the headers still apply.
      expect(csp).toContain('frame-ancestors https://wiki.example.com');
      expect(embed.headers['x-frame-options']).toBeUndefined();
      const normal = await new Client(t.app).get('/api/health');
      expect(String(normal.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
    });
  });

  describe('OpenAPI', () => {
    it('is served without signing in and describes the bearer scheme', async () => {
      const res = await new Client(t.app).get('/api/openapi.json');
      expect(res.status).toBe(200);
      expect(res.body.openapi).toMatch(/^3\./);
      expect(res.body.components.securitySchemes.bearerAuth.scheme).toBe('bearer');
      expect(res.body.paths['/api/diagrams'].post.requestBody).toBeDefined();
      expect(res.body.paths['/api/diagrams/{id}'].put.security[0].bearerAuth).toEqual([
        'diagrams.write',
      ]);
    });

    it('serves a script-free docs page', async () => {
      const res = await new Client(t.app).get('/api/docs');
      expect(res.status).toBe(200);
      expect(String(res.headers['content-type'])).toContain('text/html');
      expect(res.raw.toString()).toContain('/api/diagrams/{id}');
      expect(res.raw.toString()).not.toContain('<script');
    });

    it('matches the real routes (no drift in either direction)', () => {
      const documented = t.app.routeInfo.filter(isDocumented);
      const keys = new Set(documented.map((r) => `${r.method} ${r.url}`));
      const undocumented = [...keys].filter((k) => !OPERATIONS[k]);
      const stale = Object.keys(OPERATIONS).filter((k) => !keys.has(k));
      expect(undocumented, 'routes missing from OPERATIONS').toEqual([]);
      expect(stale, 'OPERATIONS entries without a route').toEqual([]);
    });

    it('keeps token-denied routes out of the public API', () => {
      const scopes = ['diagrams.read', 'diagrams.write', 'comments.write'];
      for (const r of t.app.routeInfo) {
        if (!r.url.startsWith('/api/') || isDocumented(r)) continue;
        expect(
          typeof r.permission === 'string' && scopes.includes(r.permission),
          `${r.method} ${r.url}`,
        ).toBe(false);
      }
    });
  });
});
