// Комната: целая партия через сервер, чужие тайны, обрыв и возврат, повторы, пределы.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import type { BotStyle } from '../src/data/bots.ts';
import { AWAY_MS, IDLE_MS, MAX_MESSAGE, PROTOCOL_VERSION, SILENT_MS, type RoomMove } from '../src/room/protocol.ts';
import { gameOf, type StateMessage } from '../src/room/view.ts';
import { advise } from '../src/rules/advice.ts';
import { act } from '../src/rules/game.ts';
import { legalMoves, whyNot } from '../src/rules/moves.ts';
import { below, createRandom, next, type Random } from '../src/rules/random.ts';
import type { Case, Game, LogEntry, Move } from '../src/rules/types.ts';
import { ABANDONED_MS, alarm, create, EMPTY_MS, MAX_PEERS, stateView, UNUSED_MS } from '../server/src/room.ts';
import { answer, asked, newParty, type Party } from '../server/src/table.ts';
import { anyMove, FakeRoom, Phone, seated, type Sent } from './room.ts';

// ── Сторож тайн: смотрит на присланное и знает о виде сообщений сам, а не из view.ts ──

const TABLE = ['players', 'faces', 'quarter', 'event', 'board', 'discard', 'zones', 'queue', 'turn', 'ask', 'answers', 'result', 'inbox', 'districts', 'pay'];
const DISTRICT = ['bans', 'open', 'residents', 'seals', 'points', 'departed', 'streak', 'contracts', 'folders', 'doors', 'forced', 'veto', 'fewerActions',
  'hosted', 'owes', 'branded', 'plan', 'planDone', 'safe', 'hand'];
const SHAPE: Record<Sent['type'], string[]> = {
  hall: ['stage', 'players', 'people', 'you'], welcome: ['key', 'stood'], state: ['n', 'you', 'table', 'log', 'rules'], error: ['code', 'text'], ended: ['text'],
};
const NEVER = ['seed', 'random', 'deck', 'words', 'word', 'styles', 'style', 'nextCase', 'dice', 'key', 'since'];

function leaks(msg: Sent, seat: number | null, strangers: readonly string[]): string[] {
  const out: string[] = [], text = JSON.stringify(msg);
  for (const key of strangers) if (text.includes(key)) out.push('чужой ключ');
  const extra = (given: object, allowed: readonly string[], where: string): void => {
    for (const key of Object.keys(given)) if (!allowed.includes(key)) out.push(`${where}: лишнее поле ${key}`);
  };
  extra(msg, ['v', 'type', ...SHAPE[msg.type]], msg.type);
  const walk = (value: unknown, path: string): void => {
    if (!value || typeof value !== 'object') return;
    for (const [key, inner] of Object.entries(value)) {
      if (NEVER.includes(key) && path) out.push(`${path}.${key}`);
      walk(inner, `${path}.${key}`);
    }
  };
  walk(msg.type === 'state' ? { ...msg, rules: null } : msg, msg.type === 'welcome' ? '' : msg.type);
  if (msg.type === 'hall') for (const p of msg.people) extra(p, ['name', 'wish', 'seat', 'host', 'online', 'bot'], 'человек');
  if (msg.type !== 'state') return out;
  const { table, log } = msg, over = table.result !== null;
  if (msg.you !== seat) out.push('партия чужого места');
  extra(table, TABLE, 'партия');
  if (typeof table.inbox !== 'number') out.push('порядок «Входящих»');
  table.districts.forEach((d, i) => {
    extra(d, DISTRICT, 'участок');
    if (i === seat) return;
    if (d.plan !== null || d.planDone !== 0) out.push(`план места ${i}`);
    if (!over && d.safe !== null) out.push(`сейф места ${i}`);
    if (d.hand.some((held) => held && !held.open)) out.push(`рука места ${i}`);
  });
  // Сейфы открываются с концом партии, как и на одном телефоне.
  for (const e of over ? [] : log.entries) {
    if ((e.kind === 'safe' || e.kind === 'inbox') && e.seat !== seat) out.push(`протокол: ${e.kind} места ${e.seat}`);
    if (e.kind === 'seized' && e.seat !== seat && e.from !== seat) out.push('протокол: что изъято');
    if (e.kind === 'burnt') out.push('протокол: рука до конца партии');
  }
  return out;
}

function checkPhones(phones: readonly Phone[]): void {
  for (const phone of phones) {
    const strangers = phones.filter((p) => p !== phone).map((p) => p.key!);
    let seat: number | null = null;         // в новой партии место другое: о нём говорит hall перед ней
    for (const msg of phone.all) {
      if (msg.type === 'hall' && msg.you !== null) seat = msg.people[msg.you]!.seat;
      assert.deepEqual(leaks(msg, seat, strangers), []);
    }
  }
}

