/* eslint-disable @typescript-eslint/no-explicit-any -- JSON response bodies in tests are intentionally loosely typed */
import type { AddressInfo } from 'node:net';
import { readDiagram, writeDiagram, Y } from '@bigpicture/collab';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from './helpers.js';
import {
  addUser,
  createCompanyWithAdmin,
  makeApp,
  platformClient,
  type TestApp,
} from './helpers.js';

const MESSAGE_SYNC = 0;
const REMOTE = 'remote';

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

/** A minimal y-websocket client, enough to speak the sync protocol against the live hub. */
class LiveClient {
  readonly doc = new Y.Doc();
  closed: { code: number; reason: string } | null = null;
  private synced: Promise<void>;

  private constructor(private readonly ws: WebSocket) {
    let markSynced: () => void = () => undefined;
    this.synced = new Promise((resolve) => (markSynced = resolve));
    ws.binaryType = 'nodebuffer';
    ws.on('message', (data: Buffer) => {
      const decoder = decoding.createDecoder(new Uint8Array(data));
      if (decoding.readVarUint(decoder) !== MESSAGE_SYNC) return;
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, MESSAGE_SYNC);
      const type = syncProtocol.readSyncMessage(decoder, reply, this.doc, REMOTE);
      if (encoding.length(reply) > 1) ws.send(encoding.toUint8Array(reply));
      if (type === syncProtocol.messageYjsSyncStep2) markSynced();
    });
    ws.on('close', (code, reason) => {
      this.closed = { code, reason: reason.toString() };
    });
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === REMOTE || ws.readyState !== ws.OPEN) return;
      const message = encoding.createEncoder();
      encoding.writeVarUint(message, MESSAGE_SYNC);
      syncProtocol.writeUpdate(message, update);
      ws.send(encoding.toUint8Array(message));
    });
  }

  static async open(
    baseUrl: string,
    diagramId: string,
    cookie: string,
    headers: Record<string, string> = {},
  ): Promise<LiveClient> {
    const ws = new WebSocket(`${baseUrl.replace('http', 'ws')}/api/diagrams/${diagramId}/live`, {
      headers: { cookie, ...headers },
    });
    const client = new LiveClient(ws);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
      ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    });
    // Ask for the state, like a y-websocket provider does after connecting.
    const hello = encoding.createEncoder();
    encoding.writeVarUint(hello, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(hello, client.doc);
    ws.send(encoding.toUint8Array(hello));
    await client.synced;
    return client;
  }

  edit(change: (draft: ReturnType<typeof readDiagram>) => ReturnType<typeof readDiagram>): void {
    writeDiagram(this.doc, change(readDiagram(this.doc)), 'local');
  }

  read() {
    return readDiagram(this.doc);
  }

  async close(): Promise<void> {
    if (this.ws.readyState === this.ws.CLOSED) return;
    await new Promise<void>((resolve) => {
      this.ws.once('close', () => resolve());
      this.ws.close();
    });
  }
}

