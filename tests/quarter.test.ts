// Карта квартала: обещанное строкой «что меняется» — против того, что стало с партией.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EVENTS, FINAL_AUDIT, type CalmEvent, type EventCard } from '../src/data/events.ts';
import { HABITS } from '../src/data/habits.ts';
import { cardWaits, createParty, ME, myRiskAsk, mySealAsk, openQuarter, playOn, playToMe, restoreParty } from '../src/party.ts';
import { act } from '../src/rules/game.ts';
import { legalMoves } from '../src/rules/moves.ts';
import type { Game } from '../src/rules/types.ts';
import { outcome, stakes } from '../src/ui/outcome.ts';
import { protocol } from '../src/ui/protocol.ts';
import { quarterCard, traces } from '../src/ui/quarter.ts';
import { caseText, chief, place, points } from '../src/ui/words.ts';
import { added, END, lay, paper, play, until, withDie } from './table.ts';

const STYLES = ['paper', 'mixed'] as const;
const FULL = EVENTS.map((_, i) => i);

// Последний ход первого квартала на троих; второй откроется картой номер card.
function before(card: number, change: (g: Game) => void = () => {}): Game {
  const g = lay(3, (t) => {
    t.event = null;
    t.deck = t.deck.map(() => card);
    t.districts.forEach((d) => { d.bans = ['tail', 'sleep']; });
    change(t);
  }, { events: EVENTS });
  return play(g, END, END);
}

const names = (g: Game, seat: number, list: 'open' | 'residents', from: number) =>
  g.districts[seat]![list].filter((c) => c.id < from).map((c) => c.id);
const seats = [0, 1, 2];