// Та же партия, где всё, чего место знать не должно, — другое.
function twin(party: Party, me: number): Party {
  const g = structuredClone(party.game), other = (seat: number) => seat !== me;
  const swap = <T>(list: readonly T[], from: number): T[] => [...list.slice(0, from), ...list.slice(from).reverse()];
  const rename = (e: LogEntry): LogEntry =>
    (e.kind === 'safe' && other(e.seat) ? { ...e, folder: !e.folder, folders: e.folders + 1 }
      : e.kind === 'inbox' && other(e.seat) ? { ...e, order: e.order === 'void' ? 'candy' : 'void' }
        : e.kind === 'seized' && other(e.seat) && other(e.from) ? { ...e, order: e.order === 'void' ? 'candy' : 'void' } : e);
  g.districts.forEach((d, seat) => {
    if (!other(seat) || g.result) return;
    Object.assign(d, {
      plan: d.plan && (d.plan === 'tail' ? 'moult' : 'tail'), planDone: d.planDone + 1, safe: d.safe + 1,
      hand: [...d.hand.filter((h) => !h.open).map(({ order }) => ({ order: order === 'void' ? 'candy' : 'void', open: false })), ...d.hand.filter((h) => h.open)],
    });
  });
  return {
    ...party, styles: party.styles.map((): BotStyle => 'novice'),
    game: {
      ...g, seed: g.seed + 1, random: { state: g.random.state + 1 }, nextCase: g.nextCase + 1, words: g.words!.map((w) => (w === 'never' ? 'honest' : 'never')),
      deck: swap(g.deck, g.quarter), inbox: [...g.inbox].reverse(), log: g.result ? g.log : g.log.map(rename),
    },
  };
}

// ── Целая партия ──

// Что телефон знает, того и хватает: те же ходы, те же отказы, тот же совет, что и у сервера.
function checkView(party: Party, phone: Phone, random: Random): void {
  const { game } = party, seen = phone.game!;
  if (party.pay) return;
  const moves = legalMoves(game);
  assert.deepEqual(legalMoves(seen), moves);
  assert.deepEqual(advise(seen, new Set()), advise(game, new Set()));
  const ids = [...game.zones.flat(), ...game.districts.flatMap((d) => d.open)].map((c) => c.id), id = ids[below(random, ids.length)] ?? 1, to = below(random, 7);
  const odd: Move[] = [
    { kind: 'sign', case: id }, { kind: 'force', case: id }, { kind: 'move', case: id, to }, { kind: 'move', case: id, to, note: true }, { kind: 'send', case: id, to },
    { kind: 'complaint', target: to, safe: true }, { kind: 'door', folder: true }, { kind: 'take', place: to }, { kind: 'take', place: null },
    { kind: 'play', order: 'seize', target: to }, { kind: 'play', order: 'trip', case: id, to }, { kind: 'play', order: 'certificate', case: id },
    { kind: 'repay', case: id }, { kind: 'consent', answer: 'fee' }, { kind: 'raid', zone: to },
  ];
  for (const move of odd) assert.equal(whyNot(seen, move), whyNot(game, move));
}

interface Played { asks: Set<string>; table: FakeRoom; phones: Phone[] }

async function play(people: number, players: number, seed: number, before?: (phone: Phone, table: FakeRoom, turn: number) => Promise<void>): Promise<Played> {
  const { table, phones } = await seated(people, players, seed), random = createRandom(seed * 7919), asks = new Set<string>();
  for (let turn = 0; ; turn++) {
    assert.ok(turn < 3000, 'партия кончается');
    const { party, people: list } = await table.record();
    for (const phone of phones) {
      if (!phone.peer) continue;
      assert.equal(phone.state!.n, party!.n);
      assert.deepEqual(phone.game!.result, party!.game.result);
      // Ни одна чужая тайна на присланное не влияет.
      assert.equal(JSON.stringify(stateView(twin(party!, phone.seat), null, phone.seat)), JSON.stringify(stateView(party!, null, phone.seat)));
    }
    if (party!.game.result) return { asks, table, phones };
    const seat = asked(party!), phone = phones.find((p) => p.key === list.find((one) => one.seat === seat)?.key)!;
    assert.ok(phone, 'спрашивают человека: за ботов сервер ответил сам');
    await before?.(phone, table, turn);
    if (!phone.peer) continue;
    if (!phone.asked) continue;             // пока его не было, ответил бот
    const { ask } = phone.game!;
    asks.add(phone.state!.table.pay ? 'pay' : ask!.kind === 'consent' ? `consent ${ask!.order ?? (ask!.note ? 'note' : 'plain')}` : ask!.kind);
    checkView((await table.record()).party!, phone, random);
    const move = anyMove(phone, random), n = phone.state!.n, stranger = phones.find((p) => p !== phone && p.peer);
    if (stranger) {
      await stranger.move(move);
      assert.equal(stranger.last('error')!.text, 'Сейчас спрашивают не вас');
      assert.equal((await table.record()).party!.n, n);
    }
    await phone.move(move, n);
    assert.ok((await table.record()).party!.n > n, `ход не принят: ${JSON.stringify(move)} ${phone.last('error')?.text}`);
    table.now += 1000;
  }
}

const everAsked = new Set<string>();
for (const [people, players] of [[2, 2], [4, 4], [6, 6], [2, 5]] as const) {
  test(`целая партия: людей ${people}, участков ${players} — до отчёта, и чужих тайн ни у кого`, async () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const { asks, phones, table } = await play(people, players, seed);
      for (const ask of asks) everAsked.add(ask);
      checkPhones(phones);
      const { party } = await table.record();
      for (const phone of phones) {
        assert.deepEqual(phone.game!.log, party!.game.log, 'протокол дошёл целиком');
        assert.equal(phone.hall!.stage, 'over');
      }
    }
  });
}

test('вне своего хода спрашивают того, кого надо: все виды вопросов прошли через людей', () => {
  const wanted = ['turn', 'take', 'risk', 'rollSeal', 'auditSeal', 'consent plain', 'consent note', 'consent trip', 'consent candy', 'pay'];
  assert.deepEqual(wanted.filter((ask) => !everAsked.has(ask)), []);
});

// ── Сторож ловит ──

