import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addUser,
  Client,
  createCompanyWithAdmin,
  makeApp,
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

const model = (title: string) => ({
  title,
  kind: 'flowchart',
  nodes: [
    { id: 'a', label: 'A', type: 'start', position: { x: 0, y: 0 } },
    { id: 'b', label: 'B', type: 'end', position: { x: 200, y: 0 } },
  ],
  edges: [{ id: 'e1', source: 'a', target: 'b' }],
});

describe('diagrams', () => {
  it('creates, lists, reads, saves and deletes', async () => {
    const { admin } = await createCompanyWithAdmin(t, platform, 'dgco');
    const created = await admin.post('/api/diagrams', {
      title: 'Flow',
      kind: 'flowchart',
      model: model('Flow'),
    });
    expect(created.status).toBe(201);
    const id = created.body.diagram.id as string;
    expect(created.body.diagram.version).toBe(1);

    const list = await admin.get('/api/diagrams');
    expect(list.body.diagrams).toHaveLength(1);
    expect(list.body.diagrams[0].nodeCount).toBe(2);

    const got = await admin.get(`/api/diagrams/${id}`);
    expect(got.body.diagram.model.nodes).toHaveLength(2);

    const saved = await admin.put(`/api/diagrams/${id}`, {
      model: model('Flow v2'),
      baseVersion: 1,
    });
    expect(saved.status).toBe(200);
    expect(saved.body.diagram.version).toBe(2);
    expect(saved.body.diagram.title).toBe('Flow v2');

    expect((await admin.delete(`/api/diagrams/${id}`)).status).toBe(200);
    expect((await admin.get(`/api/diagrams/${id}`)).status).toBe(404);
  });

  it('detects conflicting saves with optimistic concurrency', async () => {
    const { admin } = await createCompanyWithAdmin(t, platform, 'conflict');
    const id = (await admin.post('/api/diagrams', { title: 'C', model: model('C') })).body.diagram
      .id as string;
    expect(
      (await admin.put(`/api/diagrams/${id}`, { model: model('C1'), baseVersion: 1 })).status,
    ).toBe(200);
    const stale = await admin.put(`/api/diagrams/${id}`, { model: model('C2'), baseVersion: 1 });
    expect(stale.status).toBe(409);
  });

  it('rejects invalid models', async () => {
    const { admin } = await createCompanyWithAdmin(t, platform, 'invalid');
    const bad = { ...model('Bad'), edges: [{ id: 'e1', source: 'a', target: 'missing' }] };
    expect((await admin.post('/api/diagrams', { title: 'Bad', model: bad })).status).toBe(400);
    const id = (await admin.post('/api/diagrams', { title: 'OK' })).body.diagram.id as string;
    expect((await admin.put(`/api/diagrams/${id}`, { model: bad, baseVersion: 1 })).status).toBe(
      400,
    );
  });

  it('isolates companies', async () => {
    const a = await createCompanyWithAdmin(t, platform, 'tenanta');
    const b = await createCompanyWithAdmin(t, platform, 'tenantb');
    const id = (await a.admin.post('/api/diagrams', { title: 'Secret' })).body.diagram.id as string;
    expect((await b.admin.get(`/api/diagrams/${id}`)).status).toBe(404);
    expect(
      (await b.admin.put(`/api/diagrams/${id}`, { model: model('x'), baseVersion: 1 })).status,
    ).toBe(404);
    expect((await b.admin.delete(`/api/diagrams/${id}`)).status).toBe(404);
    expect((await b.admin.get('/api/diagrams')).body.diagrams).toHaveLength(0);
  });

  it('applies role permissions', async () => {
    const { admin } = await createCompanyWithAdmin(t, platform, 'roles');
    const viewer = await addUser(admin, 'roles', 'vivian', 'viewer');
    const editor = await addUser(admin, 'roles', 'eddie', 'editor');
    const id = (await editor.client.post('/api/diagrams', { title: 'Mine' })).body.diagram
      .id as string;
    expect((await viewer.client.get(`/api/diagrams/${id}`)).status).toBe(200);
    expect((await viewer.client.post('/api/diagrams', { title: 'No' })).status).toBe(403);
    expect(
      (await viewer.client.put(`/api/diagrams/${id}`, { model: model('x'), baseVersion: 1 }))
        .status,
    ).toBe(403);
    expect((await viewer.client.delete(`/api/diagrams/${id}`)).status).toBe(403);
  });

  it('writes audit entries', async () => {
    const { admin, companyId } = await createCompanyWithAdmin(t, platform, 'audit');
    const id = (await admin.post('/api/diagrams', { title: 'Audited' })).body.diagram.id as string;
    await admin.put(`/api/diagrams/${id}`, { model: model('Audited'), baseVersion: 1 });
    const rows = await t.ctx.db.query<{ action: string }>(
      'SELECT action FROM audit_log WHERE company_id = $1 ORDER BY created_at',
      [companyId],
    );
    const actions = rows.map((r) => r.action);
    expect(actions).toContain('diagram.create');
    expect(actions).toContain('diagram.update');
  });

  it('renames via PATCH and keeps the model title in sync', async () => {
    const { admin } = await createCompanyWithAdmin(t, platform, 'rename');
    const id = (await admin.post('/api/diagrams', { title: 'Old' })).body.diagram.id as string;
    const res = await admin.patch(`/api/diagrams/${id}`, { title: 'New' });
    expect(res.body.diagram.title).toBe('New');
    expect(res.body.diagram.model.title).toBe('New');
  });
});

describe('platform admin', () => {
  it('lists and disables companies', async () => {
    const { admin, companyId } = await createCompanyWithAdmin(t, platform, 'toggle');
    const list = await platform.get('/api/platform/companies');
    expect(list.body.companies.some((c: { slug: string }) => c.slug === 'toggle')).toBe(true);
    expect(
      (await platform.patch(`/api/platform/companies/${companyId}`, { disabled: true })).status,
    ).toBe(200);
    expect((await admin.get('/api/diagrams')).status).toBe(401);
    expect((await new Client(t.app).login('toggle', 'toggle-owner', 'x')).status).toBe(401);
  });
});
