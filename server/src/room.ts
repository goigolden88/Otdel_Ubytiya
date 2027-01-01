// Комната: люди, их соединения и одна партия. Объект засыпает между сообщениями, поэтому комната
// читается из хранилища на каждом и пишется после. Хранилище, соединения, часы и случай — снаружи
// (index.ts, в тестах — подделки).

import { DISTRICTS, TABLES, type Players } from '../../src/data/tables.ts';
import {
  AWAY_MS, CLOSE_ENDED, CLOSE_NO_ROOM, CLOSE_REPLACED, CLOSE_SILENT, CLOSE_TOO_BIG, CLOSE_TOO_MANY, CLOSE_VERSION, IDLE_MS, MAX_MESSAGE,
  MAX_NAME, PING, PONG, PROTOCOL_VERSION, SILENT_MS, TEXTS, type ErrorCode, type PersonView, type RoomMove, type ToPhone,
} from '../../src/room/protocol.ts';
import { logSince, tableView } from '../../src/room/view.ts';
import { answer, asked, botAnswer, newParty, type Dice, type Party, type Person } from './table.ts';

// Без людей партия стоит; дольше этого — комната стирается. Не начатая и доигранная — скорее.
export const ABANDONED_MS = 24 * 60 * 60_000, EMPTY_MS = 2 * 60 * 60_000;
// Пока кто-то на связи — так часто ищем замолчавших.
export const CHECK_MS = 30_000;
export const MAX_PEERS = 24;
const MAX_PEOPLE = 6;

// Меняется вместе с видом записи или партии так, что начатую не продолжить: такая комната кончается.
const RECORD = 1;

export interface RoomRecord {
  record: number;
  code: string;
  players: Players;
  people: Person[];                         // в порядке прихода
  nextId: number;
  party: Party | null;
  lastAt: number;                           // когда человек последний раз что-то сделал
}

// Часть хранилища объекта, которая нужна комнате (DurableObjectStorage).
export interface RoomStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  deleteAll(): Promise<void>;
  getAlarm(): Promise<number | null>;
  setAlarm(time: number): Promise<void>;
  deleteAlarm(): Promise<void>;
}

// Соединение. Отметка «чьё» переживает сон объекта.
export interface Peer {
  send(text: string): void;
  close(code: number, reason: string): void;
  person(): number | null;
  setPerson(id: number, now: number): void;
  lastSeen(): number;
}

export interface RoomEnv {
  storage: RoomStorage;
  peers: () => Peer[];                      // все открытые
  release: (code: string) => Promise<void>; // освободить место в реестре
  dice: Dice;
  newKey: () => string;
}

const KEY = 'room';
const load = async (env: RoomEnv): Promise<RoomRecord | null> => (await env.storage.get<RoomRecord>(KEY)) ?? null;

// ── Кто здесь ──

type Stage = 'hall' | 'play' | 'over';
const stageOf = ({ party }: RoomRecord): Stage => (!party ? 'hall' : party.game.result ? 'over' : 'play');
const here = (p: Person): boolean => p.online && !p.gone;
// Хозяин — первый из оставшихся: создатель ушёл — решает следующий.
const hostOf = ({ people }: RoomRecord): Person | undefined => people.find((p) => !p.gone) ?? people[0];
const personAt = ({ people }: RoomRecord, seat: number | null): Person | undefined => (seat === null ? undefined : people.find((p) => p.seat === seat));
const hasPeer = (env: RoomEnv, id: number, but?: Peer): boolean => env.peers().some((p) => p !== but && p.person() === id);

function newPerson(room: RoomRecord, key: string, name: string, now: number): Person {
  const person: Person = { id: room.nextId++, key, name, wish: null, seat: null, online: false, since: now, gone: null };
  room.people.push(person);
  return person;
}

export async function create(env: RoomEnv, code: string, now: number): Promise<string | null> {
  if (await load(env)) return null;
  const room: RoomRecord = { record: RECORD, code, players: 4, people: [], nextId: 1, party: null, lastAt: now };
  const { key } = newPerson(room, env.newKey(), '', now);
  await settle(env, room, now);
  return key;
}

export const isAlive = async (env: RoomEnv): Promise<boolean> => (await load(env)) !== null;

// ── События ──

