// End-to-end smoke test against a running BigPicture instance (for example `docker compose up`).
// A fake OpenAI-compatible server returns a recorded response, so no real AI key is needed.
//
//   node scripts/smoke.mjs                       # BASE_URL defaults to http://localhost:3000
//   BASE_URL=http://localhost:3100 FAKE_LLM_URL=http://host.docker.internal:4010 node scripts/smoke.mjs
//
// The instance needs AI_ALLOW_PRIVATE_ENDPOINTS=true so it may call the fake server.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const FAKE_PORT = Number(process.env.FAKE_LLM_PORT ?? 4010);
const FAKE_URL = process.env.FAKE_LLM_URL ?? `http://host.docker.internal:${FAKE_PORT}`;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'Local-Dev-Pass-4321';
const fixture = readFileSync(
  new URL('../apps/api/test/fixtures/login-flow.response.json', import.meta.url),
  'utf8',
);
const png = readFileSync(new URL('../samples/sketches/login-flow.png', import.meta.url));

const fake = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        model: 'gpt-4o-mini',
        choices: [{ message: { content: fixture } }],
        usage: { prompt_tokens: 900, completion_tokens: 250 },
      }),
    );
  });
});
await new Promise((resolve) => fake.listen(FAKE_PORT, '0.0.0.0', resolve));

class Session {
  cookie = '';
  async call(method, path, body, headers = {}) {
    const res = await fetch(BASE + path, {
      method,
      headers: {
        'x-requested-with': 'bigpicture',
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...(body !== undefined && !Buffer.isBuffer(body)
          ? { 'content-type': 'application/json' }
          : {}),
        ...headers,
      },
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, body: json };
  }
}

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  if (!ok) failures++;
}

