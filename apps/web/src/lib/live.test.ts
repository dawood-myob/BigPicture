import { createDiagramDoc, readDiagram, writeDiagram, Y } from '@bigpicture/collab';
import { addNode, emptyDiagram, type Diagram } from '@bigpicture/diagram-model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LiveSession,
  colorFor,
  type AwarenessLike,
  type TransportEvents,
  type TransportFactory,
} from './live';

class FakeAwareness implements AwarenessLike {
  clientID = Math.floor(Math.random() * 1e6);
  states = new Map<number, Record<string, unknown>>();
  private handlers = new Set<() => void>();
  getStates = () => this.states;
  setLocalStateField(field: string, value: unknown) {
    this.states.set(this.clientID, { ...this.states.get(this.clientID), [field]: value });
    this.fire();
  }
  on(_event: 'change', handler: () => void) {
    this.handlers.add(handler);
  }
  off(_event: 'change', handler: () => void) {
    this.handlers.delete(handler);
  }
  fire() {
    for (const h of this.handlers) h();
  }
}

const REMOTE = 'remote';

/** An in-memory stand-in for the server: one shared document that connections mirror. */
function fakeServer(initial: Diagram) {
  const server = createDiagramDoc(initial);
  const connections: { events: TransportEvents; awareness: FakeAwareness; doc: Y.Doc }[] = [];
  let refuse = false;
  const factory: TransportFactory = (doc, events) => {
    const awareness = new FakeAwareness();
    const conn = { events, awareness, doc };
    connections.push(conn);
    if (!refuse) {
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(server), REMOTE);
      doc.on('update', (u: Uint8Array, origin: unknown) => {
        if (origin !== REMOTE) Y.applyUpdate(server, u, REMOTE);
      });
      server.on('update', (u: Uint8Array, origin: unknown) => {
        if (origin !== conn) Y.applyUpdate(doc, u, REMOTE);
      });
      queueMicrotask(() => events.onSynced());
    }
    return { awareness, destroy: () => undefined };
  };
  return {
    server,
    connections,
    factory,
    refuse: (v: boolean) => (refuse = v),
    stored: () => readDiagram(server),
  };
}

const base = (): Diagram => emptyDiagram('Live', 'flowchart');
const withNodes = (): Diagram => {
  let d = base();
  d = addNode(d, { id: 'a', label: 'A', type: 'process', position: { x: 0, y: 0 } });
  return d;
};
const flush = () => new Promise<void>((r) => queueMicrotask(r));

