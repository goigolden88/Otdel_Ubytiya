// Партия переживает закрытие: запись, чтение и негодные записи.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { Players } from '../src/data/tables.ts';
import { createParty, isMyTurn, myConsentAsk, myRiskAsk, playOn, restoreParty, type Party } from '../src/party.ts';
import { act } from '../src/rules/game.ts';
import { legalMoves } from '../src/rules/moves.ts';
import type { Game } from '../src/rules/types.ts';
import { erase, load, save } from '../src/save.ts';
import { startedNote } from '../src/ui/title.ts';
import { END, playToTurn, reply } from './table.ts';

const KEY = 'ou_game';
const TABLES: Players[] = [2, 3, 4, 5, 6];

let memory: Map<string, string>;
function setStorage(storage: PropertyDescriptor): void {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, ...storage });
}
beforeEach(() => {
  memory = new Map();
  setStorage({ value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, text: string) => { memory.set(key, text); },
    removeItem: (key: string) => { memory.delete(key); },
  } });
});

const firstSign = (g: Game) => legalMoves(g).find((m) => m.kind === 'sign');

function myTurn(g: Game): Game {
  for (let sign; (sign = firstSign(g)); ) g = act(g, sign);
  return act(g, END);
}

function toEnd({ game, styles }: Party): Game {
  let g = playToTurn(game, styles);
  while (!g.result) g = playToTurn(myTurn(g), styles);
  return g;
}

function reopen(party: Party): Party {
  save(party);
  const again = restoreParty(load());
  assert.deepEqual(again, party);
  return again!;
}

// Середина третьего своего хода: одна подпись стоит, действия остались.
function midTurn(players: Players): Party {
  const { game, styles } = createParty(players, 11);
  let g = playToTurn(game, styles);
  for (let turn = 1; turn < 3; turn++) g = playToTurn(myTurn(g), styles);
  g = act(g, firstSign(g)!);
  assert.ok(isMyTurn(g) && g.turn!.signed === 1 && g.turn!.actions > 0);
  return { game: g, styles };
}

test('закрыть и открыть — та же партия и тот же случай до самого отчёта, на любой стол', () => {
  let asked = 0, risky = 0;
  for (const players of TABLES) {
    const party = midTurn(players);
    const end = toEnd(party);
    assert.deepEqual(toEnd(reopen(party)), end, `посреди своего хода, участков ${players}`);

    // Закрывают после каждого хода бота, на каждой его просьбе и на рисковой карте.
    let { game } = party;
    const { styles } = party;
    while (!game.result) {
      if (myConsentAsk(game)) asked++;
      if (myRiskAsk(game)) risky++;
      const answer = reply(game);
      const next = isMyTurn(game) ? myTurn(game) : answer ? act(game, answer) : playOn(game, styles);
      game = reopen({ game: next, styles, read: next.quarter }).game;
    }
    assert.deepEqual(game, end, `после каждого хода, участков ${players}`);
  }
  assert.ok(asked > 0, 'ни один бот не попросил принять зверя');
  assert.ok(risky > 0, 'ни одной рисковой карты');
});

test('подпись под «Продолжить» — квартал и баллы', () => {
  const { game } = midTurn(4);
  game.districts[0]!.points = 21;
  assert.equal(startedNote({ ...game, quarter: 3 }), 'Квартал 3 из 7, баллов 21');
});

test('записи нет, она стёрта, битая или чужого вида — продолжать нечего', () => {
  const loaded = () => restoreParty(load());
  assert.equal(loaded(), null);
  save(midTurn(3));
  const good = memory.get(KEY)!;
  assert.ok(loaded());
  erase();
  assert.equal(loaded(), null);

  const { kind, value } = JSON.parse(good);
  memory.set(KEY, JSON.stringify({ kind: kind + 1, value }));
  assert.equal(loaded(), null, 'чужой номер вида');
  for (const text of ['', 'null', '7', '[]', '{}', good.slice(0, -40), JSON.stringify({ kind })]) {
    memory.set(KEY, text);
    assert.equal(loaded(), null, text.slice(0, 40));
  }
});

test('номер вида свой, а внутри не партия — продолжать нечего', () => {
  const spoiled: [string, (party: any) => void][] = [
    ['нет партии', (p) => { delete p.game; }],
    ['нет случая', (p) => { p.game.random = null; }],
    ['стола на семерых нет', (p) => { p.game.players = 7; }],
    ['ботов не хватает', (p) => { p.styles.pop(); }],
    ['незнакомый бот', (p) => { p.styles[0] = 'boss'; }],
    ['нет участка', (p) => { p.game.districts.pop(); }],
    ['участок без дел', (p) => { delete p.game.districts[1].open; }],
    ['баллы не число', (p) => { p.game.districts[0].points = null; }],
    ['в правилах не хватает числа', (p) => { delete p.game.rules.numbers.planGain; }],
    ['вопроса нет, а партия не кончена', (p) => { p.game.ask = null; }],
    ['квартал после последнего', (p) => { p.game.quarter = 99; }],
  ];
  for (const [what, spoil] of spoiled) {
    const party = JSON.parse(JSON.stringify(midTurn(4)));
    assert.ok(restoreParty(party));
    spoil(party);
    assert.equal(restoreParty(party), null, what);
  }
});

test('хранилище закрыто браузером — ни ошибки, ни записи', () => {
  setStorage({ get() { throw new Error('SecurityError'); } });
  save(createParty(2, 1));
  erase();
  assert.equal(load(), null);
});