test('подложенная тайна видна сторожу — каждая', async () => {
  const { table, phones } = await seated(2, 4, 5), [phone, other] = phones as [Phone, Phone];
  const me = phone.seat, him = other.seat, clean = phone.last('state')!;
  const planted = (spoil: (msg: any, truth: Party) => void, party: Party): string[] => {
    const msg = structuredClone(clean);
    spoil(msg, party);
    return leaks(msg, me, [other.key!]);
  };
  const { party } = await table.record();
  assert.deepEqual(planted(() => {}, party!), []);
  const plants: ((msg: any, truth: Party) => void)[] = [
    (msg, { game }) => { msg.table.districts[him].plan = game.districts[him]!.plan; },
    (msg) => { msg.table.districts[him].safe = 0; },
    (msg) => { msg.table.districts[him].hand = [{ order: 'void', open: false }]; },
    (msg, { game }) => { msg.table.words = game.words; },
    (msg, { styles }) => { msg.table.styles = styles; },
    (msg, { game }) => { msg.table.random = game.random; },
    (msg, { game }) => { msg.table.seed = game.seed; },
    (msg, { game }) => { msg.table.deck = game.deck; },
    (msg, { game }) => { msg.table.inbox = game.inbox; },
    (msg) => { msg.log.entries.push({ kind: 'safe', seat: him, folder: true, folders: 1 }); },
    (msg) => { msg.log.entries.push({ kind: 'inbox', seat: him, order: 'void' }); },
    (msg) => { msg.log.entries.push({ kind: 'seized', seat: him, from: [0, 1, 2, 3].find((seat) => seat !== him && seat !== me), order: 'void' }); },
    (msg) => { msg.note = other.key; },
  ];
  for (const plant of plants) assert.notDeepEqual(planted(plant, party!), [], String(plant));
  for (const text of [`ключ ${other.key}`]) assert.notDeepEqual(leaks({ v: 1, type: 'error', code: 'move', text }, me, [other.key!]), []);
  // И двойник: вид, в который просочилась любая из тайн, у двойника другой.
  const secrets: ((p: Party) => unknown)[] = [
    (p) => p.game.districts[him]!.plan, (p) => p.game.districts[him]!.planDone, (p) => p.game.districts[him]!.safe, (p) => p.game.words, (p) => p.styles,
    (p) => p.game.random, (p) => p.game.seed, (p) => p.game.deck, (p) => p.game.inbox,
  ];
  for (const secret of secrets) assert.notDeepEqual(secret(twin(party!, me)), secret(party!), String(secret));
});

// Случай, где каждое число известно: list — сами числа, calls — сколько их взяли.
function counted(change: (value: number, i: number) => number = (value) => value, seed = 5): { dice: () => number; calls: () => number } {
  const random = createRandom(seed);
  let calls = 0;
  return { dice: () => change(next(random), calls++), calls: () => calls };
}
const moved = (a: readonly unknown[], b: readonly unknown[]): number => a.filter((value, i) => value !== b[i]).length;
const shift = (at: number) => (value: number, i: number): number => (i === at ? (value + 0.5) % 1 : value);

// Тасовка из одного зерна ломается перебором: угадал зерно — знаешь всё. Своё число у каждой
// перестановки меняет не больше трёх карт и ни одной другой тайны.
test('закрытое при раздаче не сходится к одному зерну: ни одно число случая не решает больше трёх карт', () => {
  const people = [0, 1].map((id) => ({ id, key: '', name: '', wish: null, seat: null, online: true, since: 0, gone: null }));
  const deal = (change?: (value: number, i: number) => number): { game: Game; calls: number } => {
    const { dice, calls } = counted(change);
    return { game: newParty(people, 4, dice, 0, 1).party.game, calls: calls() };
  };
  const base = deal(), plans = (g: Game) => g.districts.map((d) => d.plan);
  const open = (g: Game): string => JSON.stringify([g.zones, g.districts.map((d) => [d.open, d.bans]), g.board, g.deck[0]]);
  let hidden = 0;
  for (let i = 0; i < base.calls; i++) {
    const { game } = deal(shift(i));
    if (open(game) !== open(base.game)) continue; // зерно видимой раздачи
    const changed = [moved(game.deck, base.game.deck), moved(game.inbox, base.game.inbox), moved(plans(game), plans(base.game))];
    if (changed.some(Boolean)) hidden++;
    assert.ok(changed[0]! <= 3 && changed[1]! <= 3 && changed[2]! <= 1, `число ${i}: ${changed}`);
    assert.ok(changed.filter(Boolean).length <= 1, `число ${i} решает сразу несколько тайн: ${changed}`);
  }
  // Каждая карта и каждый план — от своего числа (часть перестановок одинаковых карт не видна).
  assert.ok(hidden > (base.game.inbox.length + base.game.deck.length) / 2, `закрытое решают ${hidden} чисел`);
});

