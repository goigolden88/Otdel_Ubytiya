// Карта: ход касанием — тот же, что у правил; куда нельзя — сказано почему; что показать
// движением, берётся из журнала по порядку и без чужих тайн.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BotStyle } from '../src/data/bots.ts';
import type { Players } from '../src/data/tables.ts';
import { EVENTS } from '../src/data/events.ts';
import { createParty, ME, playOn, type Party } from '../src/party.ts';
import { botMove } from '../src/rules/bots.ts';
import { act } from '../src/rules/game.ts';
import { legalMoves, whyNotSpecial } from '../src/rules/moves.ts';
import { isLawful, neighbours, workplaces } from '../src/rules/state.ts';
import type { Game } from '../src/rules/types.ts';
import { aims, type AimDoes, type Chosen } from '../src/ui/aims.ts';
import { gameScreen, type FieldDoes } from '../src/ui/game.ts';
import { lastTurn, story } from '../src/ui/map/story.ts';
import { caseText } from '../src/ui/words.ts';
import { installDom, show } from './dom.ts';
import { END, lay, LOOSE, paper, PLAIN, play, playToTurn, reply, withDie } from './table.ts';

installDom();
const STYLES: BotStyle[] = ['paper', 'paper', 'paper'];
const party = (game: Game): Party => ({ game, styles: STYLES, read: game.quarter });

function field(game: Game) {
  const now = party(game);
  let question: (() => void) | null = null;
  const does: FieldDoes = {
    moved() {}, title() {}, protocol() {}, rules() {}, report() {}, ask: (close) => { question = close; }, answered: () => { question = null; },
  };
  return { ...show(gameScreen(now, does)), party: now, asked: () => question !== null, back: () => question!() };
}
// Прошла секунда: быстрое второе касание экран не слушает.
let ahead = 0;
const clock = Date.now.bind(Date);
Date.now = () => clock() + ahead;
const later = () => { ahead += 1000; };
const last = (g: Game) => g.log[g.log.length - 1]!;
const kinds = (g: Game, from: Game) => g.log.slice(from.log.length).map((e) => e.kind);

// ── Ходы касанием ──

test('подпись: касание выбирает зверя, второе — подписывает; окон и вопросов нет', () => {
  const g = lay(3, (t) => { t.districts[ME]!.open = [paper(1, 2)]; t.zones[1] = [paper(2, 1)]; });
  const page = field(g);
  page.press('piece-1');
  assert.equal(page.party.game, g, 'первое касание ничего не тратит');
  page.press('piece-1');
  assert.deepEqual(last(page.party.game), last(act(g, { kind: 'sign', case: 1 })));
  page.press('piece-1');                     // зверь остался выбран
  assert.equal(page.party.game.districts[ME]!.open.length, 0);
  page.press('piece-2');
  page.press('piece-2');
  assert.equal(page.party.game.zones[1]!.length, 0);
  assert.ok(!page.asked());
});

// Условие одно — партия без расписок; два условия на листе — в deals.test.ts.
test('переселить: касание жетона — ход, касание участка — только навести; за печать — сперва вопрос, «Не сейчас» ничего не тратит', () => {
  const g = lay(4, (t) => { t.districts[ME]!.open = [paper(1, 1), paper(2, 3)]; t.districts[1]!.bans = [...LOOSE]; }, PLAIN);
  const free = field(g);
  free.press('piece-1');
  free.press('place-d1');
  assert.equal(free.party.game, g, 'касание участка зверя не отдаёт');
  assert.match(free.text('pointed'), /^Ход — жетоном на карте\. Крот.*поселить \+/s);
  assert.ok(free.has('go-move-1') && free.has('go-sign-1'), 'зверь остался выбран');
  free.press('place-d1');
  assert.match(free.text('pointed'), /Крот/, 'второе быстрое касание не прячет сказанного');
  free.press('go-move-1');
  assert.equal(free.party.game.districts[1]!.residents[0]!.id, 1);
  assert.equal(free.party.game.districts[ME]!.contracts, 1);

  const paid = field(g);                     // за толстое дело сосед берёт печать
  paid.press('piece-2');
  paid.press('go-move-1');
  assert.equal(paid.party.game, g);
  assert.match(paid.text('asked'), /Переселить · −1 печать/);
  paid.press('mapNo');
  assert.ok(!paid.has('asked') && !paid.asked() && paid.party.game === g);
  paid.press('go-move-1');
  paid.back();                               // «Назад» закрывает вопрос
  assert.ok(!paid.has('asked') && paid.party.game === g);
  paid.press('go-move-1');
  paid.press('dealGo');
  assert.equal(paid.party.game.districts[ME]!.seals, 1);
  assert.equal(paid.party.game.districts[1]!.residents[0]!.id, 2);
});