describe('LiveSession', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('starts connecting, goes live after the first sync and exposes the diagram', async () => {
    const srv = fakeServer(withNodes());
    const s = new LiveSession({ userName: 'Ann', canWrite: true, factory: srv.factory });
    s.start();
    expect(s.getSnapshot().status).toBe('connecting');
    expect(s.getSnapshot().diagram).toBeNull();
    await flush();
    expect(s.getSnapshot().status).toBe('live');
    expect(s.getSnapshot().diagram?.nodes.map((n) => n.id)).toEqual(['a']);
    s.destroy();
  });

  it('writes changes to the shared document and notifies subscribers', async () => {
    const srv = fakeServer(withNodes());
    const s = new LiveSession({ userName: 'Ann', canWrite: true, factory: srv.factory });
    const seen = vi.fn();
    s.subscribe(seen);
    s.start();
    await flush();
    const wrote = s.write((d) =>
      addNode(d, { id: 'b', label: 'B', type: 'process', position: { x: 5, y: 5 } }),
    );
    expect(wrote).toBe(true);
    expect(srv.stored().nodes.map((n) => n.id)).toEqual(['a', 'b']);
    expect(s.getSnapshot().diagram?.nodes).toHaveLength(2);
    expect(seen).toHaveBeenCalled();
    expect(s.write((d) => d)).toBe(false);
    s.destroy();
  });

  it('refuses writes for read-only people', async () => {
    const srv = fakeServer(withNodes());
    const s = new LiveSession({ userName: 'Vic', canWrite: false, factory: srv.factory });
    s.start();
    await flush();
    expect(s.getSnapshot().status).toBe('live');
    expect(s.write((d) => ({ ...d, title: 'x' }))).toBe(false);
    expect(srv.stored().title).toBe('Live');
    s.destroy();
  });

  it('undo only reverts my own changes, not what others did meanwhile', async () => {
    const srv = fakeServer(withNodes());
    const s = new LiveSession({ userName: 'Ann', canWrite: true, factory: srv.factory });
    s.start();
    await flush();
    s.write((d) =>
      addNode(d, { id: 'mine', label: 'M', type: 'process', position: { x: 1, y: 1 } }),
    );
    expect(s.getSnapshot().canUndo).toBe(true);
    // Somebody else adds a node after mine.
    Y.applyUpdate(
      srv.connections[0]!.doc,
      (() => {
        const other = new Y.Doc();
        Y.applyUpdate(other, Y.encodeStateAsUpdate(srv.server));
        writeDiagram(
          other,
          addNode(readDiagram(other), {
            id: 'theirs',
            label: 'T',
            type: 'process',
            position: { x: 9, y: 9 },
          }),
        );
        return Y.encodeStateAsUpdate(other);
      })(),
      REMOTE,
    );
    expect(
      s
        .getSnapshot()
        .diagram?.nodes.map((n) => n.id)
        .sort(),
    ).toEqual(['a', 'mine', 'theirs']);
    s.undo();
    expect(
      s
        .getSnapshot()
        .diagram?.nodes.map((n) => n.id)
        .sort(),
    ).toEqual(['a', 'theirs']);
    expect(s.getSnapshot().canRedo).toBe(true);
    s.redo();
    expect(
      s
        .getSnapshot()
        .diagram?.nodes.map((n) => n.id)
        .sort(),
    ).toEqual(['a', 'mine', 'theirs']);
    s.destroy();
  });

  it('lists other people but not myself', async () => {
    const srv = fakeServer(withNodes());
    const s = new LiveSession({ userName: 'Ann', canWrite: true, factory: srv.factory });
    s.start();
    await flush();
    const aw = srv.connections[0]!.awareness;
    aw.states.set(7, { user: { name: 'Bob', color: '#000' } });
    aw.states.set(8, { cursor: 1 });
    aw.fire();
    expect(s.getSnapshot().peers).toEqual([{ id: 7, name: 'Bob', color: '#000' }]);
    s.destroy();
  });

  it('reconnects with a fresh document and keeps showing the last diagram meanwhile', async () => {
    const srv = fakeServer(withNodes());
    const s = new LiveSession({ userName: 'Ann', canWrite: true, factory: srv.factory });
    s.start();
    await flush();
    srv.connections[0]!.events.onClosed(1006);
    expect(s.getSnapshot().status).toBe('reconnecting');
    expect(s.getSnapshot().diagram?.nodes).toHaveLength(1);
    expect(s.write((d) => ({ ...d, title: 'offline' }))).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(srv.connections).toHaveLength(2);
    expect(srv.connections[1]!.doc).not.toBe(srv.connections[0]!.doc);
    expect(s.getSnapshot().status).toBe('live');
    s.destroy();
  });

  it('gives up when the first connections keep failing, so the editor can fall back', async () => {
    const srv = fakeServer(withNodes());
    srv.refuse(true);
    const s = new LiveSession({ userName: 'Ann', canWrite: true, factory: srv.factory });
    s.start();
    for (let i = 0; i < 5 && s.getSnapshot().status !== 'unavailable'; i++) {
      srv.connections.at(-1)!.events.onClosed(1006);
      await vi.advanceTimersByTimeAsync(5000);
    }
    expect(s.getSnapshot().status).toBe('unavailable');
    expect(srv.connections).toHaveLength(3);
    s.destroy();
  });

  it('stops for good when the session ended or the diagram was deleted', async () => {
    const srv = fakeServer(withNodes());
    const s = new LiveSession({ userName: 'Ann', canWrite: true, factory: srv.factory });
    s.start();
    await flush();
    srv.connections[0]!.events.onClosed(4404);
    expect(s.getSnapshot().status).toBe('ended');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(srv.connections).toHaveLength(1);
    s.destroy();
  });

  it('gives the same colour to the same name', () => {
    expect(colorFor('Ann')).toBe(colorFor('Ann'));
    expect(colorFor('Ann')).toMatch(/^#[0-9a-f]{6}$/);
  });
});