const until = async (check: () => boolean | Promise<boolean>, what: string, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for ${what}`);
};

describe('live collaboration', () => {
  let t: TestApp;
  let base: string;
  let admin: Client;
  let editor: Client;
  let viewer: Client;
  let other: Client;
  let id: string;

  const stored = async () => (await admin.get(`/api/diagrams/${id}`)).body.diagram;

  beforeAll(async () => {
    t = await makeApp();
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    base = `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`;
    const platform = await platformClient(t);
    admin = (await createCompanyWithAdmin(t, platform, 'live')).admin;
    editor = (await addUser(admin, 'live', 'live-editor', 'editor')).client;
    viewer = (await addUser(admin, 'live', 'live-viewer', 'viewer')).client;
    other = (await createCompanyWithAdmin(t, platform, 'live-other')).admin;
    const created = await editor.post('/api/diagrams', {
      title: 'Live flow',
      model: model('Live flow', ['Start', 'Work', 'Done']),
    });
    expect(created.status).toBe(201);
    id = created.body.diagram.id;
  });
  afterAll(() => t.close());

  it('refuses people who are not signed in, not allowed or from another site', async () => {
    await expect(LiveClient.open(base, id, '')).rejects.toThrow('HTTP 401');
    await expect(LiveClient.open(base, id, other.cookie)).rejects.toThrow('HTTP 404');
    await expect(
      LiveClient.open(base, id, editor.cookie, { origin: 'https://evil.example' }),
    ).rejects.toThrow('HTTP 403');
    await expect(
      LiveClient.open(base, '00000000-0000-0000-0000-000000000000', editor.cookie),
    ).rejects.toThrow('HTTP 404');
  });

  it('syncs edits between people and stores them as a new version', async () => {
    const before = await stored();
    const a = await LiveClient.open(base, id, editor.cookie);
    const b = await LiveClient.open(base, id, admin.cookie);
    expect(a.read().nodes.map((n) => n.label)).toEqual(['Start', 'Work', 'Done']);

    a.edit((d) => ({
      ...d,
      nodes: [
        ...d.nodes,
        {
          id: 'n4',
          label: 'Review',
          type: 'process',
          position: { x: 200, y: 0 },
          confidence: 1,
          source: 'user' as const,
        },
      ],
    }));
    await until(() => b.read().nodes.length === 4, 'edit to reach the second person');

    // The second person edits the same diagram at the same time without losing the first edit.
    b.edit((d) => ({
      ...d,
      nodes: d.nodes.map((n) => (n.id === 'n1' ? { ...n, label: 'Begin' } : n)),
    }));
    await until(() => a.read().nodes.some((n) => n.label === 'Begin'), 'second edit to arrive');
    expect(a.read().nodes.some((n) => n.id === 'n4')).toBe(true);

    await a.close();
    await b.close();
    await until(async () => (await stored()).version > before.version, 'edits to be stored');
    const after = await stored();
    expect(after.model.nodes.map((n: any) => n.label).sort()).toEqual(
      ['Begin', 'Done', 'Review', 'Work'].sort(),
    );
    const audit = await admin.get(`/api/diagrams/${id}/audit`);
    expect(audit.body.entries.length).toBeGreaterThan(1);
  });

  it('rejects normal saves while somebody is editing live', async () => {
    const current = await stored();
    const a = await LiveClient.open(base, id, editor.cookie);
    const res = await editor.put(`/api/diagrams/${id}`, {
      model: current.model,
      baseVersion: current.version,
    });
    expect(res.status).toBe(409);
    expect(res.body.error?.code ?? res.body.code).toBe('live_session');
    await a.close();
    await until(async () => {
      const ok = await editor.put(`/api/diagrams/${id}`, {
        model: current.model,
        baseVersion: (await stored()).version,
      });
      return ok.status === 200;
    }, 'live session to end');
  });

  it('lets viewers watch but ignores their changes', async () => {
    const before = await stored();
    const v = await LiveClient.open(base, id, viewer.cookie);
    const a = await LiveClient.open(base, id, editor.cookie);
    v.edit((d) => ({ ...d, title: 'Hacked by viewer' }));
    a.edit((d) => ({ ...d, description: 'Written by editor' }));
    await until(() => v.read().description === 'Written by editor', 'viewer to see the edit');
    expect(a.read().title).toBe(before.model.title);
    await a.close();
    await v.close();
    await until(async () => (await stored()).model.description === 'Written by editor', 'save');
    expect((await stored()).model.title).toBe(before.model.title);
  });

  it('reverts invalid data and disconnects the sender', async () => {
    const good = (await stored()).model;
    const a = await LiveClient.open(base, id, editor.cookie);
    const b = await LiveClient.open(base, id, admin.cookie);
    // A label longer than the schema allows is not a valid diagram.
    a.edit((d) => ({
      ...d,
      nodes: [
        ...d.nodes,
        { id: 'bad', label: 'x'.repeat(600), type: 'process', position: { x: 0, y: 0 } } as never,
      ],
    }));
    await until(() => a.closed !== null, 'the sender to be disconnected');
    expect(a.closed?.code).toBe(1008);
    await until(
      () => !b.read().nodes.some((n) => n.id === 'bad'),
      'the invalid node to be removed for everyone',
    );
    await b.close();
    await new Promise((r) => setTimeout(r, 200));
    expect((await stored()).model.nodes.length).toBe(good.nodes.length);
  });

  it('pushes a restored version into open sessions', async () => {
    const versions = await admin.get(`/api/diagrams/${id}/versions`);
    const first = versions.body.versions.find((v: any) => v.version === 1);
    expect(first).toBeTruthy();
    const a = await LiveClient.open(base, id, editor.cookie);
    const res = await admin.post(`/api/diagrams/${id}/versions/1/restore`);
    expect(res.status).toBe(200);
    await until(
      () =>
        a
          .read()
          .nodes.map((n) => n.label)
          .join() === 'Start,Work,Done',
      'restored diagram to arrive',
    );
    await a.close();
  });

  it('flushes pending edits when the server shuts down', async () => {
    const a = await LiveClient.open(base, id, editor.cookie);
    a.edit((d) => ({ ...d, description: 'Saved on shutdown' }));
    await new Promise((r) => setTimeout(r, 200));
    await t.ctx.live?.close();
    expect((await stored()).model.description).toBe('Saved on shutdown');
  });
});