test('серия вымпелов прервётся — бесплатный ход тоже спрашивает', () => {
  const g = lay(4, (t) => { t.districts[ME]!.open = [paper(1, 1)]; t.districts[ME]!.streak = 2; t.districts[1]!.bans = [...LOOSE]; });
  const page = field(g);
  page.press('piece-1');
  page.press('go-move-1');
  assert.match(page.text('asked'), /Серия вымпелов прервётся: подряд — 2/);
  page.press('dealGo');
  assert.equal(page.party.game.districts[1]!.residents.length, 1);
});

test('куда нельзя: причина на листе, ход не сделан; второе касание открывает участок', () => {
  const g = lay(4, (t) => { t.districts[ME]!.open = [paper(1, 1)]; });
  const page = field(g);
  page.press('piece-1');
  page.press('go-move-1');                   // серый жетон — тоже только причина
  assert.match(page.text('panel'), /^Опушка.*Крот: зверь и там «лишний»/s);
  page.press('go-move-1');
  assert.match(page.text('panel'), /^Опушка.*Крот: зверь и там «лишний»/s);
  assert.equal(page.party.game, g);
  const yard = field(g);
  yard.press('piece-1');
  yard.press('place-d1');
  assert.match(yard.text('panel'), /^Опушка.*Крот: зверь и там «лишний»/s);
  yard.press('place-d1');                    // палец дрогнул: причина ещё не прочитана
  assert.match(yard.text('panel'), /^Опушка.*Крот: зверь и там «лишний»/s);
  later();
  yard.press('place-d1');
  assert.match(yard.text('panel'), /^Овраг/);
  assert.equal(yard.party.game, g);
  later();
  page.press('place-d1');
  assert.match(page.text('panel'), /Крот — ?.*сосед|Кротсосед|Крот сосед/s);
  assert.equal(page.party.game, g);
});

test('переслать: зверь из зоны, у соседа «лишний», — жетон; законный там же — поселится', () => {
  const g = lay(4, (t) => { t.zones[1] = [paper(1, 2)]; t.districts[1]!.bans = [...LOOSE]; });
  const [there, other] = neighbours(g, ME) as [number, number];
  assert.deepEqual([there, other].sort(), [1, 3]);
  const sent = field(g);
  sent.press('piece-1');
  sent.press('place-d3');
  assert.equal(sent.party.game, g);
  sent.press('go-send-3');
  assert.equal(sent.party.game.districts[3]!.open[0]!.id, 1);
  const moved = field(g);
  moved.press('piece-1');
  moved.press('go-move-1');
  assert.equal(moved.party.game.districts[1]!.residents[0]!.id, 1);
});

