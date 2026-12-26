// Карта: ход касанием — тот же, что у правил; куда нельзя — сказано почему; что показать
// движением, берётся из журнала по порядку и без чужих тайн.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BotStyle } from '../src/data/bots.ts';
import type { Players } from '../src/data/tables.ts';
import { createParty, ME, type Party } from '../src/party.ts';
import { botMove } from '../src/rules/bots.ts';
import { act } from '../src/rules/game.ts';
import { legalMoves, whyNotSpecial } from '../src/rules/moves.ts';
import { isLawful, neighbours, workplaces } from '../src/rules/state.ts';
import type { Game } from '../src/rules/types.ts';
import { aims, type AimDoes, type Chosen } from '../src/ui/aims.ts';
import { gameScreen, type FieldDoes } from '../src/ui/game.ts';
import { lastTurn, story } from '../src/ui/map/story.ts';
import { installDom, show } from './dom.ts';
import { END, lay, LOOSE, paper, play, playToTurn, reply, withDie } from './table.ts';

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

test('переселить: касание соседа — ход; за печать — сперва вопрос, «Не сейчас» ничего не тратит', () => {
  const g = lay(4, (t) => { t.districts[ME]!.open = [paper(1, 1), paper(2, 3)]; t.districts[1]!.bans = [...LOOSE]; });
  const free = field(g);
  free.press('piece-1');
  free.press('place-d1');
  assert.equal(free.party.game.districts[1]!.residents[0]!.id, 1);
  assert.equal(free.party.game.districts[ME]!.contracts, 1);

  const paid = field(g);                     // за толстое дело сосед берёт печать
  paid.press('piece-2');
  paid.press('place-d1');
  assert.equal(paid.party.game, g);
  assert.match(paid.text('asked'), /Переселить · −1 печать/);
  paid.press('mapNo');
  assert.ok(!paid.has('asked') && !paid.asked() && paid.party.game === g);
  paid.press('place-d1');
  paid.back();                               // «Назад» закрывает вопрос
  assert.ok(!paid.has('asked') && paid.party.game === g);
  paid.press('place-d1');
  paid.press('dealGo');
  assert.equal(paid.party.game.districts[ME]!.seals, 1);
  assert.equal(paid.party.game.districts[1]!.residents[0]!.id, 2);
});

test('серия вымпелов прервётся — бесплатный ход тоже спрашивает', () => {
  const g = lay(4, (t) => { t.districts[ME]!.open = [paper(1, 1)]; t.districts[ME]!.streak = 2; t.districts[1]!.bans = [...LOOSE]; });
  const page = field(g);
  page.press('piece-1');
  page.press('place-d1');
  assert.match(page.text('asked'), /Серия вымпелов прервётся: подряд — 2/);
  page.press('dealGo');
  assert.equal(page.party.game.districts[1]!.residents.length, 1);
});

test('куда нельзя: причина на листе, ход не сделан; второе касание открывает участок', () => {
  const g = lay(4, (t) => { t.districts[ME]!.open = [paper(1, 1)]; });
  const page = field(g);
  page.press('piece-1');
  page.press('place-d1');
  assert.match(page.text('panel'), /^Опушка.*Крот: зверь и там «лишний»/s);
  assert.equal(page.party.game, g);
  page.press('place-d1');
  assert.match(page.text('panel'), /Крот — ?.*сосед|Кротсосед|Крот сосед/s);
  assert.equal(page.party.game, g);
});

test('переслать: зверь из зоны, у соседа «лишний», — касание участка; законный там же — поселится', () => {
  const g = lay(4, (t) => { t.zones[1] = [paper(1, 2)]; t.districts[1]!.bans = [...LOOSE]; });
  const [there, other] = neighbours(g, ME) as [number, number];
  assert.deepEqual([there, other].sort(), [1, 3]);
  const sent = field(g);
  sent.press('piece-1');
  sent.press('place-d3');
  assert.equal(sent.party.game.districts[3]!.open[0]!.id, 1);
  const moved = field(g);
  moved.press('piece-1');
  moved.press('place-d1');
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
  for (const id of [1, 2, 3, 1, 3, 1]) meeting.press(`piece-${id}`); // последний выбор вытесняет первый
  meeting.press('gatherGo');
  assert.ok(meeting.has('throw'));
  assert.equal(meeting.party.game, g);
});

test('что светится, то и можно: на каждом ходу партии — ровно ходы правил', () => {
  const nothing: AimDoes = { sign() {}, deal() {}, force() {}, meeting() {}, raid() {}, folder() {}, complaint() {} };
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

test('рассказ сходится с картой: приехавшие и убывшие — те же дела, что в состоянии', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const { game, styles } = createParty((2 + seed % 5) as Players, seed);
    let g = game;
    while (!g.result) {
      const seat = g.ask!.seat, next = act(g, seat === ME ? reply(g) ?? legalMoves(g).find((m) => m.kind === 'sign') ?? END : botMove(g, styles[seat - 1]!));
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
});

test('о том, что за дверью, движение не говорит: с папкой и без — один рассказ', () => {
  const g = play(lay(3), END), seat = g.turn!.seat;
  assert.notEqual(seat, ME);
  const tell = (folder: boolean) => story(g, act(g, { kind: 'door', folder }));
  assert.deepEqual(tell(true), tell(false));
  assert.equal(tell(true)[0]!.kind, 'door');
});
