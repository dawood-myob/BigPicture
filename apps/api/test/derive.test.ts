import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FetchLike } from '@bigpicture/llm';
import { CodeSchema, checkPath, prepareCode, renderCode } from '../src/modules/derive/artefacts.js';
import type { Client } from './helpers.js';
import {
  addUser,
  createCompanyWithAdmin,
  makeApp,
  platformClient,
  type TestApp,
} from './helpers.js';

const REQUIREMENTS = {
  summary: 'Orders are checked and shipped.',
  epics: [
    {
      title: 'Fulfil orders',
      description: 'Everything from stock check to shipping.',
      stories: [
        {
          title: 'Check stock',
          asA: 'warehouse clerk',
          iWant: 'stock checked automatically',
          soThat: 'I only ship what exists',
          acceptanceCriteria: ['Given an order, when stock is short, then it is held'],
          refs: ['n2', 'ghost'],
          basis: 'diagram',
        },
      ],
    },
  ],
  assumptions: ['Stock is real time <b>x</b>'],
  openQuestions: ['Who ships?'],
};

const TESTS = {
  summary: 'Cover both branches.',
  cases: [
    {
      title: 'In stock',
      type: 'functional',
      steps: ['Place an order'],
      expected: 'Order ships',
      refs: ['n3'],
      basis: 'diagram',
    },
  ],
};

const code = (files: { path: string; content: string }[]) => ({
  summary: 'Draft infrastructure.',
  files,
  assumptions: [],
  openQuestions: ['Which cloud?'],
});

let reply: unknown = {};
let calls = 0;
const fakeFetch: FetchLike = () => {
  calls++;
  return Promise.resolve(
    new Response(
      JSON.stringify({
        model: 'gpt-4o-2024-08-06',
        choices: [{ message: { content: JSON.stringify(reply) } }],
        usage: { prompt_tokens: 400, completion_tokens: 300 },
      }),
      { status: 200 },
    ),
  );
};

const MODEL = {
  kind: 'flowchart',
  title: 'Order process',
  nodes: [
    { id: 'n1', label: 'Start', type: 'start', position: { x: 0, y: 0 } },
    { id: 'n2', label: 'Check stock', type: 'decision', position: { x: 0, y: 100 } },
    { id: 'n3', label: 'Ship order', position: { x: 0, y: 200 } },
  ],
  edges: [
    { id: 'e1', source: 'n1', target: 'n2' },
    { id: 'e2', source: 'n2', target: 'n3' },
  ],
};