test('бросок с карты — через окно с шансами: выезд, самовывоз, собрание, кляуза; приписать — тоже', () => {
  const g = lay(4, (t) => { t.districts[ME]!.open = [paper(1, 1), paper(2, 1), paper(3, 2)]; t.zones[0] = [paper(4, 1)]; t.districts[2]!.folders = 3; });
  const steps: [string[], RegExp][] = [
    [['piece-1', 'go-force'], /Выезд без бумаг/], [['piece-1', 'place-z0'], /Выезд без бумаг/], [['place-z0', 'go-raid'], /Самовывоз/],
    [['place-d0', 'go-folder'], /Приписать/], [['place-d2', 'go-complaint'], /Кляуза/],
  ];
  for (const [path, title] of steps) {
    const page = field(g);
    for (const id of path) page.press(id);
    assert.match(page.text('windowTitle'), title, path.join());
    assert.equal(page.party.game, g);
  }
  // Кляуза — на того, чей участок выбран.
  const complaint = field(g);
  complaint.press('place-d2');
  complaint.press('go-complaint');
  assert.ok(complaint.has('onReport-2') && !complaint.has('onReport-1') && !complaint.has('onReport-3'));

  const meeting = field(g);
  meeting.press('place-d0');
  meeting.press('go-meeting');
  assert.ok(!meeting.can('gatherGo'), 'никто не выбран');
  for (const id of [1, 2, 3, 1]) meeting.press(`piece-${id}`); // последний выбор вытесняет первый
  meeting.press('gatherGo');
  assert.ok(meeting.has('throw'));
  assert.match(meeting.text('window'), new RegExp(caseText(g, g.districts[ME]!.open[2]!).name));
  assert.equal(meeting.party.game, g);
});

test('серый жетон называет причину и ничего не открывает: вето, тихий час', () => {
  const quiet = EVENTS.findIndex((card) => card.kind === 'calm' && card.event === 'quiet');
  for (const [g, why] of [
    [lay(4, (t) => { t.districts[ME]!.open = [paper(1, 1)]; t.districts[ME]!.veto = { force: 9 }; }), /вето/],
    [lay(4, (t) => { t.districts[ME]!.open = [paper(1, 1)]; t.event = quiet; }, { events: EVENTS }), /ни выездов, ни сборов/],
  ] as const) {
    for (const id of ['go-force', 'place-z0']) {
      const page = field(g);
      page.press('piece-1');
      page.press(id);
      assert.ok(!page.has('window'), `${id}: открылось окно запрещённого хода`);
      assert.match(page.text('panel'), why);
    }
  }
});

test('тесный «Вокзал» при выбранном звере: касание открывает зону, выезд — жетоном', () => {
  const g = lay(4, (t) => { t.districts[ME]!.open = [paper(1, 1)]; t.zones[0] = [paper(2, 1), paper(3, 1)]; });
  const page = field(g);
  assert.ok(!page.has('piece-2'), 'на этом размере зона не тесная: проверять нечего');
  page.press('piece-1');
  page.press('place-z0');
  assert.ok(!page.has('window'), 'вместо зверя на «Вокзале» — выезд чужого');
  page.press('piece-2');
  assert.match(page.text('panel'), /зона|Вокзал/);
  page.press('piece-1');
  page.press('go-force');
  assert.match(page.text('window'), /Выезд без бумаг/);
});

test('собрание: выбранное на карте второй раз не спрашивают; спрятанные за «ещё N» — на вкладках', () => {
  const many = Array.from({ length: 8 }, (_, i) => paper(i + 1, 1));
  const g = lay(4, (t) => { t.districts[ME]!.open = many; });
  const page = field(g);
  page.press('place-d0');
  page.press('go-meeting');
  assert.ok(!page.has('piece-8'));
  page.press('tab-8');
  page.press('piece-1');
  assert.ok(page.asked() && page.can('gatherGo') && page.has('piece-8'), 'выбранный виден на карте');
  page.press('gatherGo');
  assert.ok(page.has('throw') && !page.has('pick-1') && !page.has('pick-3'));
  assert.match(page.text('window'), new RegExp(caseText(g, many[7]!).name));
});