try {
  const slug = `smoke${Date.now().toString(36)}`;
  const platform = new Session();
  // A previous run on the same database already changed the password, so try that too.
  let login = await platform.call('POST', '/api/auth/login', {
    username: 'admin',
    password: ADMIN_PASSWORD,
  });
  if (login.status !== 200) {
    login = await platform.call('POST', '/api/auth/login', {
      username: 'admin',
      password: 'Platform-Changed-456',
    });
  }
  check('platform admin signs in', login.status === 200, JSON.stringify(login.body));
  if (login.body?.user?.mustChangePassword) {
    await platform.call('POST', '/api/auth/change-password', {
      currentPassword: ADMIN_PASSWORD,
      newPassword: 'Platform-Changed-456',
    });
  }
  const company = await platform.call('POST', '/api/platform/companies', {
    name: `Smoke ${slug}`,
    slug,
    adminUsername: `${slug}-owner`,
    adminPassword: 'Smoke-Pass-12345',
  });
  check('company created', company.status === 201, JSON.stringify(company.body));

  const admin = new Session();
  await admin.call('POST', '/api/auth/login', {
    company: slug,
    username: `${slug}-owner`,
    password: 'Smoke-Pass-12345',
  });
  await admin.call('POST', '/api/auth/change-password', {
    currentPassword: 'Smoke-Pass-12345',
    newPassword: 'Smoke-Pass-12345-x',
  });

  const provider = await admin.call('PUT', '/api/ai/providers/openai', {
    apiKey: 'sk-smoke-test-key-123456',
    model: 'gpt-4o-mini',
    endpoint: FAKE_URL,
  });
  check('AI provider saved', provider.status === 200, JSON.stringify(provider.body));
  const tested = await admin.call('POST', '/api/ai/providers/openai/test', {});
  check('AI connection test passes', tested.body?.ok === true, JSON.stringify(tested.body));

  const up = await admin.call('POST', '/api/sketches?title=Smoke%20login', png, {
    'content-type': 'image/png',
  });
  check('sketch accepted', up.status === 202, JSON.stringify(up.body));
  const id = up.body.sketch?.id;

  let sketch;
  for (let i = 0; i < 60; i++) {
    sketch = (await admin.call('GET', `/api/sketches/${id}`)).body.sketch;
    if (sketch && !['queued', 'processing'].includes(sketch.status)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  check('sketch reaches review', sketch?.status === 'review', JSON.stringify(sketch));

  const diagram = sketch?.result?.diagram;
  check(
    'diagram has nodes and open questions',
    diagram?.nodes?.length === 5 && diagram.ambiguities.some((a) => !a.resolved),
  );
  const blocked = await admin.call('POST', `/api/sketches/${id}/confirm`, { model: diagram });
  check(
    'confirm is blocked while questions are open',
    blocked.status === 422,
    String(blocked.status),
  );

  const resolved = {
    ...diagram,
    ambiguities: diagram.ambiguities.map((a) => ({ ...a, resolved: true, resolution: 'ok' })),
  };
  const created = await admin.call('POST', `/api/sketches/${id}/confirm`, { model: resolved });
  check('diagram created from sketch', created.status === 201, JSON.stringify(created.body));

  const image = await fetch(`${BASE}/api/sketches/${id}/image`, {
    headers: { cookie: admin.cookie },
  });
  const bytes = Buffer.from(await image.arrayBuffer());
  check('image served from object storage', image.status === 200 && bytes.equals(png));

  const list = await admin.call('GET', '/api/diagrams');
  check(
    'diagram is listed',
    list.body.diagrams?.some((d) => d.id === created.body.diagram?.id),
  );

  const diagramId = created.body.diagram?.id;
  const pdf = await fetch(`${BASE}/api/diagrams/${diagramId}/export?format=pdf`, {
    headers: { cookie: admin.cookie },
  });
  const pdfBytes = Buffer.from(await pdf.arrayBuffer());
  check(
    'PDF export works from the built image',
    pdf.status === 200 && pdfBytes.subarray(0, 5).toString() === '%PDF-',
    String(pdf.status),
  );
  const svg = await admin.call('GET', `/api/diagrams/${diagramId}/export?format=svg`);
  check('SVG export works', svg.status === 200 && String(svg.body).startsWith('<svg'));
  const imported = await admin.call('POST', '/api/diagrams/import', {
    format: 'mermaid',
    content: 'flowchart TD\n  A[Start] --> B{Ok?}\n  B -->|yes| C[Done]',
  });
  check('Mermaid import creates a diagram', imported.status === 201, JSON.stringify(imported.body));
  const converted = await admin.call('POST', `/api/diagrams/${diagramId}/transform`, {
    target: 'bpmn',
  });
  check(
    'conversion returns an unsaved proposal',
    converted.status === 200 && converted.body.proposal?.diagram?.kind === 'bpmn',
    JSON.stringify(converted.body).slice(0, 200),
  );

  // Phase 6: repository, review workflow and live collaboration
  const tagged = await admin.call('PUT', `/api/diagrams/${diagramId}/tags`, {
    tags: ['Smoke', 'Login'],
  });
  check('tags saved', tagged.status === 200, JSON.stringify(tagged.body));
  const named = await admin.call('POST', `/api/diagrams/${diagramId}/versions`, {
    label: 'Smoke baseline',
  });
  check('named version saved', named.status === 201, JSON.stringify(named.body));
  const versions = await admin.call('GET', `/api/diagrams/${diagramId}/versions`);
  check(
    'version history lists it',
    versions.body.versions?.some((v) => v.label === 'Smoke baseline'),
  );
  const found = await admin.call('GET', '/api/diagrams?q=smok&tag=login');
  check(
    'search finds the tagged diagram',
    found.body.diagrams?.some((d) => d.id === diagramId),
    JSON.stringify(found.body).slice(0, 200),
  );
  const current = (await admin.call('GET', `/api/diagrams/${diagramId}`)).body.diagram;
  const review = await admin.call('POST', `/api/diagrams/${diagramId}/status`, {
    to: 'in_review',
    version: current.version,
  });
  check(
    'sent for review',
    review.status === 200 && review.body.diagram?.status === 'in_review',
    JSON.stringify(review.body),
  );
  const comment = await admin.call('POST', `/api/diagrams/${diagramId}/comments`, {
    body: 'Looks right to me',
  });
  check('comment added', comment.status === 201, JSON.stringify(comment.body));
  const audit = await admin.call('GET', `/api/diagrams/${diagramId}/audit`);
  check('audit trail has entries', audit.body.entries?.length > 0);

  // Phase 7: API tokens, OpenAPI, share links, webhooks
  const spec = await fetch(`${BASE}/api/openapi.json`);
  const specJson = await spec.json();
  check(
    'OpenAPI document is served',
    spec.status === 200 && specJson.openapi?.startsWith('3.') && specJson.paths?.['/api/diagrams'],
  );
  const tokenRes = await admin.call('POST', '/api/tokens', {
    name: 'Smoke token',
    scopes: ['diagrams.read'],
    expiresInDays: 1,
  });
  const secret = tokenRes.body.token?.secret;
  check('API token created', tokenRes.status === 201 && /^bpt_/.test(secret ?? ''));
  const bearer = (path, method = 'GET', body) =>
    fetch(BASE + path, {
      method,
      headers: {
        authorization: `Bearer ${secret}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  check('token can read diagrams', (await bearer('/api/diagrams')).status === 200);
  check(
    'token without write scope cannot create',
    (await bearer('/api/diagrams', 'POST', { title: 'x' })).status === 403,
  );
  check('token cannot manage tokens', (await bearer('/api/tokens')).status === 403);

  const link = await admin.call('POST', `/api/diagrams/${diagramId}/shares`, {
    access: 'public',
    expiresInDays: 1,
  });
  const shareToken = link.body.share?.token;
  check(
    'share link created',
    link.status === 201 && Boolean(shareToken),
    JSON.stringify(link.body),
  );
  const anon = new Session();
  const opened = await anon.call('POST', `/api/share/${shareToken}/open`, {});
  check(
    'share link opens without signing in',
    opened.status === 200 && opened.body.diagram?.model?.nodes?.length > 0,
    JSON.stringify(opened.body).slice(0, 200),
  );
  const embed = await fetch(`${BASE}/embed/${shareToken}`);
  check(
    'embed page may be framed',
    !/frame-ancestors 'none'/.test(embed.headers.get('content-security-policy') ?? ''),
  );
  await admin.call('DELETE', `/api/diagrams/${diagramId}/shares/${link.body.share?.id}`);
  check(
    'revoked share link stops working',
    (await anon.call('POST', `/api/share/${shareToken}/open`, {})).status === 404,
  );

  const hook = await admin.call('POST', '/api/integrations', {
    kind: 'webhook',
    name: 'Smoke hook',
    config: { url: FAKE_URL },
    events: ['diagram.created'],
  });
  check('webhook added', hook.status === 201 && /^whsec_/.test(hook.body.secret ?? ''));
  const ping = await admin.call('POST', `/api/integrations/${hook.body.integration?.id}/test`);
  check('webhook ping delivered', ping.body.result?.ok === true, JSON.stringify(ping.body));
  await admin.call('DELETE', `/api/integrations/${hook.body.integration?.id}`);

  // Phase 8: the approval gate for code drafts and the knowledge map
  const gated = await admin.call('POST', `/api/diagrams/${diagramId}/artefacts`, {
    kind: 'terraform',
  });
  check(
    'code drafts are refused until the diagram is approved',
    gated.status === 409,
    JSON.stringify(gated.body),
  );
  const drafts = await admin.call('GET', `/api/diagrams/${diagramId}/artefacts`);
  check('draft list is available', drafts.status === 200 && Array.isArray(drafts.body.artefacts));
  const graph = await admin.call('GET', '/api/knowledge/graph');
  check(
    'knowledge map is available',
    graph.status === 200 && Array.isArray(graph.body.graph?.entities),
    JSON.stringify(graph.body).slice(0, 200),
  );

  const wsUrl = `${BASE.replace(/^http/, 'ws')}/api/diagrams/${diagramId}/live`;
  const origin = new URL(BASE).origin;
  const signedOut = await new Promise((resolve) => {
    const socket = new WebSocket(wsUrl, { headers: { origin } });
    socket.onopen = () => {
      socket.close();
      resolve('opened');
    };
    socket.onerror = () => resolve('rejected');
  });
  check('live socket refuses an anonymous connection', signedOut === 'rejected', signedOut);
  const liveHello = await new Promise((resolve) => {
    const socket = new WebSocket(wsUrl, { headers: { origin, cookie: admin.cookie } });
    socket.binaryType = 'arraybuffer';
    const timer = setTimeout(() => {
      socket.close();
      resolve('timeout');
    }, 5000);
    socket.onmessage = () => {
      clearTimeout(timer);
      socket.close();
      resolve('synced');
    };
    socket.onerror = () => {
      clearTimeout(timer);
      resolve('error');
    };
  });
  check('live socket syncs for a signed-in user', liveHello === 'synced', liveHello);
} finally {
  fake.close();
}

console.log(failures === 0 ? '\nSmoke test passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