test('закрытое в ходе не выводится из видимого: новый план и перемешанный сброс — своими числами', async () => {
  const { table, phones } = await seated(4, 4, 8), party = (await table.record()).party!, seat = phones[0]!.seat;
  // Выезд на дело, которое выполняет личный план: кубик видят все, новый план — никто.
  const c: Case = { id: 7777, habits: ['tail', 'moult'], thickness: 2, signs: 0 }, at = structuredClone(party);
  Object.assign(at.game, { ask: { kind: 'turn', seat }, event: null, turn: { seat, actions: 2, signed: 0, specials: [], clean: true, refused: false, played: null } });
  Object.assign(at.game.districts[seat]!, { plan: 'tail', planDone: at.game.rules.numbers.planCases - 1, open: [c], veto: {} });
  const force = (...dice: number[]): Game => {
    const after = answer(at, { kind: 'force', case: c.id }, () => true, () => dice.shift()!, 0);
    assert.ok(typeof after !== 'string');
    return after.game;
  };
  const sixes = [0, 1, 2, 3, 4, 5].map((n) => force(0.99, (n + 0.5) / 6)), plan = (g: Game) => g.districts[seat]!.plan;
  assert.equal(new Set(sixes.map(plan)).size, 6, 'при том же кубике план — любой');
  for (const g of sixes) assert.deepEqual(g.log, sixes[0]!.log);
  assert.equal(plan(force(0.7, 0.1)), plan(force(0.99, 0.1)), 'от кубика план не зависит');

  // «Входящие» кончились: сброс замешан, а следом открыты новые дела — они видны.
  const take = structuredClone(party), pile = ['void', 'candy', 'trip', 'seize', 'certificate', 'backdate', 'void', 'candy', 'trip', 'seize'] as const;
  Object.assign(take.game, { ask: { kind: 'take', seat }, turn: at.game.turn, inbox: [], discard: [...pile], quarter: 2 });
  const blind = (at?: number): Game => {
    const after = answer(take, { kind: 'take', place: null }, () => true, counted(at === undefined ? undefined : shift(at)).dice, 0);
    assert.ok(typeof after !== 'string');
    return after.game;
  };
  const cards = (g: Game): string[] => [g.districts[seat]!.hand[0]!.order, ...g.inbox], drawn = (g: Game) => JSON.stringify(g.log.filter((e) => e.kind === 'drawn'));
  const base = blind();
  assert.equal(cards(base).length, pile.length);
  let mixed = 0;
  for (let i = 0; i < pile.length - 1; i++) {
    const g = blind(i), changed = moved(cards(g), cards(base));
    if (changed) mixed++;
    assert.ok(changed <= 3, `число ${i} двигает ${changed} карт`);
    assert.equal(drawn(g), drawn(base), 'и ничего видимого');
  }
  assert.ok(mixed > 4);
});

// ── Ходы ──

test('сервер ходит той же act(): ответ места — ровно её итог при том же случае', async () => {
  const { table } = await seated(4, 4, 8), { party } = await table.record(), random = createRandom(3);
  let p = party!;
  for (let i = 0; i < 60 && p.game.ask && !p.pay; i++) {
    const moves = legalMoves(p.game).filter((m) => m.kind !== 'consent' || m.answer === 'accept'), move = moves[below(random, moves.length)]!, state = i * 7919;
    const same = createRandom(state), after = answer(p, move, () => true, () => next(same), 0);
    assert.ok(typeof after !== 'string');
    assert.deepEqual(after.game, { ...act({ ...p.game, random: { state } }, move), random: { state: 0 } });
    p = after;
  }
});

// Ведём партию, пока не спросят о том, что нужно.
async function until(wanted: (phone: Phone) => boolean, people = 4, players = 4): Promise<{ table: FakeRoom; phones: Phone[]; phone: Phone }> {
  for (let seed = 1; seed < 60; seed++) {
    const { table, phones } = await seated(people, players, seed), random = createRandom(seed);
    while (phones[0]!.game!.ask) {
      const phone = phones.find((p) => p.asked)!;
      if (wanted(phone)) return { table, phones, phone };
      await phone.move(anyMove(phone, random));
    }
  }
  return assert.fail('такого вопроса не случилось');
}

test('повтор и опоздание ход не удваивают', async () => {
  const { table, phones, phone } = await until((p) => p.game!.ask?.kind === 'turn' && legalMoves(p.game!).some((m) => m.kind === 'sign') && p.game!.turn!.actions > 1);
  const sign = legalMoves(phone.game!).find((m) => m.kind === 'sign')!, n = phone.state!.n, { actions } = phone.game!.turn!;
  await phone.move(sign, n);
  const after = (await table.record()).party!;
  assert.equal(after.game.turn!.actions, actions - 1);
  for (let i = 0; i < 3; i++) {
    await phone.move(sign, n);
    assert.equal(phone.last('error')!.code, 'late');
    assert.deepEqual((await table.record()).party, after);
    assert.equal(phone.state!.log.from, 0, 'вместе с отказом — партия целиком');
  }
  // Повтор после обрыва: ответ сервера не дошёл, телефон вернулся и прислал то же.
  await phone.drop();
  await phone.join();
  await phone.move(sign, n);
  assert.deepEqual((await table.record()).party!.game, after.game);
  // И номер из прошлой партии в новой не сработает.
  assert.ok(phones.length > 1 && phone.state!.n === after.n);
});

test('печать у человека просит человек: решает тот, кто просил переселить', async () => {
  for (const pay of [true, false]) {
    const { table, phones, phone: host } = await until((p) => p.game!.ask?.kind === 'consent' && !(p.game!.ask.order) && !p.state!.table.pay && p.game!.districts[p.game!.ask.from]!.seals > 0);
    const ask = host.game!.ask!;
    assert.ok(ask.kind === 'consent');
    const guest = phones.find((p) => p.seat === ask.from)!, seals = host.game!.districts[guest.seat]!.seals;
    await host.move({ kind: 'consent', answer: 'noDeal' });
    assert.equal(host.last('error')!.code, 'move', 'за просителя не отвечают');
    await host.move({ kind: 'consent', answer: 'fee' });
    assert.ok(guest.asked && !host.asked && guest.state!.table.pay);
    assert.equal(guest.game!.districts[guest.seat]!.seals, seals, 'печать ещё не взяли');
    await host.move({ kind: 'pay', pay: true });
    assert.equal(host.last('error')!.text, 'Сейчас спрашивают не вас');
    await guest.move({ kind: 'end' });
    assert.equal(guest.last('error')!.code, 'move');
    await guest.move({ kind: 'pay', pay });
    const entry = (await table.record()).party!.game.log.filter((e) => e.kind === 'consent').pop()!;
    assert.ok(entry.kind === 'consent' && entry.answer === (pay ? 'fee' : 'noDeal'));
  }
});

