import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import type * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { parseDiagram, type Diagram } from '@bigpicture/diagram-model';
import { SERVER_ORIGIN, createDiagramDoc, readDiagram, writeDiagram } from '@bigpicture/collab';
import { can } from '../../auth/permissions.js';
import { loadSession } from '../../auth/service.js';
import type { AppContext, AuthUser } from '../../context.js';
import { HttpError } from '../../lib/errors.js';
import { SESSION_COOKIE } from '../../lib/http.js';
import { loadDiagram, saveDiagram } from '../diagrams/service.js';

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const PERSIST_DELAY_MS = 1500;
const PERSIST_MAX_WAIT_MS = 10_000;
const RETRY_MS = 5000;
const MAX_CONNECTIONS_PER_ROOM = 50;
const MAX_MESSAGE_BYTES = 2 * 1024 * 1024;
const MAX_AWARENESS_BYTES = 16 * 1024;
const MAX_MESSAGES_PER_SECOND = 300;
const HEARTBEAT_MS = 30_000;
const REVALIDATE_MS = 60_000;

type LiveUser = AuthUser & { companyId: string };

/** Key-order independent JSON, so a database round trip does not look like a change. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

class Connection {
  readonly clientIds = new Set<number>();
  alive = true;
  windowStart = Date.now();
  windowCount = 0;
  constructor(
    readonly ws: WebSocket,
    readonly user: LiveUser,
    readonly token: string,
    readonly canWrite: boolean,
  ) {}
}

interface Room {
  key: string;
  companyId: string;
  diagramId: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  conns: Set<Connection>;
  /** The last state that was validated and stored. */
  good: Diagram;
  editor: Connection | null;
  /** Who made the latest change; still known after they leave, so their last edits are stored under their name. */
  editorUser: LiveUser | null;
  dirty: boolean;
  dirtySince: number | null;
  timer: ReturnType<typeof setTimeout> | null;
  saving: Promise<void>;
  closing: Promise<void> | null;
}

