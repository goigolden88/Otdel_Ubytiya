// Партия переживает закрытие: запись, чтение и негодные записи.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { OPTIONS } from '../src/data/options.ts';
import type { Players } from '../src/data/tables.ts';
import { createParty, isMyTurn, myConsentAsk, myRiskAsk, playOn, restoreParty, type Party } from '../src/party.ts';
import { act } from '../src/rules/game.ts';
import { legalMoves } from '../src/rules/moves.ts';
import type { Game } from '../src/rules/types.ts';
import { erase, load, save } from '../src/save.ts';
import { startedNote } from '../src/ui/title.ts';
import { END, lay, LOOSE, paper, playToTurn, reply, withCards } from './table.ts';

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

// ── Расписки (У-21) ──

const NOTE_NUMBERS = ['noteCut', 'suitFee', 'suitGain', 'suitLastFee', 'penaltyFee', 'penaltyGain', 'penaltyVetoQuarters'];
const ORDER_NUMBERS = ['handLimit', 'boardSize', 'orderQuarters', 'backdateFee', 'tripSigns', 'certificateSigns', 'voidSeals', 'candyCut', 'candySeals', 'seizeSeals'];

// Та же партия, какой её записала бы сборка до приказов…
function beforeCards(party: Party): any {
  const old = JSON.parse(JSON.stringify(party)), { rules, districts, turn } = old.game;
  delete rules.options.cards;
  delete rules.orders;
  for (const name of ORDER_NUMBERS) delete rules.numbers[name];
  for (const name of ['inbox', 'board', 'discard']) delete old.game[name];
  for (const d of districts) delete d.hand;
  if (turn) delete turn.played;
  return old;
}

// …и ещё старше — до расписок: ни того, ни другого.
function beforeNotes(party: Party): any {
  const old = beforeCards(party), { rules, districts } = old.game;
  delete rules.options.notes;
  delete rules.penalty;
  for (const name of NOTE_NUMBERS) delete rules.numbers[name];
  for (const d of districts) {
    delete d.owes;
    delete d.branded;
  }
  return old;
}

test('запись до расписок открывается и доигрывается по прежним правилам, что бы ни стояло в ключе', () => {
  const now = OPTIONS.notes;
  try {
    for (const players of TABLES) {
      OPTIONS.notes = false;
      const party = midTurn(players), end = toEnd(party), old = beforeNotes(party), text = JSON.stringify(old);
      for (const key of [false, true]) {
        OPTIONS.notes = key;
        const again = restoreParty(old);
        assert.deepEqual(again, party, `участков ${players}, ключ ${key}`);
        assert.deepEqual(toEnd(again!), end);
        assert.ok(!end.log.some((e) => e.kind === 'repaid' || e.kind === 'sued' || e.kind === 'noteVoid'));
        assert.equal(JSON.stringify(old), text, 'сама запись цела');
      }
      // Пропало прежнее число — дописывать его некому.
      delete old.game.rules.numbers.planGain;
      assert.equal(restoreParty(old), null);
    }
  } finally {
    OPTIONS.notes = now;
  }
});

test('в новой записи пропало поле расписок — это поломка, а не старая сборка', () => {
  const spoiled: ((game: any) => void)[] = [
    (g) => { delete g.rules.numbers.suitFee; }, (g) => { delete g.rules.penalty; },
    (g) => { delete g.districts[1].owes; }, (g) => { delete g.districts[1].branded; },
  ];
  for (const spoil of spoiled) {
    const party = JSON.parse(JSON.stringify(midTurn(4)));
    spoil(party.game);
    assert.equal(restoreParty(party), null, String(spoil));
  }
});

// ── Приказы (У-27) ──

test('запись до приказов открывается и доигрывается без них, что бы ни стояло в ключе', () => {
  for (const players of TABLES) {
    const party = midTurn(players), end = toEnd(party), old = beforeCards(party), text = JSON.stringify(old);
    assert.ok(party.game.rules.options.notes, 'расписки в ней уже есть');
    const check = () => {
      const again = restoreParty(old);
      assert.deepEqual(again, party, `участков ${players}, ключ ${OPTIONS.cards}`);
      assert.deepEqual(toEnd(again!), end);
      assert.ok(!end.log.some((e) => e.kind === 'took' || e.kind === 'tookBlind' || e.kind === 'burnt'));
      // До расписок — то же, даже если сегодня включено и то, и другое.
      const oldest = restoreParty(beforeNotes(party))!;
      assert.deepEqual([oldest.game.rules.options.notes, oldest.game.rules.options.cards], [false, false]);
      assert.ok(toEnd(oldest).result);
    };
    check();
    withCards(check);
    assert.equal(JSON.stringify(old), text, 'сама запись цела');
    // На карте квартала хода ещё нет: дописывать в него нечего.
    const between = beforeCards({ ...party, game: { ...party.game, turn: null, ask: { kind: 'risk', seat: 0, gain: 3, loss: 2 } } });
    assert.equal(restoreParty(between)!.game.turn, null);
  }
});