// ── Обрыв и возврат ──

test('обрыв посреди вопроса: вернулся по ключу — тот же вопрос, та же рука', async () => {
  for (const kind of ['rollSeal', 'consent', 'take']) {
    const { table, phone } = await until((p) => p.game!.ask?.kind === kind);
    const { game, state } = phone, record = await table.record();
    await phone.drop();
    await table.wait(AWAY_MS / 2);
    const again = await new Phone(table, phone.key).join();
    assert.deepEqual(again.game, game);
    assert.equal(again.state!.n, state!.n);
    assert.ok(again.asked);
    assert.deepEqual((await table.record()).party!.game, record.party!.game);
  }
});

test('целая партия с обрывами посреди вопросов: 2, 4 и 6 человек', async () => {
  for (const people of [2, 4, 6]) {
    const chance = createRandom(people);
    let drops = 0, botAnswers = 0;
    const { table, phones } = await play(people, people, 4, async (phone, t) => {
      if (next(chance) > 0.15) return;
      drops++;
      const { n } = phone.state!;
      await phone.drop(next(chance) < 0.3);
      const long = next(chance) < 0.5;
      await t.wait(long ? AWAY_MS + SILENT_MS + 40_000 : 5_000);
      if (long && (await t.record()).party!.n > n) botAnswers++;
      await phone.join();
      assert.equal(phone.me.bot, false);
    });
    assert.ok(drops > 5 && botAnswers > 0, `обрывов ${drops}, ответов бота ${botAnswers}`);
    checkPhones(phones);
    assert.ok((await table.record()).party!.game.result);
  }
});

test('ушёл дольше предела — ходит бот, вернулся — снова он; раньше предела его ждут', async () => {
  const { table, phones, phone } = await until((p) => p.game!.ask?.kind === 'turn', 2, 4), other = phones.find((p) => p !== phone)!, { n } = phone.state!;
  await phone.drop();
  const him = (): { online: boolean; bot: boolean } => other.hall!.people.find((p) => p.seat === phone.seat)!;
  assert.deepEqual([him().online, him().bot], [false, false]);
  await table.wait(AWAY_MS - 1000);
  assert.equal((await table.record()).party!.n, n);
  await table.wait(2000);
  assert.ok((await table.record()).party!.n > n);
  assert.equal(him().bot, true);
  assert.ok(other.asked || other.game!.result, 'бот довёл до вопроса тому, кто здесь');
  await phone.join();
  assert.deepEqual([him().online, him().bot], [true, false]);
  while (!phone.asked && !phone.game!.result) await other.move(anyMove(other, createRandom(1)));
  const now = (await table.record()).party!.n;
  await table.wait(AWAY_MS * 2);
  assert.equal((await table.record()).party!.n, now, 'вернулся — решает сам');
});

test('молчит на свой вопрос дольше предела — тоже бот, но последнего из людей ждут', async () => {
  const { table, phones, phone } = await until((p) => p.game!.ask?.kind === 'turn', 2, 3), { n } = phone.state!;
  await table.wait(IDLE_MS + 60_000);
  assert.ok((await table.record()).party!.n > n);
  assert.equal(phone.me.bot, true);
  await phone.say({ type: 'back' });
  assert.equal(phone.me.bot, false);
  await phones.find((p) => p !== phone)!.drop();
  await table.wait(AWAY_MS + 1000);
  const { party } = await table.record();
  await table.wait(IDLE_MS * 3);
  assert.equal((await table.record()).party!.n, party!.n);
});

test('ушли все — партия стоит; первому вернувшемуся бот не отвечает за остальных сразу', async () => {
  const { table, phones, phone } = await until((p) => p.game!.ask?.kind === 'turn', 3, 3), { n } = phone.state!;
  for (const p of phones) await p.drop();
  await table.wait(AWAY_MS * 20);
  assert.equal((await table.record()).party!.n, n);
  const first = phones.find((p) => p !== phone)!;
  await first.join();
  assert.equal((await table.record()).party!.n, n);
  await table.wait(AWAY_MS + 1000);
  assert.ok((await table.record()).party!.n > n);
});

test('«Выйти» — бот сразу, а ключ ещё действует', async () => {
  const { table, phones, phone } = await until((p) => p.game!.ask?.kind === 'turn', 2, 3), { n } = phone.state!, other = phones.find((p) => p !== phone)!;
  await phone.say({ type: 'leave' });
  assert.ok(phone.peer!.closed);
  assert.ok((await table.record()).party!.n > n);
  assert.ok(other.hall!.people.find((p) => p.seat === phone.seat)!.bot);
  await phone.join();
  assert.equal(phone.me.bot, false);
});