export async function open(env: RoomEnv, peer: Peer, now: number): Promise<void> {
  const room = await current(env, now);
  if (!room) return gone(peer);
  if (env.peers().length > MAX_PEERS) {
    fail(peer, 'closed', TEXTS.crowd);
    return peer.close(CLOSE_TOO_MANY, 'too many');
  }
  send(peer, hallView(room, null));
}

export async function message(env: RoomEnv, peer: Peer, raw: string, now: number): Promise<void> {
  if (raw === PING) return sendText(peer, PONG);       // обычно отвечает сама платформа (index.ts)
  if (raw.length > MAX_MESSAGE) {
    fail(peer, 'request', TEXTS.tooBig);
    return peer.close(CLOSE_TOO_BIG, 'too big');
  }
  const msg = parse(raw);
  if (!msg) return fail(peer, 'request', TEXTS.strange);
  if (msg.v !== PROTOCOL_VERSION) {
    fail(peer, 'version', TEXTS.version);
    return peer.close(CLOSE_VERSION, 'update the page');
  }
  const room = await current(env, now);
  if (!room) return gone(peer);
  const me = room.people.find((p) => p.id === peer.person());
  if (msg.type === 'join') return me ? fail(peer, 'request', TEXTS.joined) : join(env, room, peer, msg, now);
  if (!me) return fail(peer, 'request', TEXTS.enter);
  if (msg.type === 'move') return move(env, room, peer, me, msg, now);
  const why = request(env, room, me, msg, now);
  if (why) return fail(peer, 'request', why);
  if (msg.type !== 'leave') return settle(env, touched(room, me, now), now, { hall: true, restart: msg.type === 'start' });
  const mine = env.peers().filter((p) => p.person() === me.id);
  for (const p of mine) p.close(CLOSE_ENDED, 'left');
  return settle(env, room, now, { hall: true });
}

export async function close(env: RoomEnv, peer: Peer, now: number): Promise<void> {
  const id = peer.person();
  if (id === null || hasPeer(env, id, peer)) return;
  const room = await load(env), me = room?.people.find((p) => p.id === id);
  if (!room || !me?.online) return;
  offline(me, now);
  await settle(env, room, now, { hall: true });
}

// Будильник один на всё: стереть брошенную, найти пропавших молча, отдать боту место ушедшего. Может
// сработать раньше срока и повторно.
export async function alarm(env: RoomEnv, now: number): Promise<void> {
  const room = await current(env, now);
  if (!room) return;
  const { people, party } = room, before = JSON.stringify(people);
  for (const peer of env.peers()) {
    const id = peer.person(), seen = peer.lastSeen(), me = people.find((p) => p.id === id);
    if (now - seen <= SILENT_MS) continue;
    peer.close(CLOSE_SILENT, 'silent');
    if (me?.online && !hasPeer(env, me.id, peer)) offline(me, seen);
  }
  // По записи на связи, а соединения нет: сервер перезапускался и закрытия не видел.
  for (const p of people) if (p.online && !hasPeer(env, p.id)) offline(p, now);
  for (const p of people) if (!p.online && !p.gone && now - p.since >= AWAY_MS) p.gone = 'away';
  if (party && now - party.askedAt >= IDLE_MS) {
    const slow = personAt(room, asked(party));
    if (slow && here(slow) && people.some((p) => p !== slow && here(p))) slow.gone = 'away';
  }
  await settle(env, room, now, { hall: JSON.stringify(people) !== before, alarm: true });
}

function offline(p: Person, now: number): void {
  p.online = false;
  p.since = now;
}

// Человек что-то сделал: он здесь, комната живая.
function touched(room: RoomRecord, me: Person, now: number): RoomRecord {
  me.gone = null;
  room.lastAt = now;
  return room;
}

// ── Вход ──

async function join(env: RoomEnv, room: RoomRecord, peer: Peer, msg: Record<string, unknown>, now: number): Promise<void> {
  let me: Person;
  if (msg.key !== undefined) {
    const known = room.people.find((p) => p.key === msg.key);
    if (!known) return fail(peer, 'key', TEXTS.noKey);
    me = known;
    // Место открыто одно: прежняя вкладка или телефон закрываются.
    for (const p of env.peers()) if (p !== peer && p.person() === me.id) p.close(CLOSE_REPLACED, 'joined elsewhere');
  } else {
    if (stageOf(room) === 'play') return fail(peer, 'closed', TEXTS.playing);
    if (room.people.length >= MAX_PEOPLE) return fail(peer, 'closed', TEXTS.full);
    me = newPerson(room, env.newKey(), '', now);
    room.players = Math.max(room.players, room.people.length) as Players;
  }
  if (msg.name !== undefined) me.name = nameOf(msg.name);
  // Комната стояла пустой — остальным снова даётся время вернуться: связь могла пропасть у всех.
  if (!room.people.some(here)) {
    for (const p of room.people) if (p !== me && p.gone !== 'left') Object.assign(p, { gone: null, since: now });
    if (room.party) room.party.askedAt = now;
  }
  me.online = true;
  peer.setPerson(me.id, now);
  send(peer, { type: 'welcome', key: me.key });
  await settle(env, touched(room, me, now), now, { hall: true, joined: peer });
}