test('число на жетоне — ровно столько баллов и прибавится, с личным планом и под расписку тоже', () => {
  let seen = 0, planned = 0, noted = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { styles, ...rest } = createParty((2 + seed % 5) as Players, seed);
    let g = playToTurn(rest.game, styles);
    while (!g.result) {
      // Без печати жетон толстого дела — о расписке: число на нём тоже её.
      const poor: Game = { ...g, districts: g.districts.map((d, seat) => (seat === ME ? { ...d, seals: 0 } : d)) };
      for (const from of [g, poor]) for (const [spot, list] of workplaces(from, ME).entries()) for (const c of list) {
        const now: Party = { game: from, styles, read: from.quarter }, does: AimDoes = {
          sign: (id) => { after = act(from, { kind: 'sign', case: id }); },
          deal: (kind, id, offer) => {
            const note = kind === 'move' && offer.usual.why !== null;
            noted += Number(note);
            after = playOn(act(from, { kind, case: id, to: offer.to, ...(note ? { note } : {}) }), styles);
          },
          repay() {}, force() {}, meeting() {}, raid() {}, folder() {}, complaint() {},
        };
        let after = from;
        const found = aims(now, { place: spot ? { zone: spot - 1 } : { seat: ME }, case: c.id }, null, does);
        for (const aim of [found.sign, ...found.seats.values()]) {
          if (!aim || aim.why) continue;
          after = from;
          aim.run();
          const got = after.districts[ME]!.points - from.districts[ME]!.points, told = Number(/[+−]\d+/.exec(aim.words)?.[0].replace('−', '-') ?? 0);
          assert.equal(told, got, `зерно ${seed}, квартал ${g.quarter}: «${aim.words}»`);
          seen++;
          if (after.log.slice(g.log.length).some((e) => e.kind === 'planDone' && e.seat === ME)) planned++;
        }
      }
      g = playToTurn(act(g, legalMoves(g).find((m) => m.kind === 'sign') ?? END), styles);
    }
  }
  assert.ok(seen > 1000 && planned > 30 && noted > 50, `жетонов ${seen}, с планом ${planned}, под расписку ${noted}`);
});

test('что светится, то и можно: на каждом ходу партии — ровно ходы правил', () => {
  const nothing: AimDoes = { sign() {}, repay() {}, deal() {}, force() {}, meeting() {}, raid() {}, folder() {}, complaint() {} };
  let seen = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const { styles, ...rest } = createParty((2 + seed % 5) as Players, seed);
    let g = playToTurn(rest.game, styles);
    while (!g.result) {
      const legal = legalMoves(g), has = (wanted: object) => legal.some((m) => Object.entries(wanted).every(([k, v]) => (m as unknown as Record<string, unknown>)[k] === v));
      const at = (chosen: Chosen) => aims({ game: g, styles, read: g.quarter }, chosen, null, nothing);
      workplaces(g, ME).forEach((list, spot) => {
        const place = spot ? { zone: spot - 1 } : { seat: ME };
        for (const c of list) {
          const now = at({ place, case: c.id });
          assert.equal(now.sign!.why === null, has({ kind: 'sign', case: c.id }));
          assert.equal(now.station !== null && now.station.why === null, has({ kind: 'force', case: c.id }));
          for (const seat of neighbours(g, ME)) {
            const aim = now.seats.get(seat), lawful = isLawful(g.districts[seat]!, c);
            const kind = lawful || !spot ? 'move' : 'send';
            // Печать нужна, а её нет, — правила ход пускают, карта говорит, почему он зря.
            if (aim && !aim.why) assert.ok(has({ kind, case: c.id, to: seat }), `${kind} ${c.id} → ${seat}`);
            if (!aim) assert.ok(whyNotSpecial(g, g.turn!, kind) !== null || !has({ kind, case: c.id, to: seat }));
            seen++;
          }
        }
        const chips = at({ place, case: null }).chips.map((one) => one.id);
        if (spot) assert.equal(chips.includes('go-raid'), has({ kind: 'raid', zone: spot - 1 }));
        else assert.equal(chips.includes('go-folder'), has({ kind: 'folder' }));
        assert.equal(chips.includes('go-meeting'), legal.some((m) => m.kind === 'meeting' && list.some((c) => m.cases.includes(c.id))));
      });
      g = playToTurn(act(g, legal.find((m) => m.kind === 'sign') ?? END), styles);
    }
  }
  assert.ok(seen > 1000, `проверено пар ${seen}`);
});

