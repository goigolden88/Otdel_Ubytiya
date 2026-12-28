// Чей двор кому достался (У-18): участки без повторов, случай — от зерна партии, а правила
// о них не знают. Номер места не меняется, поэтому и партия — та же до последнего хода.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHIEFS, DISTRICTS, type Players } from '../src/data/tables.ts';
import { createParty, ME, restoreParty, type Party } from '../src/party.ts';
import { botMove } from '../src/rules/bots.ts';
import { act, newGame } from '../src/rules/game.ts';
import type { Game } from '../src/rules/types.ts';
import { gameScreen } from '../src/ui/game.ts';
import { newGameScreen, type Start } from '../src/ui/new-game.ts';
import { protocolScreen } from '../src/ui/protocol.ts';
import { reportScreen } from '../src/ui/report.ts';
import { chief, faceOf, place, youAre } from '../src/ui/words.ts';
import { installDom, show } from './dom.ts';

installDom();

const does = {
  moved() {}, title() {}, protocol() {}, rules() {}, report() {},
  ask() {}, answered() {},
};
const TABLE_SIZES: readonly Players[] = [2, 3, 4, 5, 6];
const seatsOf = (g: Game): number[] => Array.from({ length: g.players }, (_, seat) => seat);
// До отчёта: за всех ходит один и тот же расчёт.
function play(game: Game): Game {
  let g = game;
  while (g.ask) g = act(g, botMove(g, 'mixed'));
  return g;
}
const bare = ({ faces: _, ...rest }: Game): Game => rest;

test('участки разные при любом столе, человеку выпадает любой, соседям — любой', () => {
  for (const players of TABLE_SIZES) {
    const mine = new Set<number>(), theirs = new Set<number>();
    for (let seed = 0; seed < 200; seed++) {
      const { game } = createParty(players, seed), faces = game.faces!;
      assert.equal(faces.length, players);
      assert.equal(new Set(faces).size, players, `зерно ${seed}: участок достался двоим`);
      assert.ok(faces.every((face) => face in DISTRICTS));
      mine.add(faces[ME]!);
      theirs.add(faces[1]!);
    }
    assert.deepEqual([mine.size, theirs.size], [DISTRICTS.length, DISTRICTS.length], `за столом ${players}`);
  }
});

test('выбранный участок — у человека, остальные — без повторов', () => {
  for (const players of TABLE_SIZES) {
    DISTRICTS.forEach((name, own) => {
      const { game } = createParty(players, 7, own);
      assert.equal(place(ME, game), `«${name}»`);
      assert.equal(new Set(game.faces).size, players);
    });
  }
});

test('одно зерно — один и тот же жребий; правила, кубик и стили соседей от него не зависят', () => {
  for (const players of TABLE_SIZES) {
    const party = createParty(players, 11);
    assert.deepEqual(createParty(players, 11), party);
    const chosen = createParty(players, 11, 5);
    assert.deepEqual(chosen.styles, party.styles);
    const [a, b] = [play(party.game), play(chosen.game)];
    assert.deepEqual(bare(a), bare(b));
    assert.deepEqual([a.faces, b.faces], [party.game.faces, chosen.game.faces], 'рассадка дошла до отчёта');
  }
  const first = createParty(4, 3).game;
  assert.deepEqual(first.rules, newGame({ players: 4, seed: 3 }).rules);
});

test('рассадка едет в записи; без неё или с битой — участки по порядку мест', () => {
  const party = createParty(4, 9), record = (): Party => JSON.parse(JSON.stringify(party));
  assert.deepEqual(restoreParty(record()), party);
  const old = record();
  delete (old.game as { faces?: unknown }).faces;
  const opened = restoreParty(old)!;
  assert.ok(opened, 'запись прошлой сборки открывается');
  assert.deepEqual(seatsOf(opened.game).map((seat) => place(seat, opened.game)), DISTRICTS.slice(0, 4).map((name) => `«${name}»`));
  assert.deepEqual(seatsOf(opened.game).map((seat) => chief(seat, opened.game)), ['Вы', ...CHIEFS.slice(1, 4)]);
  for (const wrong of [[0, 1, 2], [0, 1, 1, 2], [0, 1, 2, 6], [0, 1, 2, '3'], [0, 1, 2, 0.5], 'faces', null, {}]) {
    const broken = record();
    (broken.game as { faces?: unknown }).faces = wrong;
    assert.equal(restoreParty(broken)!.game.faces, undefined, JSON.stringify(wrong));
  }
});

test('поле, протокол и отчёт зовут всех своими именами, лишних имён нет', () => {
  for (const players of TABLE_SIZES) {
    for (const own of [0, 3]) {
      const party = createParty(players as Players, 20 + players, own), seats = seatsOf(party.game);
      const end = play(party.game);
      const strangers = DISTRICTS.filter((_, face) => !end.faces!.includes(face)), absent = CHIEFS.filter((_, face) => !end.faces!.slice(1).includes(face));
      const pages: [string, HTMLElement][] = [
        ['поле', gameScreen({ ...party, read: 1 }, does, null)],
        ['протокол', protocolScreen(end, () => {})],
        ['отчёт', reportScreen(end, () => {}, () => {})],
      ];
      for (const [what, page] of pages) {
        // Класс цвета — тоже лицо: он обязан быть тем же, что имя.
        const html = show(page).html().replace(youAre(party.game), ''); // своего начальника называют один раз — здесь
        for (const seat of seats) assert.ok(what !== 'отчёт' || html.includes(chief(seat, end)) && html.includes(place(seat, end)), `${what}: нет места ${seat}`);
        for (const name of strangers) assert.ok(!html.includes(`«${name}»`), `${what}, за столом ${players}: чужой участок «${name}»`);
        for (const name of absent) assert.ok(!new RegExp(`(^|[^а-яё])${name}([^а-яё]|$)`, 'i').test(html.replace(/«[^»]*»/g, '')), `${what}: чужой начальник ${name}`);
      }
    }
  }
});

test('цвет и знак на карте — того участка, чьё имя на табличке', () => {
  const party = createParty(4, 2, 4), page = show(gameScreen({ ...party, read: 1 }, does, null)).html();
  for (const seat of seatsOf(party.game)) assert.ok(page.includes(`seat-${faceOf(party.game, seat)}`), `место ${seat}`);
  for (const face of DISTRICTS.keys()) if (!party.game.faces!.includes(face)) assert.ok(!page.includes(`seat-${face} `) && !page.includes(`seat-${face}"`), `чужой цвет ${face}`);
});

test('«Новая партия»: сначала участок случайный, выбрать можно любой и передумать', () => {
  let given: Start | null = null;
  const page = show(newGameScreen((start) => { given = start; }, () => {}));
  const own = (): number | null => {
    page.press('start');
    return given!.own;
  };
  assert.equal(own(), null);
  DISTRICTS.forEach((_, face) => {
    page.press(`own${face}`);
    assert.equal(own(), face);
  });
  page.press('bots5');
  assert.equal(own(), 5, 'другой стол выбора не сбрасывает');
  page.press('ownAny');
  assert.equal(own(), null);
  page.press('bots1');
  assert.match(page.text('fate'), /«Смежник»|Смежник/);
});
