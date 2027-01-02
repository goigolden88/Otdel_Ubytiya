// Телефон в комнате: соединение, возврат, очередь шагов и поле со своего места. Сервер настоящий, сеть —
// в памяти: сообщение доходит, когда тест скажет.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ME, sit } from '../src/party.ts';
import { codeFrom, hashOf, linkOf, serverOf, socketUrl, spelled } from '../src/room/address.ts';
import { roomMemory } from '../src/room/memory.ts';
import { AWAY_MS, CLOSE_REPLACED, IDLE_MS, type RoomMove } from '../src/room/protocol.ts';
import { enter, guestsOf, type Session, type Socket } from '../src/room/session.ts';
import { legalMoves } from '../src/rules/moves.ts';
import { createRandom, type Random } from '../src/rules/random.ts';
import type { Game } from '../src/rules/types.ts';
import { gameScreen } from '../src/ui/game.ts';
import { fromSeat, layout } from '../src/ui/map/layout.ts';
import { hallScreen, noteOf } from '../src/ui/room.ts';
import { byGender, chief, shortName } from '../src/ui/words.ts';
import * as room from '../server/src/room.ts';
import { installClock, installDom, show } from './dom.ts';
import { FakePeer, FakeRoom, type Phone } from './room.ts';

installDom();
Object.assign(globalThis, { location: { protocol: 'https:', origin: 'https://игра' } });

// Провод телефона: что послано — ждёт deliver(), ответы приходят сразу.
class Wire implements Socket {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  sent: string[] = [];
  peer: FakePeer;
  readonly table: FakeRoom;
  constructor(table: FakeRoom) {
    this.table = table;
    const phone = { take: (text: string) => this.onmessage?.({ data: text }), peer: null as FakePeer | null };
    this.peer = phone.peer = new FakePeer(phone as unknown as Phone);
    const close = this.peer.close.bind(this.peer);
    this.peer.close = (code, reason) => {
      const first = !this.peer.closed;
      close(code, reason);
      if (first) queueMicrotask(() => this.onclose?.({ code }));
    };
  }
  async connect(): Promise<void> {
    this.table.peers.push(this.peer);
    this.peer.seen = this.peer.at = this.table.now;
    await room.open(this.table.env, this.peer, this.table.now);
    this.onopen?.();
  }
  send(text: string): void { this.sent.push(text); }
  close(): void {
    if (this.peer.closed) return;
    this.peer.closed = { code: 1000, reason: '' };
    void room.close(this.table.env, this.peer, this.table.now);
  }
}

// Тест упал посреди партии — соединения всё равно закрыть: их часы не дали бы ему кончиться.
const opened: Session[] = [];
afterEach(() => {
  for (const one of opened.splice(0)) one.close();
  sit();
});

class Player {
  wires: Wire[] = [];
  keys: string[] = [];
  forgot = 0;
  session: Session;
  constructor(table: FakeRoom, key: string | null, name: string) {
    this.session = enter('ABCDEFGHJK', key, name, { changed() {}, kept: (one) => { this.keys.push(one); }, lost: () => { this.forgot++; } }, () => {
      const wire = new Wire(table);
      this.wires.push(wire);
      return wire;
    });
    opened.push(this.session);
  }
  get wire(): Wire { return this.wires[this.wires.length - 1]!; }
  get game(): Game { return this.session.party()!.game; }
  // Дойти до последнего, что прислал сервер.
  catchUp(): void {
    const party = this.session.party();
    if (party?.link!.has()) party.game = party.link!.take(true)!;
  }
  async deliver(): Promise<void> {
    for (const text of this.wire.sent.splice(0)) await room.message(this.wire.table.env, this.wire.peer, text, this.wire.table.now);
  }
}

async function party(names: readonly string[], players: number, seed = 1): Promise<{ table: FakeRoom; all: Player[] }> {
  const table = new FakeRoom(seed), key = await room.create(table.env, 'ABCDEFGHJK', table.now), all: Player[] = [];
  for (const [i, name] of names.entries()) {
    const one = new Player(table, i ? null : key, name);
    all.push(one);
    await one.wire.connect();
    if (i) {
      assert.equal(one.session.phase(), 'entry');
      one.session.join(name);
    }
    await one.deliver();
    assert.equal(one.session.phase(), 'in');
  }
  all[0]!.session.say({ type: 'setup', players: players as 4 });
  all[0]!.session.say({ type: 'start' });
  await all[0]!.deliver();
  return { table, all };
}
const does = { moved() {}, title() {}, protocol() {}, rules() {}, report() {}, ask() {}, answered() {} };
const sitAs = ({ session }: Player): void => sit(session.seat(), session.guests());