// ── Что показать движением ──

test('рассказ о ходе: кто, что и куда — по порядку журнала', () => {
  const g = lay(4, (t) => { t.districts[ME]!.open = [paper(1, 1), paper(2, 1)]; t.zones[1] = [paper(3, 2)]; t.districts[1]!.bans = [...LOOSE]; });
  const brief = (after: Game, before = g) => story(before, after).map((s) => `${s.actor}:${s.kind}`);
  assert.deepEqual(story(g, g), []);
  assert.deepEqual(brief(play(g, { kind: 'sign', case: 1 })), ['0:sign', '0:leave']);
  const [moved] = story(g, play(g, { kind: 'move', case: 1, to: 1 }, { kind: 'consent', answer: 'accept' }));
  assert.ok(moved?.kind === 'settle' && moved.to === 1 && moved.case.id === 1);
  const [refused] = story(g, play(g, { kind: 'move', case: 1, to: 1 }, { kind: 'consent', answer: 'refuse' }));
  assert.ok(refused?.kind === 'refuse' && refused.to === 1);
  const [sent] = story(g, play(g, { kind: 'send', case: 3, to: 3 }));
  assert.ok(sent?.kind === 'send' && sent.to === 3 && 'zone' in sent.at && sent.at.zone === 1);
  assert.deepEqual(brief(withDie(g, { kind: 'raid', zone: 1 }, 6)).filter((one) => one === '0:leave').length, 3);

  const after = play(g, { kind: 'sign', case: 1 }, END);
  const steps = story(g, after);
  assert.ok(steps.some((s) => s.actor === ME && s.kind === 'leave') && steps.some((s) => s.actor === 1 && s.kind === 'arrive'));
  assert.ok(lastTurn(steps).every((s) => s.actor === 1) && lastTurn(steps).length > 0);
});

test('подпись по расписке, расписка погасла и иск: у каждой записи — свой шаг, отъезд — с участка кредитора', () => {
  const HOST = 1;
  const g = lay(4, (t) => {
    Object.assign(t.districts[ME]!, { open: [paper(1, 1)], owes: { to: HOST, quarter: 1 } });
    Object.assign(t.districts[HOST]!, { bans: [...LOOSE], open: [paper(10, 1, 0, ['whistle', 'stock']), paper(11, 2, 0, ['whistle', 'stock'])] });
  });
  const own = (after: Game, before = g) => story(before, after).filter((s) => s.actor === ME);
  assert.deepEqual(own(play(g, { kind: 'repay', case: 11 })).map((s) => s.kind), ['repay']);
  const [paid, gone] = own(play(g, { kind: 'repay', case: 10 }));
  assert.ok(paid?.kind === 'repay' && paid.case.signs === 1 && paid.to === HOST && paid.seat === ME);
  assert.ok(gone?.kind === 'leave' && gone.case.id === 10 && 'seat' in gone.at && gone.at.seat === HOST, 'уезжает не оттуда');
  const suit = own(play(g, END)).find((s) => s.kind === 'suit');
  assert.ok(suit?.kind === 'suit' && suit.seat === ME && suit.to === HOST);
  const idle = lay(4, (t) => { t.districts[ME]!.owes = { to: HOST, quarter: 1 }; });
  assert.ok(own(play(idle, END), idle).some((s) => s.kind === 'void'));
});