const nameOf = (value: unknown): string =>
  (typeof value === 'string' ? [...value.replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, MAX_NAME).join('').trim() : '');

// ── Просьбы вне партии ──

// Строка — почему нельзя.
function request(env: RoomEnv, room: RoomRecord, me: Person, msg: Record<string, unknown>, now: number): string | null {
  const stage = stageOf(room), host = hostOf(room) === me;
  switch (msg.type) {
    case 'back':
      if (room.party && asked(room.party) === me.seat) room.party.askedAt = now;
      return null;
    case 'me': {
      if (stage === 'play') return TEXTS.notNow;
      const { face } = msg;
      if (face !== undefined && face !== null) {
        if (!Number.isInteger(face) || !DISTRICTS[face as number]) return TEXTS.strange;
        if (room.people.some((p) => p !== me && p.wish === face)) return TEXTS.taken;
      }
      if (face !== undefined) me.wish = face as number | null;
      if (msg.name !== undefined) me.name = nameOf(msg.name);
      return null;
    }
    case 'setup':
      if (!host) return TEXTS.hostOnly;
      if (stage === 'play') return TEXTS.notNow;
      if (!Number.isInteger(msg.players) || !TABLES[msg.players as Players] || (msg.players as number) < room.people.length) return TEXTS.strange;
      room.players = msg.players as Players;
      return null;
    case 'start': {
      if (!host) return TEXTS.hostOnly;
      if (stage === 'play') return TEXTS.notNow;
      room.people = room.people.filter((p) => p.gone !== 'left');
      const { party, seats } = newParty(room.people, room.players, env.dice, now, (room.party?.n ?? 0) + 1);
      room.party = party;
      room.people.forEach((p, i) => { p.seat = seats[i]!; });
      return null;
    }
    case 'leave':
      if (stage === 'hall') room.people = room.people.filter((p) => p !== me);
      else Object.assign(me, { online: false, since: now, gone: 'left' });
      return null;
    default:
      return TEXTS.strange;
  }
}

// ── Ход ──

async function move(env: RoomEnv, room: RoomRecord, peer: Peer, me: Person, msg: Record<string, unknown>, now: number): Promise<void> {
  const { party } = room;
  if (!party || me.seat === null) return fail(peer, 'request', TEXTS.notNow);
  const was = me.gone;
  touched(room, me, now);
  // Повтор или опоздание: на этот вопрос уже ответили. Чтобы телефон не гадал — партия целиком.
  if (msg.n !== party.n) {
    fail(peer, 'late', TEXTS.late);
    return settle(env, room, now, { hall: was !== null, joined: peer });
  }
  if (asked(party) !== me.seat) fail(peer, 'move', TEXTS.notYou);
  else {
    const next = isRecord(msg.move) ? answer(party, msg.move as RoomMove, (seat) => personAt(room, seat) !== undefined, env.dice, now) : TEXTS.strange;
    if (typeof next === 'string') fail(peer, 'move', next);
    else room.party = next;
  }
  if (room.party === party && !was) return;
  await settle(env, room, now, { hall: was !== null, from: party });
}

// Боты и те, за кого они ходят, — до вопроса человеку, который на месте или ещё может вернуться. Без
// людей партия стоит. Ответ — что показать по дороге: партия после каждого хода бота.
function playBots(env: RoomEnv, room: RoomRecord, now: number): Party[] {
  const shown: Party[] = [];
  while (room.party && room.people.some(here)) {
    const seat = asked(room.party), person = personAt(room, seat);
    if (seat === null || (person && !person.gone)) break;
    const reply = botAnswer(room.party, env.dice), next = answer(room.party, reply, (s) => personAt(room, s) !== undefined, env.dice, now);
    if (typeof next === 'string') throw new Error(`Бот ответил не то: ${next}`);
    room.party = next;
    if (reply.kind === 'end' && !next.game.result) shown.push(next);
  }
  return shown;
}