test('две вкладки одного места: вторая закрывает первую, место не уходит', async () => {
  const { table, phones } = await seated(2, 2), phone = phones[0]!, first = phone.peer!;
  const second = await new Phone(table, phone.key).join();
  assert.equal(first.closed!.code, 4009);
  await phone.drop();                       // закрытие прежней вкладки пришло позже
  assert.equal(second.me.online, true);
  assert.equal(phones[1]!.hall!.people.filter((p) => p.online).length, 2);
  assert.deepEqual(second.game, phone.game);
});

test('пропал молча: сервер закрытия не видел, но место освободил по сроку', async () => {
  const { table, phones } = await seated(2, 2), lost = phones[1]!;
  await lost.drop(true);
  await table.wait(SILENT_MS + 40_000);
  assert.equal(phones[0]!.hall!.people[1]!.online, false);
});

// ── До партии ──

test('комната до партии: имена, участки, хозяин, вход во время партии и ещё одна партия', async () => {
  const { table, phones } = await seated(2, 2, 3), [host, guest] = phones as [Phone, Phone], late = new Phone(table);
  await late.join('Поздний');
  assert.equal(late.last('error')!.code, 'closed');
  await guest.say({ type: 'start' });
  assert.equal(guest.last('error')!.code, 'request');
  const random = createRandom(1);
  while (!host.game!.result) { const p = host.asked ? host : guest; await p.move(anyMove(p, random)); }
  // Доиграли: третий входит, меняет участок, хозяин начинает ещё одну — номера вопросов продолжаются.
  await late.say({ type: 'join', name: '  Очень-очень длинное имя, которое не влезет \u0000 ' });
  assert.equal(late.me.name, 'Очень-очень длинное');
  await late.say({ type: 'me', face: 4 });
  await guest.say({ type: 'me', face: 4 });
  assert.equal(guest.last('error')!.text, 'Этот участок уже взяли');
  const { n } = host.state!;
  await host.say({ type: 'setup', players: 2 });
  assert.equal(host.last('error')!.code, 'request', 'участков не меньше, чем людей');
  await host.say({ type: 'start' });
  assert.ok(host.state!.n > n && host.game!.players === 3 && late.game);
  assert.equal(late.game.faces![late.seat], 4);
  assert.equal(new Set(late.game.faces).size, 3);
  checkPhones([host, guest, late]);
});

test('хозяин ушёл — решает следующий; место в зале освобождается', async () => {
  const table = new FakeRoom();
  const host = await new Phone(table, await create(table.env, 'ABCDEFGHJK', table.now)).join('А'), guest = await new Phone(table).join('Б');
  assert.ok(host.me.host && !guest.me.host);
  await host.say({ type: 'leave' });
  assert.ok(guest.me.host && guest.hall!.people.length === 1);
  await host.join();
  assert.equal(host.last('error')!.code, 'key');
});

// ── Чужие и лишние ──

test('без ключа в чужую партию не войти и не сходить; чужого ключа нет — места нет', async () => {
  const { table, phones } = await seated(2, 4), stranger = await new Phone(table).open();
  for (const msg of [{ type: 'move', n: phones[0]!.state!.n, move: { kind: 'end' } }, { type: 'start' }, { type: 'leave' }] as const) {
    await stranger.say(msg);
    assert.equal(stranger.last('error')!.code, 'request');
  }
  await stranger.say({ type: 'join', key: 'наугад' });
  assert.equal(stranger.last('error')!.code, 'key');
  assert.equal(stranger.last('state'), undefined);
  for (const msg of stranger.all) assert.deepEqual(leaks(msg, null, phones.map((p) => p.key!)), []);
});

test('опоздавший садится на место бота и ходит сам; ботов нет — на место вышедшего, а пропавшего ждут', async () => {
  const { table, phones } = await seated(2, 4, 3), before = (await table.record()).party!, taken = phones.map((p) => p.seat);
  const late = await new Phone(table).join('Опоздавший');
  assert.equal(late.hall!.stage, 'play');
  assert.ok(!taken.includes(late.seat), 'чужого места ему не дали');
  assert.equal(late.state!.log.from, 0);
  assert.equal(late.last('welcome')!.stood, undefined);
  for (const msg of late.all) assert.deepEqual(leaks(msg, late.seat, phones.map((p) => p.key!)), []);
  const { party } = await table.record();
  assert.deepEqual([party!.styles[late.seat], party!.game.words![late.seat]], ['mixed', 'honest']);
  assert.deepEqual({ ...party!.game, words: before.game.words }, before.game, 'партия та же');
  const random = createRandom(5);
  const turnOf = async (phone: Phone): Promise<void> => { while (!phone.asked) { const one = [...phones, late].find((p) => p.peer && p.asked)!; await one.move(anyMove(one, random)); } };
  await turnOf(late);
  const { n } = late.state!;
  await late.move(anyMove(late, random));
  assert.equal(late.last('error'), undefined);
  assert.ok(late.state!.n > n, 'его ответ принят');

  const fourth = await new Phone(table).join('Четвёртый');
  const full = await new Phone(table).join('Лишний');
  assert.equal(full.last('error')!.code, 'closed', 'ботов больше нет');
  await phones[1]!.drop();
  await table.wait(AWAY_MS + 60_000);
  assert.equal((await new Phone(table).join('Лишний')).last('error')!.code, 'closed', 'пропавший место держит');
  const seat = fourth.seat;
  await fourth.say({ type: 'leave' });
  const fifth = await new Phone(table).join('Пятый');
  assert.equal(fifth.seat, seat, 'вышедший место освободил');
  fourth.all = [];
  await fourth.join();
  assert.equal(fourth.last('error')!.code, 'key', 'его ключ больше не действует');
});

