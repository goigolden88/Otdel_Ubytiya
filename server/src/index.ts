// Сервер игры на Cloudflare: один адрес отдаёт и страницу (static assets), и комнаты. Worker
// принимает запросы, объект Room — одна комната (WebSocket со сном), объект Registry — список комнат.
// Здесь только привязка к Cloudflare; логика — http.ts, registry.ts, room.ts, table.ts.

import { DurableObject } from 'cloudflare:workers';
import { CLOSE_NO_ROOM, CLOSE_TOO_MANY, PING, PONG, PROTOCOL_VERSION, TEXTS } from '../../src/room/protocol.ts';
import { respond } from './http.ts';
import * as registry from './registry.ts';
import * as room from './room.ts';

export interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  REGISTRY: DurableObjectNamespace<Registry>;
  ASSETS: Fetcher;
}

const registryOf = (env: Env): DurableObjectStub<Registry> => env.REGISTRY.get(env.REGISTRY.idFromName('registry'));
const roomOf = (env: Env, code: string): DurableObjectStub<Room> => env.ROOMS.get(env.ROOMS.idFromName(code));

export default {
  fetch: (request: Request, env: Env): Promise<Response> => respond(request, {
    reserve: (from) => registryOf(env).reserve(from),
    release: (code) => registryOf(env).release(code),
    enter: (code, from) => registryOf(env).enter(code, from),
    create: (code) => roomOf(env, code).create(code),
    connect: (code, asked) => roomOf(env, code).fetch(asked),
    refuse,
    page: (asked) => env.ASSETS.fetch(asked),
  }),
};

function refuse(why: 'none' | 'wait'): Response {
  const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
  server.accept();
  server.send(JSON.stringify({ v: PROTOCOL_VERSION, type: 'error', code: 'room', text: why === 'wait' ? TEXTS.tooMany : TEXTS.noRoom }));
  server.close(why === 'wait' ? CLOSE_TOO_MANY : CLOSE_NO_ROOM, why);
  return new Response(null, { status: 101, webSocket: client });
}

// Что помнит соединение, пока объект спит.
interface Mark { person: number | null; at: number }

export class Room extends DurableObject<Env> {
  // Одна обёртка на сокет: комната сравнивает их между собой.
  private readonly wrapped = new WeakMap<WebSocket, room.Peer>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // На PING отвечает платформа, не будя объект; время ответа — она же.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  async create(code: string): Promise<string | null> {
    return room.create(this.roomEnv(), code, Date.now());
  }

  async alive(): Promise<boolean> {
    return room.isAlive(this.roomEnv());
  }

  override async fetch(): Promise<Response> {
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket], now = Date.now();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ person: null, at: now } satisfies Mark);
    await room.open(this.roomEnv(), this.peer(server), now);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // Двоичных сообщений в разговоре нет: пустая строка — «непонятное».
    await room.message(this.roomEnv(), this.peer(ws), typeof message === 'string' ? message : '', Date.now());
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    await room.close(this.roomEnv(), this.peer(ws), Date.now());
    this.peer(ws).close(code === 1005 || code === 1006 ? 1000 : code, 'bye');
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await room.close(this.roomEnv(), this.peer(ws), Date.now());
  }

  override async alarm(): Promise<void> {
    await room.alarm(this.roomEnv(), Date.now());
  }

  private roomEnv(): room.RoomEnv {
    return {
      storage: this.ctx.storage,
      peers: () => this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.READY_STATE_OPEN).map((ws) => this.peer(ws)),
      release: (code) => registryOf(this.env).release(code),
      dice: () => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32,
      newKey: () => [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join(''),
    };
  }

  private peer(ws: WebSocket): room.Peer {
    const known = this.wrapped.get(ws);
    if (known) return known;
    const mark = (): Mark => ws.deserializeAttachment() as Mark;
    const peer: room.Peer = {
      send: (text) => ws.send(text),
      close: (code, reason) => {
        try {
          ws.close(code, reason);
        } catch { /* уже закрыт */ }
      },
      person: () => mark().person,
      setPerson: (person, at) => ws.serializeAttachment({ person, at } satisfies Mark),
      since: () => mark().at,
      lastSeen: () => Math.max(mark().at, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0),
    };
    this.wrapped.set(ws, peer);
    return peer;
  }
}

export class Registry extends DurableObject<Env> {
  private readonly misses: registry.Misses = new Map();

  async reserve(from: string): Promise<{ ok: true; code: string } | { ok: false; error: string }> {
    return registry.reserve(this.ctx.storage, (code) => roomOf(this.env, code).alive(), from, Date.now());
  }

  async release(code: string): Promise<void> {
    await registry.release(this.ctx.storage, code);
  }

  async enter(code: string, from: string): Promise<'ok' | 'none' | 'wait'> {
    return registry.enter(this.ctx.storage, this.misses, code, from, Date.now());
  }
}