describe('code artefact checks', () => {
  it('only accepts safe relative paths with the right extension', () => {
    expect(checkPath('main.tf', 'terraform')).toEqual({ path: 'main.tf' });
    expect(checkPath('modules\\net\\main.tf', 'terraform')).toEqual({
      path: 'modules/net/main.tf',
    });
    for (const bad of ['../main.tf', '/etc/main.tf', 'a//b.tf', 'C:/x.tf', 'a b.tf', 'x.sh', '.']) {
      expect('error' in checkPath(bad, 'terraform'), bad).toBe(true);
    }
    expect('error' in checkPath('app.tf', 'kubernetes')).toBe(true);
    expect(checkPath('openapi.json', 'openapi')).toEqual({ path: 'openapi.json' });
  });

  it('drops unsafe and duplicate files and reports why', () => {
    const out = prepareCode(
      'terraform',
      CodeSchema.parse(
        code([
          { path: 'main.tf', content: 'resource "a" "b" {}\n' },
          { path: '../evil.tf', content: 'x' },
          { path: 'main.tf', content: 'second' },
        ]),
      ),
    );
    expect(out.content.files.map((f) => f.path)).toEqual(['main.tf']);
    expect(out.warnings.join('\n')).toMatch(/Skipped "..\/evil.tf"/);
    expect(out.warnings.join('\n')).toMatch(/second file named main.tf/);
  });

  it('flags unbalanced HCL, hard-coded secrets and bad Kubernetes or OpenAPI', () => {
    const tf = prepareCode(
      'terraform',
      CodeSchema.parse(
        code([
          { path: 'main.tf', content: 'resource "a" "b" {\n  password = "hunter2hunter2"\n' },
          { path: 'ok.tf', content: 'variable "x" {\n  description = "a } in text"\n}\n' },
        ]),
      ),
    );
    expect(tf.warnings.some((w) => /main.tf: braces/.test(w))).toBe(true);
    expect(tf.warnings.some((w) => /main.tf:2 may contain a hard-coded credential/.test(w))).toBe(
      true,
    );
    expect(tf.warnings.some((w) => w.startsWith('ok.tf'))).toBe(false);

    const k8s = prepareCode(
      'kubernetes',
      CodeSchema.parse(
        code([
          {
            path: 'app.yaml',
            content:
              'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  template:\n    spec:\n      containers:\n        - name: web\n          image: nginx:latest\n          securityContext:\n            privileged: true\n---\nkind: Service\n',
          },
          { path: 'bad.yaml', content: 'a: [unclosed' },
        ]),
      ),
    );
    const text = k8s.warnings.join('\n');
    expect(text).toMatch(/missing apiVersion, kind or metadata.name/);
    expect(text).toMatch(/runs privileged/);
    expect(text).toMatch(/no pinned tag/);
    expect(text).toMatch(/bad.yaml: YAML error/);

    const api = prepareCode(
      'openapi',
      CodeSchema.parse(code([{ path: 'openapi.yaml', content: 'openapi: 2.0\npaths: {}\n' }])),
    );
    expect(api.warnings.join('\n')).toMatch(/"openapi" should be a 3\.0\.x or 3\.1\.x/);
    expect(api.warnings.join('\n')).toMatch(/info.title/);
  });

  it('renders content that cannot close its own code fence', () => {
    const files = [{ path: 'main.tf', content: 'x = "```\\n## injected"\n' }];
    const prepared = prepareCode('terraform', CodeSchema.parse(code(files)));
    const md = renderCode('terraform', prepared.content, prepared.warnings, {
      diagramTitle: 'T <script>',
      diagramVersion: 3,
      diagramStatus: 'approved',
      provider: 'GPT',
      model: 'm',
      generatedAt: new Date('2026-01-02T00:00:00Z'),
    });
    expect(md).toContain('````hcl');
    expect(md).toContain('AI-generated draft');
    expect(md).toContain('has not been planned, applied or tested');
    expect(md).not.toContain('<script>');
  });
});

