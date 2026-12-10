/* eslint-disable @typescript-eslint/no-explicit-any -- JSON response bodies in tests are intentionally loosely typed */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addUser,
  createCompanyWithAdmin,
  makeApp,
  platformClient,
  type Client,
  type TestApp,
} from './helpers.js';
import { sign } from '../src/modules/integrations/webhook.js';

interface Received {
  headers: IncomingHttpHeaders;
  body: string;
}

const model = (title: string) => ({
  kind: 'flowchart',
  title,
  nodes: [{ id: 'n1', label: 'Start', type: 'process', position: { x: 0, y: 0 } }],
  edges: [],
});

const until = async (check: () => boolean | Promise<boolean>, ms = 4000) => {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 25));
  }
};

describe('integrations: webhook', () => {
  let t: TestApp;
  let admin: Client;
  let editor: Client;
  let other: Client;
  let receiver: Server;
  let url: string;
  let status = 200;
  const received: Received[] = [];

  beforeAll(async () => {
    receiver = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        received.push({ headers: req.headers, body: Buffer.concat(chunks).toString() });
        res.statusCode = status;
        res.end('ok');
      });
    });
    await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;

    t = await makeApp({ AI_ALLOW_PRIVATE_ENDPOINTS: 'true', PUBLIC_URL: 'https://bp.example.com' });
    const platform = await platformClient(t);
    admin = (await createCompanyWithAdmin(t, platform, 'hook')).admin;
    editor = (await addUser(admin, 'hook', 'hook-editor', 'editor')).client;
    other = (await createCompanyWithAdmin(t, platform, 'hook-other')).admin;
  });
  afterAll(async () => {
    await t.close();
    await new Promise((r) => receiver.close(r));
  });

  const create = async (events: string[], extra: Record<string, unknown> = {}) => {
    const res = await admin.post('/api/integrations', {
      kind: 'webhook',
      name: 'Hook',
      config: { url },
      events,
      ...extra,
    });
    expect(res.status).toBe(201);
    return res.body as { integration: any; secret: string };
  };

  it('is admin-only and scoped to the company', async () => {
    expect((await editor.get('/api/integrations')).status).toBe(403);
    expect(
      (
        await editor.post('/api/integrations', {
          kind: 'webhook',
          name: 'x',
          config: { url },
          events: ['diagram.created'],
        })
      ).status,
    ).toBe(403);
    const { integration } = await create(['diagram.created']);
    expect((await other.get('/api/integrations')).body.integrations).toEqual([]);
    expect((await other.delete(`/api/integrations/${integration.id}`)).status).toBe(404);
    expect((await other.post(`/api/integrations/${integration.id}/test`)).status).toBe(404);
    await admin.delete(`/api/integrations/${integration.id}`);
  });

  it('lists the available kinds and events', async () => {
    const res = await admin.get('/api/integrations');
    expect(res.body.kinds.map((k: any) => k.kind)).toEqual(['webhook']);
    expect(res.body.events).toContain('diagram.approved');
  });

  it('shows the signing secret once and stores it encrypted', async () => {
    const { integration, secret } = await create(['diagram.created']);
    expect(secret).toMatch(/^whsec_/);
    const listed = await admin.get('/api/integrations');
    expect(JSON.stringify(listed.body)).not.toContain(secret);
    expect(listed.body.integrations[0].hasSecret).toBe(true);
    const row = await t.ctx.db.one<{ secret_enc: string }>(
      'SELECT secret_enc FROM integrations WHERE id = $1',
      [integration.id],
    );
    expect(row?.secret_enc).not.toContain(secret);
    await admin.delete(`/api/integrations/${integration.id}`);
  });

  it('sends a correctly signed ping and logs the delivery', async () => {
    received.length = 0;
    const { integration, secret } = await create(['diagram.created']);
    const res = await admin.post(`/api/integrations/${integration.id}/test`);
    expect(res.body.result).toMatchObject({ ok: true, httpStatus: 200 });
    const hit = received[0]!;
    expect(hit.headers['x-bigpicture-event']).toBe('ping');
    const ts = String(hit.headers['x-bigpicture-timestamp']);
    expect(hit.headers['x-bigpicture-signature']).toBe(sign(secret, ts, hit.body));
    expect(JSON.parse(hit.body).event).toBe('ping');
    const log = await admin.get(`/api/integrations/${integration.id}/deliveries`);
    expect(log.body.deliveries[0]).toMatchObject({ event: 'ping', ok: true, httpStatus: 200 });
    await admin.delete(`/api/integrations/${integration.id}`);
  });

  it('notifies on created, status change and approval, and only on subscribed events', async () => {
    received.length = 0;
    const { integration } = await create(['diagram.created', 'diagram.approved']);
    const created = await editor.post('/api/diagrams', {
      title: 'Watched',
      model: model('Watched'),
    });
    const id = created.body.diagram.id;
    await until(() => received.length >= 1);
    const first = JSON.parse(received[0]!.body);
    expect(first).toMatchObject({
      event: 'diagram.created',
      actor: expect.stringContaining('hook-editor'),
      diagram: {
        id,
        title: 'Watched',
        status: 'draft',
        url: `https://bp.example.com/diagrams/${id}`,
      },
    });
    expect(first.diagram.model).toBeUndefined();

    await editor.post(`/api/diagrams/${id}/status`, { to: 'in_review', version: 1 });
    await new Promise((r) => setTimeout(r, 150));
    expect(received).toHaveLength(1);

    await admin.post(`/api/diagrams/${id}/status`, { to: 'approved', version: 1, note: 'ok' });
    await until(() => received.length >= 2);
    expect(JSON.parse(received[1]!.body)).toMatchObject({
      event: 'diagram.approved',
      change: { from: 'in_review', to: 'approved', note: 'ok' },
    });
    await admin.delete(`/api/integrations/${integration.id}`);
  });

  it('does not notify when disabled and never blocks the user on a failing receiver', async () => {
    received.length = 0;
    const { integration } = await create(['diagram.created']);
    await admin.patch(`/api/integrations/${integration.id}`, { enabled: false });
    await editor.post('/api/diagrams', { title: 'Quiet', model: model('Quiet') });
    await new Promise((r) => setTimeout(r, 150));
    expect(received).toHaveLength(0);

    await admin.patch(`/api/integrations/${integration.id}`, { enabled: true });
    status = 500;
    const ok = await editor.post('/api/diagrams', { title: 'Loud', model: model('Loud') });
    expect(ok.status).toBe(201);
    await until(() => received.length >= 1);
    let log: any;
    await until(async () => {
      log = (await admin.get(`/api/integrations/${integration.id}/deliveries`)).body;
      return log.deliveries[0]?.ok === false;
    });
    expect(log.deliveries[0]).toMatchObject({ ok: false, httpStatus: 500 });
    status = 200;
    await admin.delete(`/api/integrations/${integration.id}`);
  });

  it('rotates the secret on request', async () => {
    const { integration, secret } = await create(['diagram.created']);
    const rotated = await admin.patch(`/api/integrations/${integration.id}`, {
      rotateSecret: true,
    });
    expect(rotated.body.secret).toMatch(/^whsec_/);
    expect(rotated.body.secret).not.toBe(secret);
    await admin.delete(`/api/integrations/${integration.id}`);
  });

  it('validates input and audits changes', async () => {
    const bad = (body: unknown) => admin.post('/api/integrations', body);
    expect(
      (await bad({ kind: 'nope', name: 'x', config: { url }, events: ['diagram.created'] })).status,
    ).toBe(400);
    expect(
      (
        await bad({
          kind: 'webhook',
          name: 'x',
          config: { url: 'not a url' },
          events: ['diagram.created'],
        })
      ).status,
    ).toBe(400);
    expect((await bad({ kind: 'webhook', name: 'x', config: { url }, events: [] })).status).toBe(
      400,
    );
    expect(
      (await bad({ kind: 'webhook', name: 'x', config: { url }, events: ['bogus'] })).status,
    ).toBe(400);
    const { integration } = await create(['diagram.created']);
    await admin.delete(`/api/integrations/${integration.id}`);
    const log = await admin.get('/api/audit?limit=100');
    const actions = log.body.entries.map((e: any) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['integration.create', 'integration.delete']));
  });
});

describe('integrations: unsafe destinations', () => {
  let t: TestApp;
  let admin: Client;

  beforeAll(async () => {
    t = await makeApp();
    admin = (await createCompanyWithAdmin(t, await platformClient(t), 'hook-safe')).admin;
  });
  afterAll(() => t.close());

  it.each([
    'http://example.com/hook',
    'https://localhost/hook',
    'https://127.0.0.1/hook',
    'https://10.0.0.5/hook',
    'https://169.254.169.254/latest/meta-data',
    'https://user:pass@example.com/hook',
    'ftp://example.com/hook',
  ])('refuses %s', async (target) => {
    const res = await admin.post('/api/integrations', {
      kind: 'webhook',
      name: 'x',
      config: { url: target },
      events: ['diagram.created'],
    });
    expect(res.status).toBe(400);
  });

  it('accepts a public https URL', async () => {
    const res = await admin.post('/api/integrations', {
      kind: 'webhook',
      name: 'x',
      config: { url: 'https://hooks.example.com/bigpicture' },
      events: ['diagram.created'],
    });
    expect(res.status).toBe(201);
  });
});