function reply(g: Game, random: Random): RoomMove {
  if (g.ask!.kind === 'consent' && g.ask!.seat === g.ask!.from) return { kind: 'pay', pay: true };
  const all = legalMoves(g).filter((m) => m.kind !== 'consent' || m.answer !== 'noDeal'), sign = all.find((m) => m.kind === 'sign');
  random.state = (random.state * 1103515245 + 12345) >>> 0;
  return random.state % 3 ? sign ?? all[random.state % all.length]! : all[random.state % all.length]!;
}

test('код: из ссылки, из адреса и набранный руками; чужое — не код', () => {
  for (const text of ['ABCDE FGHJK', 'abcde-fghjk', ' ABCDEFGHJK ', hashOf('ABCDEFGHJK'), linkOf('https://a.b', 'ABCDEFGHJK'), 'смотри: https://a.b/?seed=7#komnata=abcdefghjk !']) {
    assert.equal(codeFrom(text), 'ABCDEFGHJK', text);
  }
  for (const text of ['', 'ABCDEFGHJ', 'ABCDEFGHJKL', 'ABCDEFGH10', '#rules-actions']) assert.equal(codeFrom(text), null, text);
  assert.equal(spelled('ABCDEFGHJK'), 'ABCDE FGHJK');
});

test('сервер: странице — свой адрес, приложению и файлу — постоянный', () => {
  const web = { protocol: 'https:', origin: 'https://свой' };
  assert.equal(serverOf(web, false), 'https://свой');
  const home = serverOf(web, true);
  assert.match(home, /^https:\/\/otdel-ubytiya\./);
  assert.equal(serverOf({ protocol: 'file:', origin: 'null' }, false), home);
  assert.equal(socketUrl('http://127.0.0.1:8787', 'КОД'), 'ws://127.0.0.1:8787/api/rooms/КОД');
  assert.ok(socketUrl(home, 'КОД').startsWith('wss://'));
});

test('память о комнатах: ключ по коду, свежая — последняя, старая забыта; своей партии не касается', () => {
  const data = new Map([['ou_game', 'партия']]);
  Object.assign(globalThis, { localStorage: { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } } });
  let now = 0;
  const memory = roomMemory(() => now);
  assert.equal(memory.last(), null);
  memory.call('Лена');
  memory.keep('A', 'ключ A');
  now += 1000;
  memory.keep('B', 'ключ B');
  assert.deepEqual([memory.key('A'), memory.key('B'), memory.last(), roomMemory(() => now).name()], ['ключ A', 'ключ B', 'B', 'Лена']);
  memory.forget('B');
  assert.deepEqual([memory.key('B'), memory.last()], [null, 'A']);
  now += 25 * 60 * 60_000;
  assert.equal(memory.key('A'), null);
  assert.equal(data.get('ou_game'), 'партия');
  for (const bad of ['{', '[]', '{"name":1}', '{"name":"я","seats":[null,{"code":1}]}']) {
    data.set('ou_rooms', bad);
    assert.equal(roomMemory().last(), null, bad);
  }
});

test('карта повёрнута к своему участку: он внизу, а по кругу — те же соседи', () => {
  for (const wide of [false, true]) {
    for (const n of [3, 4, 5, 6]) {
      const base = wide ? layout(1000, 745, true, n - 1, 3) : layout(360, 470, false, n - 1, 3);
      for (let me = 0; me < n; me++) {
        const { districts } = fromSeat(base, me);
        assert.equal(districts.reduce((low, one, seat) => (one.y > districts[low]!.y ? seat : low), 0), me);
        assert.equal(districts[(me + 1) % n], base.districts[1]);
      }
    }
  }
});