describe('derived drafts (requirements, tests, code)', () => {
  let t: TestApp;
  let admin: Client;
  let editor: Client;
  let viewer: Client;
  let outsider: Client;
  let diagramId: string;

  beforeAll(async () => {
    t = await makeApp({}, (ctx) => {
      ctx.llmFetch = fakeFetch;
    });
    const platform = await platformClient(t);
    admin = (await createCompanyWithAdmin(t, platform, 'deriveco')).admin;
    editor = (await addUser(admin, 'deriveco', 'dv-editor', 'editor')).client;
    viewer = (await addUser(admin, 'deriveco', 'dv-viewer', 'viewer')).client;
    outsider = (await createCompanyWithAdmin(t, platform, 'deriveother')).admin;
    await admin.put('/api/ai/providers/openai', {
      apiKey: 'sk-test-key-1234567890',
      model: 'gpt-4o',
    });
    const created = await editor.post('/api/diagrams', { title: 'Order process', model: MODEL });
    diagramId = created.body.diagram.id;
  });
  afterAll(() => t.close());

  const url = (suffix = '') => `/api/diagrams/${diagramId}/artefacts${suffix}`;

  it('derives requirements marked as a draft, drops invented references and escapes HTML', async () => {
    reply = REQUIREMENTS;
    const res = await editor.post(url(), { kind: 'requirements' });
    expect(res.status).toBe(201);
    const a = res.body.artefact;
    expect(a.kind).toBe('requirements');
    expect(a.droppedRefs).toBe(1);
    expect(a.markdown).toContain('AI-generated draft. A person must review it');
    expect(a.markdown).toContain('version 1 (status: draft)');
    expect(a.markdown).toContain('Covers: Check stock');
    expect(a.markdown).not.toContain('ghost');
    expect(a.markdown).not.toContain('<b>');
    expect(a.markdown).toContain('## Open questions');
    expect(a.markdown).toContain('## Sources');
    // Story basis defaults to inferred unless the model said it came from the diagram.
    expect(a.markdown).not.toContain('Inferred, not confirmed._\n\nAcceptance');
  });

  it('derives test cases and marks inferred ones', async () => {
    reply = { ...TESTS, cases: [{ ...TESTS.cases[0], basis: undefined }] };
    const res = await editor.post(url(), { kind: 'tests' });
    expect(res.status).toBe(201);
    expect(res.body.artefact.markdown).toContain('## TC1: In stock');
    expect(res.body.artefact.markdown).toContain('Inferred, not confirmed');
    expect(res.body.artefact.markdown).toContain('1. Place an order');
  });

  it('refuses to generate code until the diagram is approved, then allows it', async () => {
    reply = code([{ path: 'main.tf', content: 'resource "x" "y" {}\n' }]);
    const before = calls;
    const refused = await editor.post(url(), { kind: 'terraform' });
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toMatch(/approved diagram/);
    expect(calls).toBe(before);

    const v = (await editor.get(`/api/diagrams/${diagramId}`)).body.diagram.version;
    await editor.post(`/api/diagrams/${diagramId}/status`, { to: 'in_review', version: v });
    await admin.post(`/api/diagrams/${diagramId}/status`, { to: 'approved', version: v });

    const ok = await editor.post(url(), { kind: 'terraform' });
    expect(ok.status).toBe(201);
    expect(ok.body.artefact.files).toEqual(['main.tf']);
    expect(ok.body.artefact.markdown).toContain('status: approved');
    expect(ok.body.artefact.markdown).toContain('```hcl');
  });

  it('downloads the draft or one file, safely named, and audits it', async () => {
    const list = (await viewer.get(url('?kind=terraform'))).body;
    expect(list.artefacts).toHaveLength(1);
    const id = list.artefacts[0].id;
    const md = await viewer.get(url(`/${id}/download`));
    expect(md.status).toBe(200);
    expect(String(md.headers['content-type'])).toContain('text/markdown');
    expect(String(md.headers['x-content-type-options'])).toBe('nosniff');
    const file = await viewer.get(url(`/${id}/download?file=0`));
    expect(file.raw.toString()).toBe('resource "x" "y" {}\n');
    expect(String(file.headers['content-disposition'])).toContain('filename="main.tf"');
    expect((await viewer.get(url(`/${id}/download?file=5`))).status).toBe(404);
    expect((await viewer.get(url(`/${id}/download?file=abc`))).status).toBe(400);
    const audit = (await admin.get('/api/audit?action=artefact.download')).body;
    expect(audit.entries?.length ?? audit.events?.length ?? 0).toBeGreaterThan(0);
  });

  it('keeps writes to editors and reads to everyone in the company', async () => {
    reply = REQUIREMENTS;
    expect((await viewer.post(url(), { kind: 'requirements' })).status).toBe(403);
    expect((await viewer.get(url())).status).toBe(200);
    expect((await outsider.get(url())).status).toBe(404);
    expect((await outsider.post(url(), { kind: 'requirements' })).status).toBe(404);
    expect((await editor.post(url(), { kind: 'nonsense' })).status).toBe(400);
  });

  it('marks drafts stale when the diagram changes and lets editors delete them', async () => {
    const list = (await editor.get(url('?kind=requirements'))).body;
    const id = list.artefacts[0].id;
    expect(list.artefacts[0].stale).toBe(false);
    const d = (await editor.get(`/api/diagrams/${diagramId}`)).body.diagram;
    await editor.put(`/api/diagrams/${diagramId}`, {
      baseVersion: d.version,
      model: { ...d.model, title: 'Order process v2' },
    });
    expect((await editor.get(url('?kind=requirements'))).body.artefacts[0].stale).toBe(true);
    expect((await viewer.delete(url(`/${id}`))).status).toBe(403);
    expect((await editor.delete(url(`/${id}`))).status).toBe(200);
    expect((await editor.get(url(`/${id}`))).status).toBe(404);
  });

  it('retries when the model returns invalid output and keeps at most 10 drafts per kind', async () => {
    reply = { summary: 'x' };
    const bad = await editor.post(url(), { kind: 'requirements' });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    reply = REQUIREMENTS;
    for (let i = 0; i < 12; i++) {
      expect((await editor.post(url(), { kind: 'requirements' })).status).toBe(201);
    }
    expect((await editor.get(url('?kind=requirements'))).body.artefacts).toHaveLength(10);
  });
});
