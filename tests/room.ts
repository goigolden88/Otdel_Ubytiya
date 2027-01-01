// Комната без Cloudflare: хранилище в памяти, соединения и телефоны, которые видят только присланное.
import assert from 'node:assert/strict';
import { PROTOCOL_VERSION, type PersonView, type RoomMove, type ToPhone, type ToServer } from '../src/room/protocol.ts';
import { askedSeat, gameOf } from '../src/room/view.ts';
import { legalMoves } from '../src/rules/moves.ts';
import { below, createRandom, next, type Random } from '../src/rules/random.ts';
import type { Game } from '../src/rules/types.ts';
import * as room from '../server/src/room.ts';

// Значения лежат строкой, как между сообщениями в настоящем объекте: в памяти ничего не держится.
export class FakeStorage implements room.RoomStorage {
  data = new Map<string, string>();
  alarmAt: number | null = null;
  puts = 0;
  async get<T>(key: string): Promise<T | undefined> {
    const raw = this.data.get(key);
    return raw === undefined ? undefined : JSON.parse(raw) as T;
  }
  async put<T>(key: string, value: T): Promise<void> {
    this.puts++;
    this.data.set(key, JSON.stringify(structuredClone(value))); // функцию настоящее хранилище не примет
  }
  async deleteAll(): Promise<void> { this.data.clear(); }
  async getAlarm(): Promise<number | null> { return this.alarmAt; }
  async setAlarm(time: number): Promise<void> { this.alarmAt = time; }
  async deleteAlarm(): Promise<void> { this.alarmAt = null; }
}

export type Sent = ToPhone & { v: number };
type Of<K extends ToPhone['type']> = Extract<Sent, { type: K }>;

// Телефон: одно соединение за раз; всё присланное копится — по нему ищут чужие тайны.
export class Phone {
  key: string | null;
  all: Sent[] = [];
  game: Game | null = null;
  state: Of<'state'> | null = null;
  hall: Of<'hall'> | null = null;
  peer: FakePeer | null = null;
  readonly table: FakeRoom;
  constructor(table: FakeRoom, key: string | null = null) {
    this.table = table;
    this.key = key;
  }

  get me(): PersonView { return this.hall!.people[this.hall!.you!]!; }
  get seat(): number { return this.me.seat!; }
  get asked(): boolean { return this.state !== null && askedSeat(this.state.table) === this.state.you; }
  last<K extends ToPhone['type']>(type: K): Of<K> | undefined {
    for (let i = this.all.length - 1; i >= 0; i--) if (this.all[i]!.type === type) return this.all[i] as Of<K>;
    return undefined;
  }

  take(text: string): void {
    const msg = JSON.parse(text) as Sent;
    this.all.push(msg);
    if (msg.type === 'hall') this.hall = msg;
    if (msg.type === 'welcome') this.key = msg.key;
    if (msg.type === 'state') {
      this.state = msg;
      this.game = gameOf(msg.log.from ? this.game : null, msg);
      assert.ok(this.game, 'партия собралась');
    }
  }

  async open(): Promise<this> {
    this.peer = new FakePeer(this);
    this.table.peers.push(this.peer);
    this.peer.seen = this.peer.at = this.table.now;
    await room.open(this.table.env, this.peer, this.table.now);
    return this;
  }
  async join(name?: string): Promise<this> {
    await this.open();
    return this.say({ type: 'join', ...(this.key ? { key: this.key } : {}), ...(name === undefined ? {} : { name }) });
  }
  async say(msg: ToServer): Promise<this> {
    return this.raw(JSON.stringify({ v: PROTOCOL_VERSION, ...msg }));
  }
  async raw(text: string): Promise<this> {
    await room.message(this.table.env, this.peer!, text, this.table.now);
    return this;
  }
  move(move: RoomMove, n = this.state!.n): Promise<this> { return this.say({ type: 'move', n, move }); }
  // Связь пропала; quiet — сервер закрытия не увидел.
  async drop(quiet = false): Promise<void> {
    const { peer } = this;
    this.peer = null;
    if (!peer || quiet) return;
    peer.closed ??= { code: 1006, reason: '' };
    await room.close(this.table.env, peer, this.table.now);
  }
}

export class FakePeer implements room.Peer {
  closed: { code: number; reason: string } | null = null;
  id: number | null = null;
  seen = 0;
  at = 0;
  readonly phone: Phone;
  constructor(phone: Phone) { this.phone = phone; }
  send(text: string): void {
    if (this.closed) throw new Error('закрыто');
    this.phone.take(text);
  }
  close(code: number, reason: string): void { this.closed ??= { code, reason }; }
  person(): number | null { return this.id; }
  setPerson(id: number, now: number): void { this.id = id; this.seen = this.at = now; }
  since(): number { return this.at; }
  lastSeen(): number { return this.seen; }
}

export class FakeRoom {
  storage = new FakeStorage();
  peers: FakePeer[] = [];
  released: string[] = [];
  now = 1_000_000;
  env: room.RoomEnv;
  constructor(seed = 1) {
    const random = createRandom(seed);
    let keys = 0;
    this.env = {
      storage: this.storage,
      peers: () => this.peers.filter((p) => !p.closed),
      release: async (code) => { this.released.push(code); },
      dice: () => next(random),              // чтобы партия повторялась; на сервере — системный случай (index.ts)
      newKey: () => `ключ-${seed}-${++keys}`,
    };
  }
  async record(): Promise<room.RoomRecord> { return (await this.storage.get<room.RoomRecord>('room'))!; }
  // Время идёт, телефоны на связи шлют признак жизни, будильник звонит в свой срок.
  async wait(ms: number): Promise<void> {
    const end = this.now + ms;
    while (this.storage.alarmAt !== null && this.storage.alarmAt <= end) {
      this.now = Math.max(this.now, this.storage.alarmAt);
      this.storage.alarmAt = null;
      for (const p of this.peers) if (!p.closed && p.phone.peer === p) p.seen = this.now;
      await room.alarm(this.env, this.now);
    }
    this.now = end;
  }
}

// Комната с партией: первый — хозяин.
export async function seated(people: number, players: number, seed = 1): Promise<{ table: FakeRoom; phones: Phone[] }> {
  const table = new FakeRoom(seed), key = await room.create(table.env, 'ABCDEFGHJK', table.now);
  const phones = [await new Phone(table, key).join('Первый')];
  for (let i = 1; i < people; i++) phones.push(await new Phone(table).join(`Гость ${i}`));
  await phones[0]!.say({ type: 'setup', players: players as 2 });
  await phones[0]!.say({ type: 'start' });
  assert.ok(phones.every((p) => p.game));
  return { table, phones };
}

// Ответ наугад из того, что телефон считает возможным: чаще дело, чем «закончить ход».
export function anyMove(phone: Phone, random: Random): RoomMove {
  if (phone.state!.table.pay) return { kind: 'pay', pay: next(random) < 0.6 };
  const all = legalMoves(phone.game!).filter((m) => m.kind !== 'consent' || m.answer !== 'noDeal');
  const kinds = [...new Set(all.map((m) => m.kind))], end = kinds.indexOf('end');
  if (end >= 0 && kinds.length > 1 && next(random) < 0.9) kinds.splice(end, 1);
  const kind = kinds[below(random, kinds.length)]!, some = all.filter((m) => m.kind === kind);
  return some[below(random, some.length)]!;
}