test('имена за столом: одинаковые различает номер, род — по имени, без имени — начальник участка', () => {
  const person = (name: string, seat: number, more = {}) => ({ name, seat, wish: null, host: false, online: true, bot: false, ...more });
  const guests = guestsOf({ players: 5, people: [person('Саша', 3), person('Саша', 1, { online: false }), person('Лена', 0, { bot: true }), person('', 4)] });
  assert.deepEqual(guests, [{ name: 'Лена', away: 'bot' }, { name: 'Саша 2', away: 'lost' }, null, { name: 'Саша', away: null }, { name: '', away: null }]);
  const g = { players: 5 as const, faces: [0, 1, 2, 3, 4] };
  sit(3, guests);
  assert.deepEqual([0, 1, 2, 3, 4].map((seat) => chief(seat, g)), ['Лена', 'Саша 2', 'Сова', 'Вы', 'Цапля']);
  const named = (name: string): string => {
    sit(1, [{ name, away: null }]);
    return byGender(0, g, 'должен', 'должна');
  };
  assert.deepEqual(['Лена', 'Юля', 'Илья', 'Серёжа', 'Олег', 'Nick'].map(named), ['должна', 'должна', 'должен', 'должен', 'должен', 'должен']);
  assert.equal(shortName('Константин Великий'), 'Константин…');
  sit();
});

for (const [people, players] of [[2, 2], [3, 4], [6, 6]] as const) {
  test(`партия в комнате до отчёта, людей ${people} из ${players}: поле у каждого — со своего места`, async () => {
    const names = ['Аня', 'Борис', 'Вера', 'Глеб', 'Даша', 'Егор'].slice(0, people), { all } = await party(names, players, people), random = createRandom(7);
    const seats = all.map(({ session }) => session.seat());
    assert.equal(new Set(seats).size, people);
    assert.ok(people === 2 || seats.some((seat) => seat > 1), 'места — не по порядку прихода');
    for (let n = 0; all.some((one) => !one.game.result); n++) {
      assert.ok(n < 3000, 'партия не кончается');
      const asked = all.filter((one) => one.session.asked());
      assert.equal(asked.length, 1, 'спрашивают одного');
      if (n % 7 === 0 || asked[0]!.game.ask!.kind !== 'turn') {
        for (const one of all) {
          sitAs(one);
          assert.equal(ME, one.session.seat());
          const page = show(gameScreen(one.session.party()!, does)), html = page.html();
          assert.ok(page.has(`yard-${ME}`) && page.has(`place-d${ME}`));
          assert.ok(html.includes(`Ваш участок «${['Опушка', 'Овраг', 'Болото', 'Бурелом', 'Просека', 'Камыши'][one.game.faces![ME]!]}»: баллы ${String(one.game.districts[ME]!.points).replace('-', '−')}`), 'свой участок — свой');
          assert.ok(!html.includes('undefined') && !html.includes('NaN'));
          const step = page.html().match(/data-step|"step":"([a-zA-Z]+)"/)?.[1];
          if (['consent', 'pay', 'gamble', 'seal', 'safeSeal', 'defence', 'take'].includes(step ?? '')) assert.equal(one, asked[0], `окно «${step}» у того, кого не спрашивают`);
          for (const other of all) if (other !== one && other.session.seat() < players) assert.ok(html.includes(names[all.indexOf(other)]!), 'соседа зовут по имени');
        }
      }
      const one = asked[0]!;
      one.session.party()!.link!.send(reply(one.game, random));
      await one.deliver();
      assert.equal(one.session.text(), '', 'сервер принял');
      for (const each of all) each.catchUp();
    }
    assert.deepEqual(all.map((one) => one.game.result), all.map(() => all[0]!.game.result));
    });
}