test('вернулся, а за него ходил бот, — ему об этом сказано; пропал на миг — нечего и говорить', async () => {
  const { table, phones: [host, guest] } = await seated(2, 3);
  await guest!.drop();
  await guest!.join();
  assert.equal(guest!.last('welcome')!.stood, undefined);
  await guest!.drop();
  await table.wait(AWAY_MS + 31_000);
  assert.ok(host!.hall!.people[1]!.bot);
  await guest!.join();
  assert.equal(guest!.last('welcome')!.stood, true);
});

test('мусор не роняет комнату и ничего не меняет', async () => {
  const { table, phones } = await seated(2, 4, 6), phone = phones.find((p) => p.asked)!, { n } = phone.state!, party = JSON.stringify((await table.record()).party);
  const odd: unknown[] = [null, 1, 'end', [], {}, { kind: 'нет' }, { kind: 'sign' }, { kind: 'sign', case: {} }, { kind: 'meeting' }, { kind: 'meeting', cases: [null, {}] },
    { kind: 'raid', zone: '__proto__' }, { kind: 'play' }, { kind: 'play', order: 'constructor' }, { kind: 'play', order: 'void' }, { kind: 'take', place: 'length' },
    { kind: 'move', case: 1, to: -1 }, { kind: 'complaint', target: 0.5, safe: 1 }, { kind: 'seal', use: 1 }, { kind: 'pay', pay: true }, { kind: 'consent', answer: 'accept' }];
  for (const move of odd) {
    await phone.move(move as RoomMove, n);
    assert.ok(['move', 'request'].includes(phone.last('error')!.code), JSON.stringify(move));
  }
  for (const text of ['', '{', '[]', '"x"', JSON.stringify({ v: PROTOCOL_VERSION }), JSON.stringify({ v: PROTOCOL_VERSION, type: 'toString' }),
    JSON.stringify({ v: PROTOCOL_VERSION, type: 'move' }), JSON.stringify({ v: PROTOCOL_VERSION, type: 'setup', players: 'x' })]) await phone.raw(text);
  assert.equal(JSON.stringify((await table.record()).party), party);
  await phone.raw('ping');
  await phone.raw('я'.repeat(MAX_MESSAGE + 1));
  assert.equal(phone.peer!.closed!.code, 4012);
  const old = await new Phone(table, phone.key).open();
  await old.raw(JSON.stringify({ v: PROTOCOL_VERSION + 1, type: 'join' }));
  assert.equal(old.last('error')!.code, 'version');
  assert.equal(old.peer!.closed!.code, 4001);
});

test('толпа чужих вернувшегося не удержит: уступает тот из них, кто пришёл раньше', async () => {
  for (const away of [false, true]) {
    const { table, phones } = await seated(2, 4, 3), [host, guest] = phones as [Phone, Phone];
    await host.drop();
    if (away) {
      await guest.drop();
      await table.wait(AWAY_MS * 5);
    }
    const crowd: Phone[] = [];
    while (table.env.peers().length < MAX_PEERS) {
      crowd.push(await new Phone(table).open());
      table.now++;
    }
    await host.join();
    assert.equal(host.peer!.closed, null);
    assert.ok(host.me.online && host.state);
    assert.deepEqual(crowd.map((p) => p.peer!.closed?.code), [4013, ...crowd.slice(1).map(() => undefined)]);
    assert.equal(table.env.peers().length, MAX_PEERS);
    if (!away) assert.equal(guest.peer!.closed, null, 'вошедших не трогают');
  }
});

// ── Конец комнаты ──

test('брошенная комната удаляется сама и освобождает место; до срока — нет', async () => {
  const { table, phones } = await seated(2, 2), [phone] = phones as [Phone];
  for (const p of phones) await p.drop();
  await table.wait(ABANDONED_MS - 60_000);
  assert.equal(table.storage.data.size, 1);
  await table.wait(120_000);
  assert.equal(table.storage.data.size, 0);
  assert.equal(table.storage.alarmAt, null);
  assert.deepEqual(table.released, ['ABCDEFGHJK']);
  await phone.open();
  assert.equal(phone.last('error')!.code, 'room');
  await alarm(table.env, table.now);        // лишний звонок после конца

  const empty = new FakeRoom();
  await create(empty.env, 'ABCDEFGHJK', empty.now);
  await empty.wait(UNUSED_MS - 60_000);
  assert.deepEqual(empty.released, []);
  await empty.wait(120_000);
  assert.deepEqual(empty.released, ['ABCDEFGHJK'], 'никто не вошёл — место занимает недолго');

  const hall = new FakeRoom(), host = await new Phone(hall, await create(hall.env, 'ABCDEFGHJK', hall.now)).join();
  await host.drop();
  await hall.wait(EMPTY_MS - 60_000);
  assert.deepEqual(hall.released, []);
  await hall.wait(120_000);
  assert.deepEqual(hall.released, ['ABCDEFGHJK']);
});

test('комната прежнего вида кончается, а не ломается', async () => {
  const { table, phones } = await seated(2, 2), record = await table.record();
  await table.storage.put('room', { ...record, record: 0, party: { game: {} } });
  await phones[0]!.say({ type: 'back' });
  assert.equal(phones[0]!.last('ended')!.type, 'ended');
  assert.equal(table.storage.data.size, 0);
});

test('пока все на связи и думают, хранилище не пишется: записей в день — предел', async () => {
  const { table } = await seated(2, 2), { puts } = table.storage;
  await table.wait(IDLE_MS - 60_000);
  assert.equal(table.storage.puts, puts);
});