// Для каждой спокойной карты — что сверить в партии до и после.
const CHECKS: Record<CalmEvent, (card: number) => void> = {
  redaction(card) {
    const g = before(card, (t) => t.districts.forEach((d, seat) => {
      const id = seat * 10;
      d.open = [paper(id + 1, 2, 1, ['tail', 'stock']), paper(id + 2, 2, 0, ['sleep', 'burrow'])];
      d.residents = [paper(id + 3, 1, 0, ['stock', 'burrow']), paper(id + 4, 1, 0, ['whistle', 'moult'])];
    }));
    // Любой участок, в том числе мой.
    for (const lucky of seats) {
      const after = until(g, END, (a) => added(g, a).some((e) => e.kind === 'redaction' && e.seat === lucky));
      const { rule, details } = quarterCard(after)!;
      assert.match(rule, /сменился на 1 участке из 3/);
      const changed = seats.filter((seat) => after.districts[seat]!.bans.join() !== g.districts[seat]!.bans.join());
      assert.deepEqual(changed, [lucky]);
      assert.equal(details.length, 1);
      const [was, now] = [g.districts[lucky]!.bans, after.districts[lucky]!.bans];
      const old = was.find((h) => !now.includes(h))!, fresh = now.find((h) => !was.includes(h))!;
      const line = details[0]!;
      assert.ok(line.startsWith(`${place(lucky, after)}${lucky === ME ? ' (вы)' : ''}: запрет «${HABITS[old].short}» сменился на «${HABITS[fresh].short}»`), line);
      const extra = names(after, lucky, 'open', 1000).filter((id) => names(g, lucky, 'residents', 1000).includes(id));
      const lawful = names(after, lucky, 'residents', 1000).filter((id) => names(g, lucky, 'open', 1000).includes(id));
      assert.equal(extra.length + lawful.length > 0, !/прежние/.test(line));
      // Дела разложены руками, в журнале их нет: на карте — номер вместо имени.
      for (const id of extra) assert.match(line, new RegExp(`«лишни[йе]»[^;]*№ ${id}(\\D|$)`));
      for (const id of lawful) assert.match(line, new RegExp(`закон(ен|ны) —[^;]*№ ${id}(\\D|$)`));
      const t = traces(after);
      assert.equal(t.district(lucky).added, fresh);
      for (const c of after.districts[lucky]!.open) assert.deepEqual(t.marks(c), extra.includes(c.id) ? ['теперь «лишний»'] : []);
      for (const seat of seats) assert.equal(t.district(seat).lines.length, seat === lucky ? 1 : 0);
    }
  },
  revision(card) {
    const g = before(card, (t) => { t.districts.forEach((d, seat) => Object.assign(d, { folders: seat * 4, seals: 0 })); });
    // Седьмой папке хватит и двойки: участок 2 поймают, участок 1 — как повезёт.
    const after = until(g, END, (a) => a.districts[2]!.folders < 8 && a.ask?.kind === 'turn');
    const { rule, details } = quarterCard(after)!;
    assert.match(rule, /Проверка приписок у всех.+6 и больше — поймали: половина папок долой и −1 балл/);
    assert.equal(details.length, 1);
    for (const seat of [1, 2]) {
      const [was, now] = [g.districts[seat]!, after.districts[seat]!];
      const caught = `${chief(seat, after)} — поймали, папок −${was.folders - now.folders}, −1`;
      assert.equal(details[0]!.includes(caught), now.folders < was.folders);
      assert.equal(now.points - was.points, now.folders < was.folders ? -1 : 0);
    }
    assert.ok(!details[0]!.includes('Вы'), 'у кого приписок нет, того не проверяют');
  },
  seals(card) {
    const g = before(card, (t) => t.districts.forEach((d, seat) => { d.seals = seat + 1; }));
    const after = act(g, END), { rule, details } = quarterCard(after)!;
    assert.match(rule, /Каждому участку ещё \+1 печать. Больше 4 не хранят/);
    // Одна — как всегда, ещё одна — от карты; у третьего уже полно.
    assert.deepEqual(after.districts.map((d) => d.seals), [3, 4, 4]);
    assert.deepEqual(details, [`Хранить некуда, печать пропала: ${chief(2, after)}`]);
    assert.deepEqual(seats.map((seat) => traces(after).district(seat).seals), [1, 1, 0]);
  },
  arrivals(card) {
    const g = before(card), after = act(g, END), { rule, details } = quarterCard(after)!;
    assert.match(rule, /Каждому участку — по одному делу/);
    assert.equal(details.length, 3);
    for (const seat of seats) {
      // Порядок — с первого хода квартала: им начинает участок 1.
      const id = g.nextCase + (seat + 2) % 3, d = after.districts[seat]!;
      const open = d.open.find((c) => c.id === id), c = open ?? d.residents.find((x) => x.id === id)!;
      assert.ok(details.includes(`${seat === ME ? 'Вам' : chief(seat, after)}: ${caseText(after, c).name} — ${open ? '«лишний»' : 'законен, поселился'}`));
      assert.deepEqual(traces(after).marks(c), ['по событию']);
      assert.equal(traces(after).district(seat).lines.length, 1);
    }
  },
  quiet(card) {
    const g = before(card, (t) => { t.zones[0] = [paper(1, 1)]; }), after = act(g, END);
    assert.match(quarterCard(after)!.rule, /никому нельзя: выезд без бумаг, собрание жильцов, самовывоз картотеки/);
    const kinds = (a: Game) => new Set(legalMoves(a).map((m) => m.kind));
    for (const kind of ['force', 'meeting', 'raid'] as const) {
      assert.ok(kinds(g).has(kind) && !kinds(after).has(kind));
    }
  },
  short(card) {
    const g = before(card), after = act(g, END);
    assert.match(quarterCard(after)!.rule, new RegExp(`на 1 действие меньше: ${after.turn!.actions} вместо ${g.turn!.actions}$`));
    assert.equal(traces(after).fewerActions, g.turn!.actions - after.turn!.actions);
  },
  amnesty(card) {
    const g = before(card);
    const full = structuredClone(g);
    full.zones = [[paper(1, 1)], [paper(2, 1), paper(3, 1)], []];
    const after = act(full, END), { rule, details } = quarterCard(after)!;
    assert.match(rule, /Самая полная зона пустеет, баллов за это никому/);
    assert.match(details[0]!, /^Опустела зона «Поляна»: уехали .*№ 2, .*№ 3$/);
    assert.ok(!after.zones.flat().some((c) => c.id === 2 || c.id === 3) && after.zones[0]!.some((c) => c.id === 1));
    assert.deepEqual(after.districts.map((d) => d.points), g.districts.map((d) => d.points));
    assert.match(traces(after).zone(1)!, /Зона опустела/);
    assert.equal(traces(after).zone(0), null);
    full.zones = [[], [], []];
    assert.deepEqual(quarterCard(act(full, END))!.details, ['Зоны и так пусты']);
  },
  jubilee(card) {
    const g = before(card), full = structuredClone(g);
    full.zones[0] = [paper(1, 3, 2), paper(2, 2, 1)];
    const after = act(full, END);
    assert.match(quarterCard(after)!.rule, /каждое закрытое толстое дело — ещё \+1 балл/);
    const worth = (from: Game, id: number) => {
      const seat = from.ask!.seat;
      return act(from, { kind: 'sign', case: id }).districts[seat]!.points - from.districts[seat]!.points;
    };
    assert.deepEqual([worth(after, 1) - worth(full, 1), worth(after, 2) - worth(full, 2)], [1, 0]);
    assert.deepEqual([traces(after).marks(paper(1, 3)), traces(after).marks(paper(2, 2))], [['толстое +1'], []]);
  },
};