for (const notes of [true, false]) test(`рассказ сходится с картой: приехавшие и убывшие — те же дела, что в состоянии${notes ? '' : ', и без расписок'}`, () => {
  const met = { repaid: 0, noteVoid: 0, sued: 0 };
  for (let seed = 1; seed <= 60; seed++) {
    const { game, styles } = createParty((2 + seed % 5) as Players, seed, null, { notes });
    let g = game;
    while (!g.result) {
      // Свою расписку даю, когда можно, а плачу через раз: будет и подпись, и иск.
      const mine = () => legalMoves(g).find((m) => m.kind === 'move' && m.note || m.kind === 'repay' && seed % 2) ?? legalMoves(g).find((m) => m.kind === 'sign') ?? END;
      const seat = g.ask!.seat, next = act(g, seat === ME ? reply(g) ?? mine() : botMove(g, styles[seat - 1]!));
      const added = next.log.slice(g.log.length), shown = story(g, next).map((s) => s.kind);
      for (const [kind, step] of [['repaid', 'repay'], ['noteVoid', 'void'], ['sued', 'suit']] as const) {
        const n = added.filter((e) => e.kind === kind).length;
        met[kind] += n;
        assert.equal(shown.filter((one) => one === step).length, n, `зерно ${seed}: ${kind}`);
      }
      const on = (x: Game) => new Map([...x.zones.map((list, z) => [list, `z${z}`] as const), ...x.districts.map((d, i) => [d.open, `d${i}`] as const)]
        .flatMap(([list, at]) => list.map((c) => [c.id, at] as const)));
      const places = on(g);
      for (const s of story(g, next)) {
        if (s.kind === 'arrive' && !s.settled) places.set(s.case.id, 'zone' in s.at ? `z${s.at.zone}` : `d${s.at.seat}`);
        if (s.kind === 'send') places.set(s.case.id, `d${s.to}`);
        if (s.kind === 'leave' || s.kind === 'settle') places.delete(s.case.id);
      }
      for (const e of next.log.slice(g.log.length)) if (e.kind === 'court' && e.lost) places.delete(e.case); // выиграл дело — жилец
      // Сменился запрет — дело переходит в жильцы и обратно на том же участке: ехать некуда.
      if (!kinds(next, g).includes('redaction')) assert.deepEqual([...places].sort(), [...on(next)].sort(), `зерно ${seed}, квартал ${g.quarter}`);
      g = next;
    }
  }
  for (const [kind, n] of Object.entries(met)) assert.equal(n > 5, notes, `${kind}: ${n}`);
});

test('дела по карте квартала приходят без имён, а дела хода — с именем', () => {
  let events = 0;
  for (let seed = 1; seed <= 200 && events < 5; seed++) {
    const { game, styles } = createParty(5, seed);
    let g = game;
    while (!g.result) {
      const seat = g.ask!.seat, next = act(g, seat === ME ? reply(g) ?? END : botMove(g, styles[seat - 1]!));
      const steps = story(g, next), at = steps.findIndex((s) => s.kind === 'quarter'), card = next.event === null ? null : next.rules.events[next.event];
      if (at >= 0 && card?.kind === 'calm' && card.event === 'arrivals' && next.quarter > 1 && next.log.slice(g.log.length).some((e) => e.kind === 'turn')) {
        events++;
        const came = steps.slice(at).filter((s) => s.kind === 'arrive');
        assert.equal(came.filter((s) => s.actor === null).length, 5);
        assert.equal(came.filter((s) => s.actor === next.turn!.seat).length, next.rules.numbers.casesPerTurn);
      }
      g = next;
    }
  }
  assert.ok(events >= 3, `карт ${events}`);
});

test('о том, что за дверью, движение не говорит: с папкой и без — один рассказ', () => {
  const g = play(lay(3), END), seat = g.turn!.seat;
  assert.notEqual(seat, ME);
  const tell = (folder: boolean) => story(g, act(g, { kind: 'door', folder }));
  assert.deepEqual(tell(true), tell(false));
  assert.equal(tell(true)[0]!.kind, 'door');
});