test('в новой записи пропало поле приказов — это поломка, а не старая сборка', () => {
  const spoiled: ((game: any) => void)[] = [
    (g) => { delete g.rules.numbers.boardSize; }, (g) => { delete g.rules.numbers.orderQuarters; }, (g) => { delete g.rules.orders; },
    (g) => { delete g.inbox; }, (g) => { delete g.board; }, (g) => { delete g.discard; }, (g) => { delete g.districts[1].hand; },
  ];
  for (const spoil of spoiled) {
    const party = JSON.parse(JSON.stringify(midTurn(4)));
    spoil(party.game);
    assert.equal(restoreParty(party), null, String(spoil));
  }
});

test('партия с приказами переживает закрытие: на вопросе «взять», с картами на руке, со «Справкой» на деле', () => {
  const met = { ask: 0, hand: 0, extra: 0, played: 0 };
  for (const players of TABLES) {
    for (const key of [true, false]) {
      const { game, styles } = createParty(players, 11, null, { cards: true });
      const order = (g: Game) => legalMoves(g).find((m) => m.kind === 'play');
      const step = (g: Game): Game => {
        const mine = isMyTurn(g) ? order(g) ?? firstSign(g) ?? END : g.ask!.kind === 'take' && g.ask!.seat === 0 ? { kind: 'take', place: null } as const : reply(g);
        // Берут вслепую, а боты играют свои карты: иначе «Справки» на чужом деле не дождаться.
        const theirs = !mine && g.ask!.kind === 'turn' ? order(g) : undefined;
        return mine ?? theirs ? act(g, (mine ?? theirs)!) : playOn(g, styles);
      };
      let open = game, closed = game;
      const run = () => {
        while (open.ask) {
          if (open.ask.kind === 'take') met.ask++;
          if (open.districts.some((d) => d.hand.length)) met.hand++;
          if (open.turn?.played) met.played++;
          if (open.districts.some((d) => d.open.some((c) => c.extra))) met.extra++;
          open = step(open);
          closed = step(reopen({ game: closed, styles }).game);
        }
      };
      // Ключ сегодня — любой: доигрывают по своим настройкам.
      if (key) withCards(run);
      else run();
      assert.deepEqual(closed, open);
      assert.equal(reopen({ game: closed, styles }).game.rules.options.cards, true);
    }
  }
  for (const [what, times] of Object.entries(met)) assert.ok(times, `ни разу: ${what} ${JSON.stringify(met)}`);
});

test('долг и вопрос «примите под расписку» переживают закрытие', () => {
  const styles: Party['styles'] = ['paper', 'paper'];
  const g = lay(3, (t) => {
    t.words = ['honest', 'honest', 'never']; // как у любой партии с экрана
    t.districts[0]!.open = [paper(1, 3)];
    Object.assign(t.districts[1]!, { bans: [...LOOSE], open: [paper(10, 2, 0, ['whistle', 'stock'])] });
  }, { options: { notes: true } });
  const asked = reopen({ game: act(g, { kind: 'move', case: 1, to: 1, note: true }), styles }).game;
  assert.deepEqual(asked.ask, { kind: 'consent', seat: 1, from: 0, case: 1, note: true });
  const owing = reopen({ game: act(asked, { kind: 'consent', answer: 'accept' }), styles }).game;
  assert.deepEqual([owing.rules.options.notes, owing.districts[0]!.owes], [true, { to: 1, quarter: 2 }]);
  // Клеймо и иск — тоже: дальше партия та же, что без закрытия.
  let [open, closed] = [owing, owing];
  while (open.ask) {
    open = act(open, END);
    closed = reopen({ game: act(closed, END), styles }).game;
  }
  assert.deepEqual(closed, open);
  assert.ok(open.districts[0]!.branded && open.log.some((e) => e.kind === 'sued'));
});

test('хранилище закрыто браузером — ни ошибки, ни записи', () => {
  setStorage({ get() { throw new Error('SecurityError'); } });
  save(createParty(2, 1));
  erase();
  assert.equal(load(), null);
});
