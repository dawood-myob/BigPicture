import { readDiagram, trackedTypes, writeDiagram, Y } from '@bigpicture/collab';
import type { Diagram } from '@bigpicture/diagram-model';
import { WebsocketProvider } from 'y-websocket';

export type LiveStatus = 'connecting' | 'live' | 'reconnecting' | 'unavailable' | 'ended';

export interface Peer {
  id: number;
  name: string;
  color: string;
}

export interface LiveSnapshot {
  status: LiveStatus;
  /** Null until the first sync; kept (frozen) while reconnecting. */
  diagram: Diagram | null;
  peers: Peer[];
  canUndo: boolean;
  canRedo: boolean;
}

export interface AwarenessLike {
  clientID: number;
  getStates(): Map<number, Record<string, unknown>>;
  setLocalStateField(field: string, value: unknown): void;
  on(event: 'change', handler: () => void): void;
  off(event: 'change', handler: () => void): void;
}

export interface Transport {
  awareness: AwarenessLike;
  destroy(): void;
}
export interface TransportEvents {
  onSynced(): void;
  onClosed(code: number): void;
}
export type TransportFactory = (doc: Y.Doc, events: TransportEvents) => Transport;

export interface LiveOptions {
  userName: string;
  canWrite: boolean;
  factory: TransportFactory;
}

const LOCAL = 'bigpicture:local';
const GIVE_UP_AFTER = 3;
const MAX_BACKOFF_MS = 15_000;
/** Close codes the server uses for "your session ended" and "this diagram was deleted". */
const PERMANENT_CLOSE = new Set([4401, 4404]);

const COLORS = ['#4f46e5', '#0891b2', '#059669', '#d97706', '#dc2626', '#9333ea', '#db2777'];
export const colorFor = (name: string): string => {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return COLORS[Math.abs(h) % COLORS.length] ?? '#4f46e5';
};

/**
 * One person's live editing session for a diagram. The shared document is the single source of
 * truth while connected; the server validates and stores it. After a lost connection the session
 * starts over with a fresh document so no stale local history can be merged back in.
 */
export class LiveSession {
  private doc: Y.Doc | null = null;
  private transport: Transport | null = null;
  private undoManager: Y.UndoManager | null = null;
  private synced = false;
  private everSynced = false;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;
  private readonly listeners = new Set<() => void>();
  private snapshot: LiveSnapshot = {
    status: 'connecting',
    diagram: null,
    peers: [],
    canUndo: false,
    canRedo: false,
  };

  constructor(private readonly opts: LiveOptions) {}

  /** Safe to call again after destroy() (React strict mode mounts effects twice). */
  start(): void {
    if (this.doc) return;
    this.destroyed = false;
    this.failures = 0;
    this.everSynced = false;
    this.snapshot = {
      status: 'connecting',
      diagram: null,
      peers: [],
      canUndo: false,
      canRedo: false,
    };
    this.connect();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): LiveSnapshot => this.snapshot;

  /** True when edits made now would be accepted. */
  get editable(): boolean {
    return this.opts.canWrite && this.snapshot.status === 'live' && this.synced;
  }

  /** Reads the current diagram, applies `change`, and writes only the difference. */
  write(change: (current: Diagram) => Diagram): boolean {
    if (!this.editable || !this.doc) return false;
    const current = readDiagram(this.doc);
    const next = change(current);
    if (next === current) return false;
    return writeDiagram(this.doc, next, LOCAL);
  }

  /** Ends the current undo step, so the next change is undone separately. */
  stopCapturing(): void {
    this.undoManager?.stopCapturing();
  }

  undo(): void {
    if (this.editable) this.undoManager?.undo();
  }

  redo(): void {
    if (this.editable) this.undoManager?.redo();
  }

  destroy(): void {
    this.destroyed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.teardown();
  }

  private emit(patch: Partial<LiveSnapshot>): void {
    if (this.destroyed) return;
    this.snapshot = { ...this.snapshot, ...patch };
    for (const l of [...this.listeners]) l();
  }

  private connect(): void {
    this.timer = null;
    const doc = new Y.Doc();
    this.doc = doc;
    const transport = this.opts.factory(doc, {
      onSynced: () => this.onSynced(doc),
      onClosed: (code) => this.onClosed(doc, code),
    });
    this.transport = transport;
    transport.awareness.setLocalStateField('user', {
      name: this.opts.userName,
      color: colorFor(this.opts.userName),
    });
    transport.awareness.on('change', this.onAwareness);
    doc.on('update', () => {
      if (this.synced && this.doc === doc) this.emit({ diagram: readDiagram(doc) });
    });
  }

  private readonly onAwareness = (): void => {
    this.emit({ peers: this.peers() });
  };

  private peers(): Peer[] {
    const awareness = this.transport?.awareness;
    if (!awareness) return [];
    const peers: Peer[] = [];
    for (const [id, state] of awareness.getStates()) {
      const user = state.user as { name?: unknown; color?: unknown } | undefined;
      if (id === awareness.clientID || typeof user?.name !== 'string') continue;
      peers.push({
        id,
        name: user.name,
        color: typeof user.color === 'string' ? user.color : colorFor(user.name),
      });
    }
    return peers.sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
  }

  private onSynced(doc: Y.Doc): void {
    if (this.doc !== doc || this.synced) return;
    this.synced = true;
    this.everSynced = true;
    this.failures = 0;
    const um = new Y.UndoManager(trackedTypes(doc), {
      trackedOrigins: new Set([LOCAL]),
      captureTimeout: 500,
    });
    const history = () =>
      this.emit({ canUndo: um.undoStack.length > 0, canRedo: um.redoStack.length > 0 });
    um.on('stack-item-added', history);
    um.on('stack-item-popped', history);
    um.on('stack-cleared', history);
    this.undoManager = um;
    this.emit({
      status: 'live',
      diagram: readDiagram(doc),
      peers: this.peers(),
      canUndo: false,
      canRedo: false,
    });
  }

  private onClosed(doc: Y.Doc, code: number): void {
    if (this.doc !== doc || this.destroyed) return;
    this.teardown();
    if (PERMANENT_CLOSE.has(code)) return this.emit({ status: 'ended', peers: [] });
    this.failures += 1;
    if (!this.everSynced && this.failures >= GIVE_UP_AFTER)
      return this.emit({ status: 'unavailable', peers: [] });
    this.emit({ status: this.everSynced ? 'reconnecting' : 'connecting', peers: [] });
    const wait = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (this.failures - 1));
    this.timer = setTimeout(() => this.connect(), wait);
  }

  private teardown(): void {
    this.transport?.awareness.off('change', this.onAwareness);
    this.transport?.destroy();
    this.undoManager?.destroy();
    this.doc?.destroy();
    this.transport = null;
    this.undoManager = null;
    this.doc = null;
    this.synced = false;
  }
}

/** Connects through the API's WebSocket endpoint (the standard y-websocket protocol). */
export function websocketTransport(diagramId: string): TransportFactory {
  return (doc, events) => {
    const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const provider = new WebsocketProvider(
      `${scheme}://${window.location.host}/api/diagrams/${encodeURIComponent(diagramId)}`,
      'live',
      doc,
      { disableBc: true, shouldReconnect: () => false },
    );
    provider.on('sync', (isSynced) => {
      if (isSynced) events.onSynced();
    });
    provider.on('connection-close', (event) => events.onClosed(event?.code ?? 1006));
    return {
      awareness: provider.awareness as unknown as AwarenessLike,
      destroy: () => provider.destroy(),
    };
  };
}
