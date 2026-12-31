// Подсказки под мышью (У-33) и счёт на дорожке (У-31): слова есть у каждого предмета карты, чужих
// тайн в них нет, второй круг баллов не теряет, а обещанное отчётом — то, что он и даст.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Players } from '../src/data/tables.ts';
import { TABLES } from '../src/data/tables.ts';
import { createParty, isMyTurn, ME, playOn, waitsForMe, type Party } from '../src/party.ts';
import { botMove } from '../src/rules/bots.ts';
import { act } from '../src/rules/game.ts';
import { yearEnd } from '../src/rules/state.ts';
import type { Game } from '../src/rules/types.ts';
import { tipsMemory } from '../src/tips.ts';
import { aims, pillsOf, type AimDoes } from '../src/ui/aims.ts';
import { gameScreen, type FieldDoes } from '../src/ui/game.ts';
import { LAPS, lapWords, tipWords } from '../src/ui/map-words.ts';
import { newGameScreen } from '../src/ui/new-game.ts';
import { installDom, show } from './dom.ts';
import { lay, paper } from './table.ts';

installDom();
const SEATS = Object.keys(TABLES).map(Number) as Players[];
const NOTHING: FieldDoes = { moved() {}, title() {}, protocol() {}, rules() {}, report() {}, ask() {}, answered() {} };
const field = (party: Party) => show(gameScreen(party, NOTHING));
const keysOn = (html: string): string[] => [...new Set([...html.matchAll(/"tip":"([^"]+)"/g)].map(([, key]) => key!))];

// Партия, где за человека ходит бот; look — на каждом вопросе человеку.
function through(players: Players, seed: number, look: (party: Party) => void): Game {
  const party = createParty(players, seed);
  let g = party.game;
  while (g.ask) {
    look({ ...party, game: g, read: g.quarter });
    g = waitsForMe(g) ? act(g, botMove(g, 'mixed')) : playOn(g, party.styles);
  }
  look({ ...party, game: g, read: g.quarter });
  return g;
}

test('у каждого предмета карты есть слова: что это и что с ним делают', () => {
  const seen = new Set<string>();
  for (const players of SEATS) {
    let step = 0;
    through(players, players, (party) => {
      if (step++ % 4 && party.game.ask) return;
      const { game } = party;
      for (const key of keysOn(field(party).html())) {
        const tip = tipWords(game, key);
        assert.ok(tip?.name && tip.means, `${key}: слов нет`);
        const all = [tip.name, ...(tip.now ? [tip.now] : []), tip.means].join(' ');
        assert.doesNotMatch(all, /undefined|NaN|null|\.\.|\s\s|\s[.,]/, all);
        // Карта квартала пересказывает правило целиком, остальное — в две-три строки.
        assert.ok(all.length <= (key === 'card' ? 420 : 260), `${key}, ${all.length}: ${all}`);
        seen.add(key.split('-')[0]!);
      }
    });
  }
  assert.ok(tipWords(lay(3), 'advice')!.means);
  assert.deepEqual([...seen].sort(), ['ban', 'brand', 'card', 'case', 'cases', 'die', 'events', 'huts', 'lap', 'line', 'more', 'pawn', 'pens', 'plan', 'safe', 'seals', 'slip', 'track', 'tray', 'veto', 'yard', 'zone']);
});

test('жетон хода: что это за ход, а серый — ещё и почему нельзя', () => {
  const none: AimDoes = { sign() {}, repay() {}, deal() {}, force() {}, meeting() {}, raid() {}, folder() {}, complaint() {} };
  const seen = new Set<string>();
  for (let seed = 1; seed <= 6; seed++) through(4, seed, (party) => {
    const { game: g } = party;
    if (!isMyTurn(g)) return;
    const places = [...g.districts.map((_, seat) => ({ seat })), ...g.zones.map((_, zone) => ({ zone }))];
    for (const place of places) {
      const cases = 'zone' in place ? g.zones[place.zone]! : place.seat === ME ? g.districts[ME]!.open : [];
      for (const id of [null, ...cases.map((c) => c.id)]) for (const aim of pillsOf(aims(party, { place, case: id }, null, none))) {
        const tip = tipWords(g, aim.id, [aim])!;
        assert.ok(tip.name.includes(aim.words) && tip.means, aim.id);
        if (aim.why) assert.ok(tip.now!.includes(aim.why), `${aim.id}: ${tip.now}`);
        seen.add(aim.icon);
      }
    }
  });
  assert.deepEqual([...seen].sort(), ['complaint', 'folder', 'force', 'meeting', 'move', 'raid', 'send', 'sign']);
  assert.equal(tipWords(lay(3), 'go-force'), null, 'жетона нет — и говорить не о чем');
});

test('чужих тайн подсказка не знает: папки за чужой дверью и план соседа слов не меняют', () => {
  const table = (safe: number) => lay(3, (t) => { Object.assign(t.districts[1]!, { doors: 3, safe, plan: safe ? 'tail' : 'moult' }); t.districts[1]!.open = [paper(5, 2)]; });
  const words = (g: Game) => ['yard-1', 'safe-1', 'tray-1', 'pawn-1', 'track', 'case-5'].map((key) => tipWords(g, key));
  assert.deepEqual(words(table(3)), words(table(0)));
  // Свой сейф — другое дело.
  const mine = lay(3, (t) => { Object.assign(t.districts[ME]!, { doors: 2, safe: 1 }); });
  assert.match(tipWords(mine, 'safe-0')!.now!, /дверь закрывали 2 раза\. Внутри папок — 1/);
});

test('сколько даст отчёт: подсказка своего участка обещает ровно то, что отчёт прибавит', () => {
  for (const players of SEATS) {
    const party = createParty(players, 40 + players);
    let g = party.game, was = g;
    while (g.ask) { was = g; g = act(g, botMove(g, 'mixed')); }
    // Последний ход баллов не менял, кроме вымпела: сверяем статьи, а не счёт.
    const late = ['openCases', 'seals', 'folders', 'contracts'];
    for (let seat = 0; seat < players; seat++) {
      const given = g.log.slice(was.log.length).flatMap((e) => (e.kind === 'points' && e.seat === seat && late.includes(e.why) ? [e.amount] : []));
      assert.equal(given.reduce((a, b) => a + b, 0), yearEnd(was, seat).reduce((sum, [, amount]) => sum + amount, 0));
    }
  }
  const g = lay(3, (t) => { Object.assign(t.districts[ME]!, { seals: 2, folders: 1, contracts: 1, open: [paper(1, 2)] }); });
  assert.match(tipWords(g, 'yard-0')!.now!, /дал бы ещё \+4\./);
  assert.match(tipWords(lay(3, (t) => { t.districts[ME]!.seals = 0; }), 'yard-0')!.now!, /ничего бы не прибавил\./);
});

test('интрига жива: лидер дорожки перед отчётом проигрывает хотя бы пятую часть партий, а «обычно хватает» — правда', () => {
  for (const players of SEATS) {
    const GAMES = 120;
    let upset = 0, total = 0;
    for (let seed = 1; seed <= GAMES; seed++) {
      let g = createParty(players, seed).game, was = g;
      while (g.ask) { was = g; g = act(g, botMove(g, 'mixed')); }
      const final = g.districts.slice(0, players).map(({ points }) => points);
      const track = final.map((points, seat) => points - yearEnd(was, seat).reduce((sum, [, amount]) => sum + amount, 0));
      if (track[g.result!.winner]! < Math.max(...track)) upset++;
      total += final[g.result!.winner]!;
    }
    assert.ok(upset / GAMES >= 0.2, `${players}: лидер сменился в ${upset} из ${GAMES}`);
    assert.ok(Math.abs(total / GAMES - TABLES[players].usual) <= 10, `${players}: победитель берёт ${(total / GAMES).toFixed(0)}, в таблице ${TABLES[players].usual}`);
  }
});

test('второй и третий круг: счёт целый — на табличке, у пешки и на ярлыке', () => {
  assert.equal(LAPS, 50);
  for (const [total, tag, words] of [[49, null, '49 баллов'], [50, '50+', '50 баллов: на ярлыке 50, на клетке 0'], [63, '50+', '63 балла: на ярлыке 50, на клетке 13'],
    [99, '50+', '99 баллов: на ярлыке 50, на клетке 49'], [101, '100+', '101 балл: на ярлыке 100, на клетке 1'], [0, null, '0 баллов'], [-2, null, '−2 балла']] as const) {
    const g = lay(3, (t) => { t.districts[ME]!.points = total; });
    const html = field({ game: g, styles: ['paper', 'paper'], read: g.quarter }).html();
    assert.equal(lapWords(total), words);
    assert.equal(html.match(/lap-tag.*?>(\d+\+)</)?.[1] ?? null, tag, `${total}: ярлык`);
    assert.match(html, new RegExp(`score-0[^>]*>${String(total).replace('-', '−')}<`), `${total}: табличка`);
    assert.ok(tipWords(g, 'pawn-0')!.now!.startsWith(words));
  }
});

test('на дорожке сказано, что отчёт ещё впереди; сдан — сказано и это', () => {
  let end: Party | null = null;
  through(3, 5, (party) => {
    const html = field(party).html();
    assert.match(html, party.game.result ? /баллы, отчёт сдан/ : /баллы · отчёт ещё впереди/);
    if (party.game.result) end = party;
  });
  assert.ok(end);
});

test('выключатель: по умолчанию включено, выбор помнится, битая или закрытая память — включено', () => {
  const data = new Map<string, string>();
  const storage = (get: () => unknown) => Object.defineProperty(globalThis, 'localStorage', { configurable: true, get });
  storage(() => ({ getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } }));
  assert.ok(tipsMemory().on());
  tipsMemory().choose(false);
  assert.ok(!tipsMemory().on());
  assert.deepEqual([...data], [['ou_tips', 'off']]);
  tipsMemory().choose(true);
  assert.ok(tipsMemory().on());
  data.set('ou_tips', '{"');
  assert.ok(tipsMemory().on());
  storage(() => { throw new Error('нет доступа'); });
  const memory = tipsMemory();
  assert.ok(memory.on());
  memory.choose(false);
  assert.ok(!memory.on(), 'помним, пока открыта страница');
  assert.ok(show(newGameScreen(() => {}, () => {}, false, memory)).has('tips'));
});