test('ход уходит один раз: до ответа кнопки закрыты; отказ их открывает', async () => {
  const clock = installClock();
  const { table, all } = await party(['Аня', 'Борис'], 3, 4), random = createRandom(3);
  const mine = (): Player | undefined => all.find((one) => one.game.ask?.kind === 'turn' && one.game.ask.seat === one.session.seat() && one.game.turn!.actions > 0);
  while (!mine()) {
    const one = all.find((each) => each.session.asked())!;
    one.session.party()!.link!.send(reply(one.game, random));
    await one.deliver();
    for (const each of all) each.catchUp();
  }
  const one = mine()!, party_ = one.session.party()!;
  party_.read = party_.game.quarter;
  sitAs(one);
  const page = show(gameScreen(party_, does));
  clock.pass(3000);
  page.press('endTurn');
  clock.pass(1000);
  if (page.has('endAnyway')) page.press('endAnyway');
  const turn = one.game;
  assert.equal(one.wire.sent.length, 1);
  assert.match(page.html(), /field[^"]* locked/);
  page.press(page.has('endAnyway') ? 'endAnyway' : 'endTurn');
  assert.equal(one.wire.sent.length, 1, 'второе нажатие до ответа ничего не шлёт');
  assert.equal(one.game, turn, 'сам телефон партию не двигает');
  // Сервер споткнулся: партия прежняя, ответить можно снова.
  const text = one.wire.sent.pop()!, { put } = table.storage;
  table.storage.put = async () => { throw new Error('проба'); };
  const { error } = console;
  console.error = () => {};
  await room.message(table.env, one.wire.peer, text, table.now);
  console.error = error;
  table.storage.put = put;
  assert.match(one.session.text(), /сломалось/);
  assert.doesNotMatch(page.html(), /field[^"]* locked/);
  page.press(page.has('endAnyway') ? 'endAnyway' : 'endTurn');
  clock.pass(1000);
  if (!one.wire.sent.length) page.press('endAnyway');
  await one.deliver();
  assert.notEqual(one.game, turn, 'ответ принят — поле пошло дальше');
  clock.stop();
});

test('молчал с открытым окном — ответил бот: окно о прошлом закрыто, сказано об этом; «Я здесь» — снова сам', async () => {
  const clock = installClock(), { table, all } = await party(['Аня', 'Борис'], 3, 4), random = createRandom(3);
  while (!all.some((one) => one.game.ask?.kind === 'turn' && one.session.asked())) {
    const one = all.find((each) => each.session.asked())!;
    one.session.party()!.link!.send(reply(one.game, random));
    await one.deliver();
    for (const each of all) each.catchUp();
  }
  const one = all.find((each) => each.session.asked())!, mine = one.session.party()!, was = one.game;
  mine.read = was.quarter;
  sitAs(one);
  const page = show(gameScreen(mine, does));
  clock.pass(3000);
  page.press('place-d' + ME);
  const raid = ['folder', 'meeting-0'].find((id) => page.can(id));
  assert.ok(raid, 'есть чем открыть окно');
  page.press(raid);
  assert.ok(page.has('window'));
  await table.wait(IDLE_MS + 60_000);
  assert.notEqual(one.game, was);
  assert.ok(!page.has('window') || page.html().includes('"step":"card"'), 'окна прошлого вопроса нет');
  const note = (): string => noteOf(one.session, false, { here: () => one.session.say({ type: 'back' }), read() {}, party() {} })?.words ?? '';
  assert.match(note(), /за вас ходит бот/);
  one.session.say({ type: 'back' });
  await one.deliver();
  assert.equal(note(), '');
  clock.stop();
});

test('просьба с карты: сосед хочет печать — спросили просившего, ответил — окно закрыто и сказан итог', async () => {
  for (const pay of [true, false]) {
    const clock = installClock(), { all } = await party(['Аня', 'Борис'], 2, 6), random = createRandom(9);
    // Мой ход, и есть кого попросить: сосед — человек, печать у меня есть.
    const offer = (one: Player) => (one.session.asked() && one.game.ask!.kind === 'turn' && one.game.districts[one.session.seat()]!.seals > 0
      ? legalMoves(one.game).flatMap((m) => (m.kind === 'move' && !m.note && m.to < 2 ? [m] : []))[0] : undefined);
    let n = 0;
    while (!all.some(offer)) {
      assert.ok(++n < 400, 'такого хода не случилось');
      const one = all.find((each) => each.session.asked())!;
      one.session.party()!.link!.send(reply(one.game, random));
      await one.deliver();
      for (const each of all) each.catchUp();
    }
    const one = all.find(offer)!, host = all.find((each) => each !== one)!, { case: id, to } = offer(one)!, { contracts } = one.game.districts[one.session.seat()]!;
    one.session.party()!.read = one.game.quarter;
    sitAs(one);
    const page = show(gameScreen(one.session.party()!, does));
    clock.pass(3000);
    page.press(`piece-${id}`);
    clock.pass(1000);
    page.press(`go-move-${to}`);
    clock.pass(1000);
    if (page.has('dealGo')) page.press('dealGo');
    await one.deliver();
    assert.match(page.text('turnLine'), /принять ли зверя/);
    host.catchUp();
    host.session.party()!.link!.send({ kind: 'consent', answer: 'fee' });
    await host.deliver();
    assert.ok(page.has('giveSeal'), 'спрашивают просившего');
    clock.pass(1000);
    page.press(pay ? 'giveSeal' : 'keepSeal');
    await one.deliver();
    assert.ok(!page.has('window'), 'окно закрылось');
    assert.equal(one.game.districts[one.session.seat()]!.contracts, contracts + Number(pay));
    assert.match(page.text('turnLine'), pay ? /Договор №/ : /Сосед отказал/);
    clock.stop();
    for (const each of all) each.session.close();
  }
});

test('обрыв: возвращается сам, с ключом, на то же место; ходить без связи нельзя', async () => {
  const { table, all } = await party(['Аня', 'Борис'], 4, 2), guest = all[1]!, seat = guest.session.seat(), before = structuredClone({ ...guest.game });
  guest.wire.peer.closed = { code: 1006, reason: '' };
  await room.close(table.env, guest.wire.peer, table.now);
  guest.wire.onclose!({ code: 1006 });
  assert.equal(guest.session.online(), false);
  assert.equal(guest.session.party()!.link!.ready(), false);
  assert.equal(all[0]!.session.guests()[seat]!.away, 'lost');
  guest.session.woke();
  assert.equal(guest.wires.length, 2, 'сеть вернулась — не ждёт своего срока');
  await guest.wire.connect();
  await guest.deliver();
  assert.deepEqual([guest.session.online(), guest.session.seat(), guest.session.stood()], [true, seat, false]);
  assert.deepEqual(guest.game, before);
  assert.equal(all[0]!.session.guests()[seat]!.away, null);

  guest.wire.close();
  guest.wire.onclose!({ code: 1006 });
  await table.wait(AWAY_MS + 31_000);
  assert.equal(all[0]!.session.guests()[seat]!.away, 'bot');
  guest.session.woke();
  await guest.wire.connect();
  await guest.deliver();
  assert.equal(guest.session.stood(), true, 'за него ходил бот');
});

test('вторая вкладка: первая уступает и сама не возвращается; выгнанный ключ — снова вход', async () => {
  const { table, all } = await party(['Аня', 'Борис'], 4, 2), guest = all[1]!, key = guest.keys[0]!;
  const second = new Player(table, key, '');
  await second.wire.connect();
  await second.deliver();
  await new Promise((done) => setTimeout(done));
  assert.equal(guest.wires[0]!.peer.closed!.code, CLOSE_REPLACED);
  assert.deepEqual([guest.session.phase(), guest.wires.length], ['elsewhere', 1]);
  guest.session.woke();
  assert.equal(guest.wires.length, 1, 'пока человек не попросил — не отнимает');
  assert.equal(second.session.seat(), guest.session.seat());

  const wrong = new Player(table, 'чужой', 'Вера');
  await wrong.wire.connect();
  await wrong.deliver();
  assert.deepEqual([wrong.session.phase(), wrong.forgot], ['entry', 1]);
  wrong.session.join('Вера');
  await wrong.deliver();
  assert.equal(wrong.session.phase(), 'in', 'вошла новой — на место бота');
  assert.ok(wrong.session.party());
});

test('зал: начинает хозяин, гость ждёт его; занятый участок не взять', async () => {
  const table = new FakeRoom(3), key = await room.create(table.env, 'ABCDEFGHJK', table.now), host = new Player(table, key, 'Аня'), guest = new Player(table, null, '');
  await host.wire.connect();
  await host.deliver();
  await guest.wire.connect();
  guest.session.join('');
  guest.session.say({ type: 'me', face: 2 });
  await guest.deliver();
  const hall = (one: Player) => show(hallScreen(one.session, 'https://игра', '', true, { share() {}, start() {}, leave() {}, rules() {}, report: null, advise() {} }));
  const a = hall(host);
  assert.ok(a.can('startRoom') && !a.can('own2') && a.can('own1') && a.can('players4') && !a.has('waitHost'));
  assert.match(a.text('guests'), /Аня.*Без имени.*«Болото»/);
  assert.equal(a.text('roomLink'), 'https://игра/#komnata=ABCDEFGHJK');
  const b = hall(guest);
  assert.ok(!b.has('startRoom') && !b.has('players4') && b.can('own2'));
  assert.match(b.text('waitHost'), /Аня/);
});
