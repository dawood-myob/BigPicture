/* eslint-disable @typescript-eslint/no-explicit-any -- JSON response bodies in tests are intentionally loosely typed */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addUser,
  createCompanyWithAdmin,
  makeApp,
  platformClient,
  type Client,
  type TestApp,
} from './helpers.js';

const model = (title: string, labels: string[]) => ({
  kind: 'flowchart',
  title,
  nodes: labels.map((label, i) => ({
    id: `n${i + 1}`,
    label,
    type: 'process',
    position: { x: 0, y: i * 100 },
  })),
  edges: labels
    .slice(1)
    .map((_, i) => ({ id: `e${i + 1}`, source: `n${i + 1}`, target: `n${i + 2}` })),
});

describe('repository: versions, search, organising and review', () => {
  let t: TestApp;
  let admin: Client;
  let editor: Client;
  let viewer: Client;
  let other: Client;
  let id: string;
  let clock = Date.parse('2026-01-01T10:00:00Z');

  const save = async (c: Client, diagramId: string, m: unknown, base: number) =>
    c.put(`/api/diagrams/${diagramId}`, { model: m, baseVersion: base });

  beforeAll(async () => {
    t = await makeApp();
    t.ctx.now = () => new Date(clock);
    const platform = await platformClient(t);
    admin = (await createCompanyWithAdmin(t, platform, 'repo')).admin;
    editor = (await addUser(admin, 'repo', 'repo-editor', 'editor')).client;
    viewer = (await addUser(admin, 'repo', 'repo-viewer', 'viewer')).client;
    other = (await createCompanyWithAdmin(t, platform, 'repo-other')).admin;
    const created = await editor.post('/api/diagrams', {
      title: 'Payment flow',
      model: model('Payment flow', ['Start', 'Charge card', 'Done']),
    });
    expect(created.status).toBe(201);
    id = created.body.diagram.id;
  });
  afterAll(() => t.close());

  describe('versions', () => {
    it('keeps a snapshot at most every five minutes and lists the current version', async () => {
      const v2 = await save(
        editor,
        id,
        model('Payment flow', ['Start', 'Charge card', 'Refund']),
        1,
      );
      expect(v2.body.diagram.version).toBe(2);
      clock += 6 * 60 * 1000;
      const v3 = await save(
        editor,
        id,
        model('Payment flow v3', ['Start', 'Charge card', 'Refund', 'Notify']),
        2,
      );
      expect(v3.body.diagram.version).toBe(3);
      const list = await viewer.get(`/api/diagrams/${id}/versions`);
      expect(list.status).toBe(200);
      expect(list.body.current).toBe(3);
      expect(list.body.versions.map((v: any) => v.version)).toEqual([3, 1]);
      expect(list.body.versions[0].isCurrent).toBe(true);
      expect(list.body.versions[1].label).toBe('Created');
    });

    it('stores a named version and shows it in the list', async () => {
      expect((await viewer.post(`/api/diagrams/${id}/versions`, { label: 'x' })).status).toBe(403);
      const named = await editor.post(`/api/diagrams/${id}/versions`, { label: 'Before audit' });
      expect(named.status).toBe(201);
      const list = await editor.get(`/api/diagrams/${id}/versions`);
      const current = list.body.versions.find((v: any) => v.version === 3);
      expect(current.label).toBe('Before audit');
      expect(current.kind).toBe('manual');
    });

    it('reads an old version and describes the difference to the current one', async () => {
      const v1 = await viewer.get(`/api/diagrams/${id}/versions/1`);
      expect(v1.body.version.model.nodes.map((n: any) => n.label)).toContain('Done');
      const diff = await viewer.get(`/api/diagrams/${id}/versions/1/diff`);
      expect(diff.status).toBe(200);
      expect(diff.body.isEmpty).toBe(false);
      const summary = diff.body.changes.map((c: any) => `${c.element}:${c.change}:${c.label}`);
      expect(summary).toContain('node:changed:Refund');
      expect(summary).toContain('node:added:Notify');
      expect(summary).toContain('diagram:changed:Payment flow v3');
      expect((await viewer.get(`/api/diagrams/${id}/versions/99`)).status).toBe(404);
      expect((await viewer.get(`/api/diagrams/${id}/versions/abc`)).status).toBe(400);
    });

    it('restores an old version as a new version and keeps the replaced state', async () => {
      expect((await viewer.post(`/api/diagrams/${id}/versions/1/restore`)).status).toBe(403);
      expect((await editor.post(`/api/diagrams/${id}/versions/3/restore`)).status).toBe(400);
      const restored = await editor.post(`/api/diagrams/${id}/versions/1/restore`);
      expect(restored.status).toBe(200);
      expect(restored.body.diagram.version).toBe(4);
      expect(restored.body.diagram.title).toBe('Payment flow');
      expect(restored.body.diagram.model.nodes).toHaveLength(3);
      expect(restored.body.diagram.status).toBe('draft');
      const list = await editor.get(`/api/diagrams/${id}/versions`);
      expect(list.body.versions.map((v: any) => v.version)).toEqual([4, 3, 1]);
      expect(list.body.versions[0].kind).toBe('restore');
      const old = await editor.get(`/api/diagrams/${id}/versions/3`);
      expect(old.body.version.model.nodes).toHaveLength(4);
    });

    it('does not expose versions across companies', async () => {
      expect((await other.get(`/api/diagrams/${id}/versions`)).status).toBe(404);
      expect((await other.get(`/api/diagrams/${id}/versions/1`)).status).toBe(404);
      expect((await other.post(`/api/diagrams/${id}/versions/1/restore`)).status).toBe(404);
    });
  });

  describe('audit trail', () => {
    it('lists what happened to a diagram, newest first, with paging', async () => {
      const page1 = await viewer.get(`/api/diagrams/${id}/audit?limit=3`);
      expect(page1.status).toBe(200);
      expect(page1.body.entries).toHaveLength(3);
      expect(page1.body.entries[0].action).toBe('diagram.restore');
      expect(page1.body.next).toBeTruthy();
      const page2 = await viewer.get(
        `/api/diagrams/${id}/audit?limit=50&before=${page1.body.next}`,
      );
      const ids = [...page1.body.entries, ...page2.body.entries].map((e: any) => e.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(page2.body.entries.at(-1).action).toBe('diagram.create');
      expect((await other.get(`/api/diagrams/${id}/audit`)).status).toBe(404);
    });

    it('shows the company-wide trail to administrators only', async () => {
      expect((await editor.get('/api/audit')).status).toBe(403);
      const all = await admin.get('/api/audit?action=diagram.&limit=100');
      expect(all.status).toBe(200);
      expect(all.body.entries.length).toBeGreaterThan(3);
      expect(all.body.entries.every((e: any) => e.action.startsWith('diagram.'))).toBe(true);
      const mine = await admin.get('/api/audit?user=Repo-Editor');
      expect(mine.body.entries.every((e: any) => e.userName.toLowerCase() === 'repo-editor')).toBe(
        true,
      );
      const foreign = await other.get('/api/audit');
      expect(foreign.body.entries.some((e: any) => e.targetId === id)).toBe(false);
    });
  });

  describe('categories and tags', () => {
    let catId: string;
    it('creates, renames and deletes categories with the right permissions', async () => {
      expect((await viewer.post('/api/categories', { name: 'x' })).status).toBe(403);
      const made = await editor.post('/api/categories', { name: 'Finance' });
      expect(made.status).toBe(201);
      catId = made.body.category.id;
      expect((await editor.post('/api/categories', { name: 'finance' })).status).toBe(409);
      expect((await editor.patch(`/api/categories/${catId}`, { name: 'Money' })).status).toBe(403);
      expect((await admin.patch(`/api/categories/${catId}`, { name: 'Money' })).status).toBe(200);
      expect((await other.patch(`/api/categories/${catId}`, { name: 'Hack' })).status).toBe(404);
      const assigned = await editor.patch(`/api/diagrams/${id}`, { categoryId: catId });
      expect(assigned.body.diagram.categoryId).toBe(catId);
      const list = await viewer.get('/api/categories');
      expect(list.body.categories).toEqual([{ id: catId, name: 'Money', count: 1 }]);
    });

    it('normalises tags, rejects bad ones and lists usage', async () => {
      const set = await editor.put(`/api/diagrams/${id}/tags`, {
        tags: ['Payments', ' payments ', 'Q1 2026', 'core/billing'],
      });
      expect(set.status).toBe(200);
      expect(set.body.tags).toEqual(['core/billing', 'payments', 'q1 2026']);
      expect((await editor.put(`/api/diagrams/${id}/tags`, { tags: ['<script>'] })).status).toBe(
        400,
      );
      expect((await viewer.put(`/api/diagrams/${id}/tags`, { tags: ['a'] })).status).toBe(403);
      const many = Array.from({ length: 21 }, (_, i) => `tag${i}`);
      expect((await editor.put(`/api/diagrams/${id}/tags`, { tags: many })).status).toBe(400);
      const usage = await viewer.get('/api/tags');
      expect(usage.body.tags).toContainEqual({ tag: 'payments', count: 1 });
      const own = await viewer.get(`/api/diagrams/${id}/tags`);
      expect(own.body.tags).toEqual(['core/billing', 'payments', 'q1 2026']);
      expect((await other.get(`/api/diagrams/${id}/tags`)).status).toBe(404);
    });

    it('filters the list by category, tag and status', async () => {
      const second = await editor.post('/api/diagrams', { title: 'Other' });
      expect(second.status).toBe(201);
      const byCat = await viewer.get(`/api/diagrams?categoryId=${catId}`);
      expect(byCat.body.diagrams.map((d: any) => d.id)).toEqual([id]);
      expect(byCat.body.diagrams[0].tags).toContain('payments');
      const none = await viewer.get('/api/diagrams?categoryId=none');
      expect(none.body.diagrams.map((d: any) => d.title)).toEqual(['Other']);
      const byTag = await viewer.get('/api/diagrams?tag=PAYMENTS');
      expect(byTag.body.diagrams.map((d: any) => d.id)).toEqual([id]);
      expect((await viewer.get('/api/diagrams?status=approved')).body.diagrams).toHaveLength(0);
      expect((await viewer.get('/api/diagrams?status=bogus')).status).toBe(400);
    });
  });

  describe('search', () => {
    it('finds diagrams by node label with prefix matching and a highlighted snippet', async () => {
      const res = await viewer.get('/api/diagrams?q=charg');
      expect(res.body.diagrams.map((d: any) => d.id)).toEqual([id]);
      expect(res.body.diagrams[0].snippet).toContain('⟦Charge⟧');
      const two = await viewer.get('/api/diagrams?q=payment%20char');
      expect(two.body.diagrams.map((d: any) => d.id)).toEqual([id]);
    });

    it('matches titles, tags and edited content', async () => {
      expect((await viewer.get('/api/diagrams?q=other')).body.diagrams).toHaveLength(1);
      expect((await viewer.get('/api/diagrams?q=core/bil')).body.diagrams).toHaveLength(1);
      const current = (await editor.get(`/api/diagrams/${id}`)).body.diagram;
      await save(editor, id, model('Payment flow', ['Start', 'Quarantine']), current.version);
      expect((await viewer.get('/api/diagrams?q=quarant')).body.diagrams).toHaveLength(1);
      expect((await viewer.get('/api/diagrams?q=refund')).body.diagrams).toHaveLength(0);
    });

    it('renaming a diagram updates what search finds', async () => {
      await editor.patch(`/api/diagrams/${id}`, { title: 'Settlement overview' });
      expect((await viewer.get('/api/diagrams?q=settlement')).body.diagrams).toHaveLength(1);
      expect((await viewer.get('/api/diagrams?q=settlement')).body.diagrams[0].id).toBe(id);
    });

    it('never leaks across companies and ignores query operators', async () => {
      expect((await other.get('/api/diagrams?q=settlement')).body.diagrams).toHaveLength(0);
      for (const q of ["'; DROP TABLE diagrams;--", '& | ! ( ) :*', '!!!', 'a:b <-> c']) {
        const res = await viewer.get(`/api/diagrams?q=${encodeURIComponent(q)}`);
        expect(res.status).toBe(200);
      }
      expect((await viewer.get('/api/diagrams?q=!!!')).body.diagrams).toHaveLength(0);
      expect((await viewer.get('/api/diagrams')).body.diagrams.length).toBeGreaterThan(0);
    });
  });

  describe('comments', () => {
    let commentId: string;
    it('lets editors comment on the diagram or an element, and viewers read', async () => {
      const general = await editor.post(`/api/diagrams/${id}/comments`, { body: ' Looks good ' });
      expect(general.status).toBe(201);
      expect(general.body.comment.body).toBe('Looks good');
      expect(general.body.comment.mine).toBe(true);
      const onNode = await admin.post(`/api/diagrams/${id}/comments`, {
        body: 'Why <b>this</b> step?',
        nodeId: 'n1',
      });
      expect(onNode.status).toBe(201);
      commentId = onNode.body.comment.id;
      expect(
        (await editor.post(`/api/diagrams/${id}/comments`, { body: 'x', nodeId: 'ghost' })).status,
      ).toBe(400);
      expect((await viewer.post(`/api/diagrams/${id}/comments`, { body: 'hi' })).status).toBe(403);
      expect((await editor.post(`/api/diagrams/${id}/comments`, { body: '  ' })).status).toBe(400);
      const list = await viewer.get(`/api/diagrams/${id}/comments`);
      expect(list.body.comments).toHaveLength(2);
      expect(list.body.comments[1].nodeId).toBe('n1');
      expect(list.body.comments[1].mine).toBe(false);
    });

    it('resolves and reopens, and only the author or an admin deletes', async () => {
      const done = await editor.patch(`/api/diagrams/${id}/comments/${commentId}`, {
        resolved: true,
      });
      expect(done.body.comment.resolved).toBe(true);
      expect(done.body.comment.resolvedByName).toBe('repo-editor');
      const reopen = await editor.patch(`/api/diagrams/${id}/comments/${commentId}`, {
        resolved: false,
      });
      expect(reopen.body.comment.resolvedByName).toBeNull();
      expect((await editor.delete(`/api/diagrams/${id}/comments/${commentId}`)).status).toBe(403);
      expect((await other.delete(`/api/diagrams/${id}/comments/${commentId}`)).status).toBe(404);
      expect((await admin.delete(`/api/diagrams/${id}/comments/${commentId}`)).status).toBe(200);
      expect((await viewer.get(`/api/diagrams/${id}/comments`)).body.comments).toHaveLength(1);
      expect((await other.get(`/api/diagrams/${id}/comments`)).status).toBe(404);
    });
  });

  describe('approval workflow', () => {
    const version = async () => (await admin.get(`/api/diagrams/${id}`)).body.diagram.version;
    const move = (c: Client, to: string, v: number, note?: string) =>
      c.post(`/api/diagrams/${id}/status`, { to, version: v, ...(note ? { note } : {}) });

    it('walks draft -> in review -> approved and records who and which version', async () => {
      const v = await version();
      expect((await move(viewer, 'in_review', v)).status).toBe(403);
      expect((await move(editor, 'approved', v)).status).toBe(400);
      const review = await move(editor, 'in_review', v, 'Please check');
      expect(review.body.diagram.status).toBe('in_review');
      expect(review.body.diagram.statusNote).toBe('Please check');
      expect(review.body.diagram.statusByName).toBe('repo-editor');
      expect((await move(editor, 'approved', v)).status).toBe(403);
      expect((await move(admin, 'approved', v + 5)).status).toBe(409);
      const approved = await move(admin, 'approved', v, 'LGTM');
      expect(approved.body.diagram.status).toBe('approved');
      expect(approved.body.diagram.approvedVersion).toBe(v);
      const versions = await viewer.get(`/api/diagrams/${id}/versions`);
      const approvedEntry = versions.body.versions.find((x: any) => x.version === v);
      expect(approvedEntry.approved).toBe(true);
      expect(approvedEntry.label).toBe('Approved');
      expect((await viewer.get('/api/diagrams?status=approved')).body.diagrams).toHaveLength(1);
    });

    it('rejects pointless or unauthorised moves', async () => {
      const v = await version();
      expect((await move(admin, 'approved', v)).status).toBe(400);
      expect((await move(editor, 'draft', v)).status).toBe(403);
      expect((await move(admin, 'in_review', v)).status).toBe(400);
      expect(
        (await other.post(`/api/diagrams/${id}/status`, { to: 'draft', version: v })).status,
      ).toBe(404);
    });

    it('sends an approved diagram back to draft when it is edited', async () => {
      const v = await version();
      const cur = (await admin.get(`/api/diagrams/${id}`)).body.diagram;
      const edit = await save(editor, id, { ...cur.model, description: 'changed' }, v);
      expect(edit.body.diagram.status).toBe('draft');
      expect(edit.body.diagram.approvedVersion).toBe(v);
    });

    it('lets an approver reopen an approved diagram and request changes in review', async () => {
      const v = await version();
      await move(editor, 'in_review', v);
      const changes = await move(admin, 'draft', v, 'Needs detail');
      expect(changes.body.diagram.status).toBe('draft');
      expect(changes.body.diagram.statusNote).toBe('Needs detail');
      await move(editor, 'in_review', v);
      await move(admin, 'approved', v);
      const reopened = await move(admin, 'draft', v, 'Reopened');
      expect(reopened.body.diagram.status).toBe('draft');
      const trail = await admin.get(`/api/diagrams/${id}/audit?action=diagram.status&limit=100`);
      expect(trail.body.entries.length).toBeGreaterThanOrEqual(6);
      expect(trail.body.entries[0].details.to).toBe('draft');
    });
  });
});