function risky(card: number): void {
  const g = act(before(card), END);
  const mine = openQuarter(g, STYLES);
  assert.ok(myRiskAsk(mine), 'за человека не отвечают');
  assert.equal(playOn(mine, STYLES), mine);
  const { rule } = quarterCard(mine)!;
  const seat = ME, was = mine.districts[seat]!.points;
  const gain = withDie(mine, { kind: 'risk', take: true }, 6), loss = withDie(mine, { kind: 'risk', take: true }, 1);
  const change = (a: Game) => a.districts[seat]!.points - was;
  assert.equal(rule, `Удастся: ${points(change(gain))}. Сорвётся: ${points(change(loss))}. Отказ бесплатен`);
  assert.equal(change(act(mine, { kind: 'risk', take: false })), 0);
  assert.ok(change(gain) > 0 && change(loss) < 0);
}

test('на каждой из 12 карт строка «что меняется» — то, что стало с партией', () => {
  assert.equal(EVENTS.length, 12);
  for (const i of FULL) {
    const card: EventCard = EVENTS[i]!;
    if (card.kind === 'risk') risky(i);
    else CHECKS[card.event](i);
    const shown = quarterCard(act(before(i), END))!;
    assert.deepEqual([shown.title, shown.text], [card.title, card.text]);
  }
});

test('последний квартал — «Годовая сверка»: проверка и никаких новых приписок', () => {
  const g = lay(3, (t) => { t.queue = []; t.quarter = t.rules.quarters - 1; });
  const after = act(g, END), card = quarterCard(after)!;
  assert.equal(card.title, FINAL_AUDIT.title);
  assert.match(card.rule, /Проверка приписок у всех.+Новых приписок и кляуз в этом квартале нет/);
  assert.deepEqual(card.details, ['Проверять нечего: приписок нет']);
  assert.ok(legalMoves(g).some((m) => m.kind === 'folder'));
  assert.ok(!legalMoves(after).some((m) => ['folder', 'door', 'complaint'].includes(m.kind)));
  assert.match(protocol(act(after, END)).flatMap((b) => b.lines).join('\n'), /«Годовая сверка»/);
});

// ── Рисковая карта: мой ответ ──

const RISK = EVENTS.findIndex((c) => c.kind === 'risk');
const asked = (seals = 2): Game => openQuarter(act(before(RISK, (t) => { t.districts[ME]!.seals = seals; }), END), STYLES);

test('рисковая карта: шансы голого броска, печать — после, исход соседей — строкой', () => {
  const g = asked(), bet = { for: 'risk' } as const, now = stakes(g, bet);
  assert.deepEqual([now.total, now.from, now.bonus, now.losses], [3, 5, 0, ['−2 балла']]);
  assert.deepEqual([now.plain, now.sealed].map((n) => Math.round(n! * 100)), [33, 50]);

  // Нрав соседей есть у любой партии с экрана: без него запись его допишет.
  const four: Game = { ...withDie(g, { kind: 'risk', take: true }, 4), words: ['honest', 'honest', 'never'] };
  assert.deepEqual(mySealAsk(four)?.bet, bet);
  const again = restoreParty(JSON.parse(JSON.stringify({ game: four, styles: STYLES, read: 2 })))!;
  assert.deepEqual(again, { game: four, styles: STYLES, read: 2 });
  const paid = openQuarter(act(four, { kind: 'seal', use: true }), STYLES), won = outcome(four, paid, bet);
  assert.deepEqual([won.success, won.title, won.terms.map((t) => t.amount)], [true, 'Удалось', [3]]);
  assert.match(won.lines.join('\n'), /Рискуют: (.+, )?Вы \+3/);
  const lost = outcome(four, openQuarter(act(four, { kind: 'seal', use: false }), STYLES), bet);
  assert.deepEqual([lost.success, lost.changes], [false, ['−2 балла']]);

  // Все ответили — у каждого либо исход, либо отказ.
  const words = quarterCard(paid)!.details.join('; ');
  for (const seat of seats) assert.ok(words.includes(chief(seat, paid)), words);
});

test('новый квартал: боты ждут карту, «Дальше» её не проскакивает; закрытая не возвращается', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const party = createParty(4, seed);
    assert.ok(cardWaits(party), 'карта первого квартала');
    let g = party.game;
    if (myRiskAsk(g)) g = openQuarter(act(g, { kind: 'risk', take: false }), party.styles);
    party.read = 1;
    g = playToMe(act(g, END), party.styles);
    party.game = g;
    assert.equal(cardWaits(party), g.quarter === 2);
    if (g.quarter === 2) assert.ok(!protocol(g).some((b) => b.quarter === 2 && b.kind === 'turn'), 'карта — раньше ходов');
  }
});