function reject(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

function readCookie(header: string | undefined, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Real-time editing. Each open diagram has one in-memory Yjs document; people connect over a WebSocket
 * speaking the standard y-websocket protocol. The server validates and stores the diagram itself, so
 * clients never save while connected and there is exactly one writer to the database per diagram.
 */
export class LiveHub {
  private readonly rooms = new Map<string, Room>();
  private readonly creating = new Map<string, Promise<Room>>();
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  private readonly timers: ReturnType<typeof setInterval>[] = [];
  private server: Server | null = null;
  private readonly onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) =>
    void this.upgrade(req, socket, head);

  constructor(private readonly ctx: AppContext) {}

  attach(server: Server): void {
    this.server = server;
    server.on('upgrade', this.onUpgrade);
    const heartbeat = setInterval(() => this.heartbeat(), HEARTBEAT_MS);
    const revalidate = setInterval(() => void this.revalidate(), REVALIDATE_MS);
    heartbeat.unref();
    revalidate.unref();
    this.timers.push(heartbeat, revalidate);
  }

  isLive(companyId: string, diagramId: string): boolean {
    const room = this.rooms.get(`${companyId}:${diagramId}`);
    return !!room && !room.closing && room.conns.size > 0;
  }

  /** The diagram was replaced outside the live session (for example a restored version). */
  replaced(companyId: string, diagramId: string, model: Diagram): void {
    const room = this.rooms.get(`${companyId}:${diagramId}`);
    if (!room || room.closing) return;
    this.clearTimer(room);
    room.dirty = false;
    room.dirtySince = null;
    room.good = model;
    writeDiagram(room.doc, model, SERVER_ORIGIN);
  }

  async close(): Promise<void> {
    this.server?.off('upgrade', this.onUpgrade);
    for (const t of this.timers) clearInterval(t);
    const rooms = [...this.rooms.values()];
    for (const room of rooms) {
      for (const conn of room.conns) conn.ws.close(1001, 'Server shutting down');
    }
    await Promise.all(rooms.map((room) => this.flush(room)));
    for (const room of rooms) this.dispose(room);
    this.wss.close();
  }

  private async upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    socket.on('error', () => socket.destroy());
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const match = /^\/api\/diagrams\/([^/]+)\/live$/.exec(url.pathname);
      if (!match?.[1]) return void socket.destroy();
      if (!this.originAllowed(req)) return reject(socket, 403, 'Forbidden');
      const token = readCookie(req.headers.cookie, SESSION_COOKIE);
      const user = token ? await loadSession(this.ctx, token) : null;
      if (!token || !user) return reject(socket, 401, 'Unauthorized');
      if (!user.companyId || user.mustChangePassword || !can(user.role, 'diagrams.read'))
        return reject(socket, 403, 'Forbidden');
      const companyUser = user as LiveUser;
      const room = await this.room(companyUser.companyId, decodeURIComponent(match[1]));
      if (!room) return reject(socket, 404, 'Not Found');
      if (room.conns.size >= MAX_CONNECTIONS_PER_ROOM) return reject(socket, 503, 'Room full');
      const canWrite = can(user.role, 'diagrams.write');
      this.wss.handleUpgrade(req, socket, head, (ws) =>
        this.connect(room, new Connection(ws, companyUser, token, canWrite)),
      );
    } catch (error) {
      if (!(error instanceof HttpError)) this.log('error', 'live upgrade failed', error);
      reject(socket, error instanceof HttpError ? error.status : 500, 'Error');
    }
  }

  /** Browsers always send Origin on WebSocket handshakes; refuse other sites. */
  private originAllowed(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (!origin) return true;
    let host: string;
    try {
      host = new URL(origin).host;
    } catch {
      return false;
    }
    if (host === req.headers.host) return true;
    const allowed = [
      this.ctx.config.PUBLIC_URL,
      ...(this.ctx.config.ALLOWED_ORIGINS?.split(',') ?? []),
    ];
    return allowed.some((a) => {
      try {
        return !!a && new URL(a.trim()).host === host;
      } catch {
        return false;
      }
    });
  }

  private async room(companyId: string, diagramId: string): Promise<Room | null> {
    const key = `${companyId}:${diagramId}`;
    for (;;) {
      const existing = this.rooms.get(key);
      if (!existing) break;
      if (!existing.closing) return existing;
      await existing.closing;
    }
    let pending = this.creating.get(key);
    if (!pending) {
      pending = this.create(key, companyId, diagramId).finally(() => this.creating.delete(key));
      this.creating.set(key, pending);
    }
    try {
      return await pending;
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return null;
      throw error;
    }
  }

  private async create(key: string, companyId: string, diagramId: string): Promise<Room> {
    const row = await loadDiagram(this.ctx.db, companyId, diagramId);
    const doc = createDiagramDoc(row.model);
    const awareness = new awarenessProtocol.Awareness(doc);
    awareness.setLocalState(null);
    const room: Room = {
      key,
      companyId,
      diagramId,
      doc,
      awareness,
      conns: new Set(),
      good: row.model,
      editor: null,
      editorUser: null,
      dirty: false,
      dirtySince: null,
      timer: null,
      saving: Promise.resolve(),
      closing: null,
    };
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      this.broadcast(
        room,
        encoding.toUint8Array(encoder),
        origin instanceof Connection ? origin : null,
      );
      if (origin instanceof Connection) {
        room.editor = origin;
        room.editorUser = origin.user;
        this.markDirty(room);
      }
    });
    awareness.on(
      'update',
      (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown,
      ) => {
        if (origin instanceof Connection) {
          for (const id of added) origin.clientIds.add(id);
          for (const id of removed) origin.clientIds.delete(id);
        }
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]),
        );
        this.broadcast(room, encoding.toUint8Array(encoder), null);
      },
    );
    this.rooms.set(key, room);
    return room;
  }

  private connect(room: Room, conn: Connection): void {
    const { ws } = conn;
    room.conns.add(conn);
    ws.binaryType = 'nodebuffer';
    ws.on('pong', () => {
      conn.alive = true;
    });
    ws.on('message', (data) => this.message(room, conn, data));
    ws.on('error', () => ws.terminate());
    ws.on('close', () => this.disconnect(room, conn));

    const hello = encoding.createEncoder();
    encoding.writeVarUint(hello, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(hello, room.doc);
    this.send(ws, encoding.toUint8Array(hello));
    const states = [...room.awareness.getStates().keys()];
    if (states.length > 0) {
      const presence = encoding.createEncoder();
      encoding.writeVarUint(presence, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        presence,
        awarenessProtocol.encodeAwarenessUpdate(room.awareness, states),
      );
      this.send(ws, encoding.toUint8Array(presence));
    }
  }

  private message(room: Room, conn: Connection, raw: RawData): void {
    const now = Date.now();
    if (now - conn.windowStart > 1000) {
      conn.windowStart = now;
      conn.windowCount = 0;
    }
    if (++conn.windowCount > MAX_MESSAGES_PER_SECOND)
      return void conn.ws.close(1008, 'Too many messages');
    const bytes = Buffer.isBuffer(raw)
      ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
      : Array.isArray(raw)
        ? new Uint8Array(Buffer.concat(raw))
        : new Uint8Array(raw);
    try {
      const decoder = decoding.createDecoder(bytes);
      const type = decoding.readVarUint(decoder);
      if (type === MESSAGE_SYNC) {
        const reply = encoding.createEncoder();
        encoding.writeVarUint(reply, MESSAGE_SYNC);
        if (conn.canWrite) {
          syncProtocol.readSyncMessage(decoder, reply, room.doc, conn);
        } else if (decoding.readVarUint(decoder) === syncProtocol.messageYjsSyncStep1) {
          // Read-only people may ask for the state but their changes are never applied.
          syncProtocol.readSyncStep1(decoder, reply, room.doc);
        }
        if (encoding.length(reply) > 1) this.send(conn.ws, encoding.toUint8Array(reply));
      } else if (type === MESSAGE_AWARENESS) {
        if (bytes.byteLength > MAX_AWARENESS_BYTES) return;
        awarenessProtocol.applyAwarenessUpdate(
          room.awareness,
          decoding.readVarUint8Array(decoder),
          conn,
        );
      }
    } catch {
      conn.ws.close(1003, 'Malformed message');
    }
  }

  private disconnect(room: Room, conn: Connection): void {
    room.conns.delete(conn);
    awarenessProtocol.removeAwarenessStates(room.awareness, [...conn.clientIds], null);
    if (room.editor === conn) room.editor = null;
    if (room.conns.size === 0 && !room.closing) {
      room.closing = this.flush(room).finally(() => this.dispose(room));
    }
  }

  private dispose(room: Room): void {
    this.clearTimer(room);
    if (this.rooms.get(room.key) === room) this.rooms.delete(room.key);
    room.awareness.destroy();
    room.doc.destroy();
  }

  private broadcast(room: Room, message: Uint8Array, except: Connection | null): void {
    for (const conn of room.conns) if (conn !== except) this.send(conn.ws, message);
  }

  private send(ws: WebSocket, message: Uint8Array): void {
    if (ws.readyState === ws.OPEN)
      ws.send(message, { binary: true }, (error) => error && ws.terminate());
  }

  private markDirty(room: Room): void {
    room.dirty = true;
    room.dirtySince ??= Date.now();
    this.clearTimer(room);
    const wait = Math.max(
      0,
      Math.min(PERSIST_DELAY_MS, room.dirtySince + PERSIST_MAX_WAIT_MS - Date.now()),
    );
    room.timer = setTimeout(() => void this.flush(room), wait);
  }

  private clearTimer(room: Room): void {
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
  }

  /** Stores pending changes. Calls are serialised per diagram. */
  private flush(room: Room): Promise<void> {
    room.saving = room.saving.then(() => this.persist(room));
    return room.saving;
  }

  private async persist(room: Room): Promise<void> {
    this.clearTimer(room);
    if (!room.dirty) return;
    room.dirty = false;
    room.dirtySince = null;
    const parsed = parseDiagram(readDiagram(room.doc));
    if (!parsed.ok) {
      // A client sent something the schema rejects: put everyone back on the last good state.
      this.log('warn', 'live edit rejected, reverting', parsed.errors.slice(0, 3));
      room.editor?.ws.close(1008, 'Invalid diagram data');
      writeDiagram(room.doc, room.good, SERVER_ORIGIN);
      return;
    }
    if (canonical(parsed.diagram) === canonical(room.good)) return;
    const editor = room.editorUser ?? [...room.conns][0]?.user;
    if (!editor) return;
    try {
      const row = await saveDiagram(this.ctx, editor, room.diagramId, {
        model: parsed.diagram,
        baseVersion: null,
      });
      room.good = row.model;
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        for (const conn of room.conns) conn.ws.close(4404, 'Diagram deleted');
        return;
      }
      this.log('error', 'live save failed, will retry', error);
      room.dirty = true;
      room.dirtySince ??= Date.now();
      room.timer = setTimeout(() => void this.flush(room), RETRY_MS);
    }
  }

  private heartbeat(): void {
    for (const room of this.rooms.values()) {
      for (const conn of room.conns) {
        if (!conn.alive) {
          conn.ws.terminate();
          continue;
        }
        conn.alive = false;
        conn.ws.ping();
      }
    }
  }

  /** Drops people whose session ended or whose permissions changed. */
  private async revalidate(): Promise<void> {
    for (const room of [...this.rooms.values()]) {
      for (const conn of [...room.conns]) {
        try {
          const user = await loadSession(this.ctx, conn.token);
          if (!user || !user.companyId || !can(user.role, 'diagrams.read'))
            conn.ws.close(4401, 'Session ended');
          else if (can(user.role, 'diagrams.write') !== conn.canWrite)
            conn.ws.close(4403, 'Permissions changed');
        } catch (error) {
          this.log('error', 'live session check failed', error);
        }
      }
    }
  }

  private log(level: 'warn' | 'error', message: string, detail?: unknown): void {
    if (process.env.LIVE_DEBUG !== '1' && this.ctx.config.NODE_ENV === 'test') return;
    console[level](`[live] ${message}`, detail instanceof Error ? detail.message : (detail ?? ''));
  }
}