// ── Сохранить и разослать ──

interface News {
  hall?: boolean;                           // переменилось, кто в комнате
  from?: Party;                             // какой партию видели до этого сообщения; нет — такой, как сейчас
  restart?: boolean;                        // партия новая: показать с начала
  joined?: Peer;                            // этому — всё целиком
  alarm?: boolean;
}

async function settle(env: RoomEnv, room: RoomRecord, now: number, { hall, from, restart, joined, alarm: rung }: News = {}): Promise<void> {
  const start = room.party, seen = from ?? start;
  const steps = [...(seen !== start && start ? [start] : []), ...playBots(env, room, now)];
  if (room.party && room.party !== start && room.party !== steps[steps.length - 1]) steps.push(room.party);
  // Партия кончилась — в комнате снова можно входить и начинать.
  const told = hall || (seen !== null && !seen.game.result && room.party!.game.result !== null);
  // Обычный обход ничего не нашёл — и записывать нечего: записей в день на бесплатном плане не без счёта.
  if (!rung || hall || steps.length) await env.storage.put<RoomRecord>(KEY, room);
  const next = nextAlarm(room, now), set = rung ? null : await env.storage.getAlarm();
  if (set === null || set > next) await env.storage.setAlarm(next);
  for (const peer of env.peers()) {
    const id = peer.person(), at = room.people.findIndex((p) => p.id === id), seat = room.people[at]?.seat ?? null;
    if (told) send(peer, hallView(room, at < 0 ? null : at));
    if (seat === null || !seen) continue;
    if (restart || peer === joined) send(peer, stateView(seen, null, seat));
    let shown = seen;
    for (const step of steps) {
      send(peer, stateView(step, shown, seat));
      shown = step;
    }
  }
}

function nextAlarm(room: RoomRecord, now: number): number {
  const { people, lastAt } = room, times = [lastAt + lifeOf(room)];
  if (people.some((p) => p.online)) times.push(now + CHECK_MS);
  for (const p of people) if (!p.online && !p.gone) times.push(Math.max(now, p.since + AWAY_MS));
  return Math.min(...times);
}

const lifeOf = (room: RoomRecord): number => (stageOf(room) === 'play' ? ABANDONED_MS : EMPTY_MS);

// Комната, если она ещё есть: срок вышел или запись прежнего вида — стереть и сказать всем.
async function current(env: RoomEnv, now: number): Promise<RoomRecord | null> {
  const room = await load(env);
  if (!room || (room.record === RECORD && now - room.lastAt < lifeOf(room))) return room;
  await env.storage.deleteAlarm();
  await env.storage.deleteAll();
  for (const peer of env.peers()) {
    send(peer, { type: 'ended', text: TEXTS.ended });
    peer.close(CLOSE_ENDED, 'room ended');
  }
  await env.release(room.code);
  return null;
}

// ── Сообщения ──

function hallView(room: RoomRecord, you: number | null): ToPhone {
  const host = hostOf(room);
  const people = room.people.map((p): PersonView => ({
    name: p.name, wish: p.wish, seat: p.seat, host: p === host, online: p.online, bot: p.gone !== null,
  }));
  return { type: 'hall', stage: stageOf(room), players: room.players, people, you };
}

export function stateView({ game, pay, n }: Party, before: Party | null, seat: number): ToPhone {
  const log = logSince(before && before.game, game, seat);
  return { type: 'state', n, you: seat, table: tableView(game, seat, pay), log, ...(log.from ? {} : { rules: game.rules }) };
}

const fail = (peer: Peer, code: ErrorCode, text: string): void => send(peer, { type: 'error', code, text });

function gone(peer: Peer): void {
  fail(peer, 'room', TEXTS.noRoom);
  peer.close(CLOSE_NO_ROOM, 'no room');
}

const send = (peer: Peer, body: ToPhone): void => sendText(peer, JSON.stringify({ v: PROTOCOL_VERSION, ...body }));

function sendText(peer: Peer, text: string): void {
  try {
    peer.send(text);
  } catch { /* закрылось только что: вернётся — получит всё целиком */ }
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

function parse(raw: string): Record<string, unknown> | null {
  try {
    const x: unknown = JSON.parse(raw);
    return isRecord(x) ? x : null;
  } catch {
    return null;
  }
}
