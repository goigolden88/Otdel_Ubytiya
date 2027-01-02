// Вход в комнаты: реестр, пределы, перебор кодов, адреса.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CODE_PATTERN, PROTOCOL_VERSION, ROOMS_PATH } from '../src/room/protocol.ts';
import { respond, type Deps } from '../server/src/http.ts';
import { enter, FRESH_MS, MAX_MISSES, MAX_ROOMS, MAX_ROOMS_PER_IP, MISS_MS, release, reserve, sourceOf, type Misses } from '../server/src/registry.ts';
import { FakeStorage } from './room.ts';

const alive = async (): Promise<boolean> => true;
const made = async (storage: FakeStorage, from: string, now = 0): Promise<string> => {
  const place = await reserve(storage, alive, from, now);
  assert.ok(place.ok);
  return place.code;
};

test('коды — длинные, без похожих знаков и разные', async () => {
  const storage = new FakeStorage(), codes = new Set<string>();
  for (let i = 0; i < MAX_ROOMS; i++) codes.add(await made(storage, `дом ${i}`));
  assert.equal(codes.size, MAX_ROOMS);
  for (const code of codes) assert.match(code, CODE_PATTERN);
  for (const like of 'O0I1L') assert.doesNotMatch(`ABCDEFGHJ${like}`, CODE_PATTERN);
});

test('комнат — не больше предела всего и с одного адреса; умершая место освобождает', async () => {
  const storage = new FakeStorage();
  const mine: string[] = [];
  for (let i = 0; i < MAX_ROOMS_PER_IP; i++) mine.push(await made(storage, 'я'));
  assert.equal((await reserve(storage, alive, 'я', 0)).ok, false);
  await release(storage, mine[0]!);
  await made(storage, 'я');
  for (let i = MAX_ROOMS_PER_IP; i < MAX_ROOMS; i++) await made(storage, `дом ${i}`);
  assert.equal((await reserve(storage, alive, 'ещё', 0)).ok, false);
  // Весть о конце комнаты потерялась — у предела спрашивают каждую, кроме только что заведённых.
  const dead = async (code: string): Promise<boolean> => code !== mine[1];
  assert.equal((await reserve(storage, dead, 'ещё', FRESH_MS / 2)).ok, false);
  assert.equal((await reserve(storage, dead, 'ещё', FRESH_MS * 2)).ok, true);
});

test('перебор кодов: после предела попыток не пускает и верный код, пока не пройдёт срок', async () => {
  const storage = new FakeStorage(), misses: Misses = new Map(), code = await made(storage, 'я');
  for (let i = 0; i < MAX_MISSES; i++) assert.equal(await enter(storage, misses, `МИМО${i}`, 'чужой', i), 'none');
  assert.equal(await enter(storage, misses, code, 'чужой', 100), 'wait');
  assert.equal(await enter(storage, misses, code, 'друг', 100), 'ok');
  assert.equal(await enter(storage, misses, code, 'чужой', MISS_MS + 1), 'ok');
});

test('IPv6: весь дом — один адрес', () => {
  assert.equal(sourceOf('2001:db8:1:2:aaaa::1'), sourceOf('2001:db8:1:2:bbbb:1:2:3'));
  assert.equal(sourceOf('2001:db8::1'), '2001:db8:0:0');
  assert.notEqual(sourceOf('2001:db8:1:3::1'), sourceOf('2001:db8:1:2::1'));
  assert.equal(sourceOf('10.0.0.1'), '10.0.0.1');
  assert.equal(sourceOf(null), 'unknown');
});

test('адреса: страница — странице, комнаты — комнатам, кривой код никого не будит', async () => {
  const calls: string[] = [], code = 'ABCDEFGHJK', note = (what: string) => { calls.push(what); return new Response(what); };
  const deps: Deps = {
    reserve: async () => ({ ok: true, code }), create: async () => 'ключ', release: async () => { note('release'); },
    enter: async (asked) => { note('enter'); return asked === code ? 'ok' : 'none'; },
    connect: async (asked) => note(`connect ${asked}`), refuse: (why) => note(`refuse ${why}`), page: async () => note('page'),
  };
  const ask = async (path: string, init: RequestInit = {}): Promise<Response> => {
    calls.length = 0;
    return respond(new Request(`https://igra.example${path}`, init), deps);
  };
  // Upgrade — запретный заголовок для Request в Node, на сервере он есть.
  const socket = async (path: string): Promise<string[]> => {
    calls.length = 0;
    await respond({ url: `https://igra.example${path}`, method: 'GET', headers: new Map([['Upgrade', 'websocket']]) } as unknown as Request, deps);
    return [...calls];
  };
  await ask('/'); assert.deepEqual(calls, ['page']);
  await ask('/apiary'); assert.deepEqual(calls, ['page']);
  const created = await ask(`${ROOMS_PATH}?v=${PROTOCOL_VERSION}`, { method: 'POST' });
  assert.equal(created.headers.get('Access-Control-Allow-Origin'), '*', 'приложение открыто не с этого адреса');
  assert.deepEqual(await created.json(), { v: PROTOCOL_VERSION, code, key: 'ключ' });
  assert.equal((await ask(`${ROOMS_PATH}?v=0`, { method: 'POST' })).status, 400);
  assert.equal((await ask(ROOMS_PATH)).status, 405);
  assert.equal((await ask('/api/secret')).status, 404);
  assert.equal((await ask(`${ROOMS_PATH}/${code}`)).status, 426);
  assert.deepEqual(await socket(`${ROOMS_PATH}/${code.toLowerCase()}`), ['enter', `connect ${code}`]);
  assert.deepEqual(await socket(`${ROOMS_PATH}/ABCDEFGHJM`), ['enter', 'refuse none']);
  assert.deepEqual(await socket(`${ROOMS_PATH}/коротко`), ['refuse none']);
  deps.create = async () => null;
  assert.equal((await ask(`${ROOMS_PATH}?v=${PROTOCOL_VERSION}`, { method: 'POST' })).status, 500);
  assert.deepEqual(calls, ['release']);
});