test('посреди партии без начала телефон просит всё заново, а не собирает полпартии', async () => {
  const { phones } = await seated(2, 2), random = createRandom(2);
  while (!phones[0]!.state!.log.from) { const p = phones.find((one) => one.asked)!; await p.move(anyMove(p, random)); }
  assert.equal(gameOf(null, phones[0]!.state as StateMessage), null);
});

test('пропавшие в зале места не держат: новый садится вместо того, кого нет дольше всех', async () => {
  const table = new FakeRoom(3), host = await new Phone(table, await create(table.env, 'ABCDEFGHJK', table.now)).join('Хозяин');
  const lost: Phone[] = [];
  for (let i = 0; i < 5; i++) {
    lost.push(await new Phone(table).join(`Пропал ${i}`));
    await lost[i]!.drop();
    await table.wait(1000);
  }
  const friend = await new Phone(table).join('Друг');
  assert.equal(friend.last('error')!.code, 'closed', 'меньше минуты — ещё ждём');
  await table.wait(AWAY_MS);
  await friend.say({ type: 'join', name: 'Друг' });
  assert.deepEqual(host.hall!.people.map((p) => p.name), ['Хозяин', 'Пропал 1', 'Пропал 2', 'Пропал 3', 'Пропал 4', 'Друг']);
  // Пропавшие не мешают и выбрать поле поменьше, а пришедшие — мешают.
  await host.say({ type: 'setup', players: 2 });
  assert.deepEqual(host.hall!.people.map((p) => p.name), ['Хозяин', 'Друг']);
  await new Phone(table).join('Третий');
  await host.say({ type: 'setup', players: 2 });
  assert.equal(host.last('error')!.text, 'Людей в комнате больше, чем участков');
});

test('вышедший после отчёта не держит ни места, ни участка', async () => {
  const { table, phones } = await seated(6, 6, 5), random = createRandom(1);
  while (!phones[0]!.game!.result) { const p = phones.find((one) => one.asked)!; await p.move(anyMove(p, random)); }
  const gone = phones[5]!;
  await gone.say({ type: 'me', face: 3 });
  await gone.say({ type: 'leave' });
  await phones[0]!.say({ type: 'me', face: 3 });
  assert.equal(phones[0]!.last('error'), undefined);
  const friend = await new Phone(table).join('Друг');
  assert.equal(friend.last('error'), undefined);
  await gone.join();
  assert.equal(gone.last('error')!.text, 'Мест больше нет');
  await phones[0]!.say({ type: 'start' });
  assert.ok(friend.game && friend.hall!.people.length === 6);
});

test('вышли все — комнаты сразу нет', async () => {
  const { table, phones } = await seated(2, 4);
  await phones[0]!.say({ type: 'leave' });
  assert.deepEqual(table.released, []);
  await phones[1]!.say({ type: 'leave' });
  assert.deepEqual(table.released, ['ABCDEFGHJK']);
  assert.equal(table.storage.data.size, 0);
  assert.equal(table.storage.alarmAt, null);
});

test('ошибка внутри хода: телефон узнаёт, партия прежняя, комната всё равно кончается в срок', async (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  const { table, phones } = await seated(2, 4), record = await table.record();
  delete (record.party!.game as Partial<Game>).queue; // запись прошлой сборки, а RECORD не подняли
  await table.storage.put('room', record);
  const before = table.storage.data.get('room'), phone = phones.find((p) => p.asked)!;
  await phone.move(anyMove(phone, createRandom(1)));
  assert.equal(phone.last('error')!.code, 'broken');
  assert.equal(table.storage.data.get('room'), before);
  assert.ok(errors.mock.callCount() > 0);
  table.env.release = async () => { throw new Error('реестр молчит'); };
  for (const p of phones) await p.drop();
  await table.wait(ABANDONED_MS + 10 * 60_000);
  assert.equal(table.storage.data.size, 0);
});

// Вид записи комнаты: поля и их род, списки — по первой записи. Что от партии к партии бывает пустым
// или разным, — только именем поля.
const VARY = ['log', 'ask', 'result', 'queue', 'event', 'zones', 'open', 'residents', 'hand', 'veto', 'owes'];
function shapeOf(value: unknown, path = ''): string[] {
  if (VARY.some((key) => path.endsWith(`.${key}`))) return [`${path}: —`];
  if (Array.isArray(value)) return value.length && typeof value[0] === 'object' ? shapeOf(value[0], `${path}[]`) : [`${path}: список`];
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, inner]) => shapeOf(inner, `${path}.${key}`)).sort();
  return [`${path}: ${value === null ? 'null' : typeof value}`];
}

test('вид записи комнаты сменился — вместе с ним RECORD', async () => {
  const { table, phones } = await seated(2, 4, 1), random = createRandom(1);
  while (phones[0]!.game!.ask!.kind !== 'turn') { const p = phones.find((one) => one.asked)!; await p.move(anyMove(p, random)); }
  const record = await table.record(), shape = shapeOf(record), mark = createHash('sha256').update(shape.join('\n')).digest('hex').slice(0, 12);
  assert.deepEqual([record.record, mark], [1, 'df23b72b5cf0'], `Запись комнаты другая, чем была. Начатые комнаты новый сервер не поймёт: подними RECORD в server/src/room.ts
и запиши сюда новые числа. Пока сервер ни разу не выкладывали, хватит отпечатка. Сейчас в записи:\n${shape.join('\n')}`);
});
