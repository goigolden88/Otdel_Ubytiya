// Слово соседа (У-22, У-25): кому какой нрав достался, как с ним ходят боты, и что знает о нём
// игрок. Правила расписки — в notes.test.ts, сверка с расчётом — npm run bots -- --dogovor.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOTS, type BotStyle, type Word } from '../src/data/bots.ts';
import type { Habit } from '../src/data/habits.ts';
import { DISTRICTS, type Players } from '../src/data/tables.ts';
import { answerNeighbour, createParty, ME, openQuarter, playToMe, restoreParty, waitsForMe, type Party } from '../src/party.ts';
import { advise, type Advice } from '../src/rules/advice.ts';
import { asksFee, botMove, paysFee, scorer } from '../src/rules/bots.ts';
import { act, newGame } from '../src/rules/game.ts';
import { legalMoves, whyNot } from '../src/rules/moves.ts';
import { createRandom, sample, shuffle } from '../src/rules/random.ts';
import { district } from '../src/rules/state.ts';
import type { Game, LogEntry, Move } from '../src/rules/types.ts';
import { adviceText, hisWords, LINE_LIMIT, TITLE_LIMIT } from '../src/ui/advice-words.ts';
import { protocol } from '../src/ui/protocol.ts';
import { added, END, lay, LOOSE, paper, play, STRICT, until, withNotes } from './table.ts';

const TABLE_SIZES = [2, 3, 4, 5, 6] as const satisfies readonly Players[];
const NOTHING: ReadonlySet<string> = new Set();
const HOST = 1;
const NOISY: [Habit, Habit] = ['whistle', 'stock']; // «лишний» там, где запреты LOOSE
const ON = { options: { notes: true } };
const counted = (g: Game, kind: LogEntry['kind']): number => g.log.filter((e) => e.kind === kind).length;

// ── Жребий ──

test('нрав — жребий от зерна: у соседей пополам, у человека всегда «платит»; кубика, стилей и участков он не сдвигает', () => {
  let liars = 0, all = 0;
  const styles: BotStyle[] = ['paper', 'risk', 'trade', 'faker', 'careful', 'mixed'];
  for (const players of TABLE_SIZES) {
    for (let seed = 0; seed < 400; seed++) {
      const party = createParty(players, seed), { faces, words, ...bare } = party.game;
      assert.deepEqual(createParty(players, seed), party);
      assert.deepEqual(createParty(players, seed, 3).game.words, words, 'выбор участка нрава не меняет');
      assert.equal(words!.length, players);
      assert.equal(words![ME], 'honest');
      assert.ok(words!.every((word) => word === 'honest' || word === 'never'));
      liars += words!.filter((word) => word === 'never').length;
      all += players - 1;
      // Всё остальное — ровно то, что выходило до жребия.
      assert.deepEqual(party.styles, sample(createRandom(~seed), styles, players - 1));
      assert.deepEqual(faces, shuffle(createRandom(seed ^ 0x5ea7), DISTRICTS.map((_, face) => face)).slice(0, players));
      assert.deepEqual(bare, openQuarter(newGame({ players, seed }), party.styles));
    }
  }
  assert.ok(Math.abs(liars / all - 0.5) < 0.03, `не платят ${liars} из ${all}`);
});

test('запись без нрава, с битым нравом и прошлой сборки открывается: жребий — тот же', () => {
  const party = createParty(4, 9), record = () => JSON.parse(JSON.stringify(party));
  assert.deepEqual(restoreParty(record()), party);
  const wrongs: unknown[] = [undefined, null, 'honest', {}, [], ['honest', 'never', 'honest'], ['honest', 'never', 'honest', 'gain'],
    ['never', 'never', 'honest', 'honest'], ['honest', 'honest', 'honest', 7]];
  for (const wrong of wrongs) {
    const broken = record();
    if (wrong === undefined) delete broken.game.words;
    else broken.game.words = wrong;
    assert.deepEqual(restoreParty(broken), party, JSON.stringify(wrong));
  }
  // Годный чужой жребий — не поломка: его и оставляют.
  const other = record();
  other.game.words = party.game.words!.map((word, seat) => (seat === ME || word === 'never' ? 'honest' : 'never'));
  assert.deepEqual(restoreParty(other)!.game.words, other.game.words);
});

// ── Боты ──

// Стол с долгом: ходит место 0, срок — этот ход, у хозяина два дела.
const owing = (change: (g: Game) => void = () => {}, players: Players = 3): Game => lay(players, (g) => {
  g.quarter = 2;
  Object.assign(district(g, ME), { owes: { to: HOST, quarter: 2 }, open: [paper(1, 1), paper(2, 2)] });
  Object.assign(district(g, HOST), { bans: [...LOOSE], open: [paper(10, 1, 0, NOISY), paper(11, 3, 0, NOISY)] });
  change(g);
}, ON);
const styled = Object.keys(BOTS) as BotStyle[];

test('«платит» ставит обещанную подпись раньше всего, «не платит» — никогда, какого бы стиля ни был', () => {
  for (const style of styled.filter((one) => one !== 'novice')) {
    // Дело, которое подпись не закроет: меньше подарок сопернику.
    assert.deepEqual(botMove(owing(), style, 'honest'), { kind: 'repay', case: 11 }, style);
    assert.notEqual(botMove(owing(), style, 'never').kind, 'repay', style);
    assert.ok(legalMoves(owing()).every((move) => move.kind !== 'repay' || scorer(owing(), ME, BOTS[style], 'never')(move) === null));
    // Нрав берётся из партии, а без него — от стиля.
    assert.equal(botMove({ ...owing(), words: ['honest', 'honest', 'honest'] }, style).kind, 'repay');
    assert.notEqual(botMove({ ...owing(), words: ['never', 'honest', 'honest'] }, style).kind, 'repay');
  }
  for (const style of ['paper', 'trade', 'careful'] as const) assert.equal(botMove(owing(), style).kind, 'repay');
});

test('в тот же ход, что взяли расписку, боты и советчик не платят, хоть правила и разрешают', () => {
  const early = owing((g) => { district(g, ME).owes = { to: HOST, quarter: 3 }; });
  assert.equal(whyNot(early, { kind: 'repay', case: 11 }), null);
  for (const style of styled) assert.notEqual(botMove(early, style, 'honest').kind, 'repay', style);
  const advice = advise(early, NOTHING)!;
  for (const choice of [advice, advice.instead, advice.untried]) assert.notEqual(choice?.move.kind, 'repay');
  assert.equal(advise(owing(), NOTHING)!.move.kind, 'repay');
});

test('«не платит» предлагает расписку охотнее: обещание ему ничего не стоит', () => {
  const g = lay(3, (t) => {
    district(t, ME).open = [paper(1, 1)];
    Object.assign(district(t, HOST), { bans: [...LOOSE], open: [paper(10, 3, 0, NOISY)] });
  }, ON), noted: Move = { kind: 'move', case: 1, to: HOST, note: true };
  const worth = (word: Word) => scorer(g, ME, BOTS.trade, word)(noted)!.reduce((sum, { amount }) => sum + amount, 0);
  assert.equal(worth('never') - worth('honest'), 1 + 2 / 2);
  assert.deepEqual(botMove(g, 'trade', 'never'), noted);
  assert.deepEqual(botMove(g, 'trade', 'honest'), { kind: 'move', case: 1, to: HOST });
});

test('хозяин-бот: под расписку — всегда да; с клеймом на просящем — печать за любое дело', () => {
  const g = (branded: boolean) => lay(3, (t) => {
    Object.assign(district(t, ME), { open: [paper(1, 1), paper(3, 3)], branded });
    Object.assign(district(t, HOST), { bans: [...LOOSE], open: [paper(10, 2, 0, NOISY)] });
  }, ON);
  for (const id of [1, 3]) {
    const asked = act(g(false), { kind: 'move', case: id, to: HOST, note: true });
    for (const style of styled) assert.deepEqual(botMove(asked, style), { kind: 'consent', answer: 'accept' });
  }
  for (const [branded, answer] of [[false, 'accept'], [true, 'fee']] as const) {
    assert.equal(asksFee(g(branded), ME, HOST, paper(1, 1)), branded);
    assert.deepEqual(botMove(act(g(branded), { kind: 'move', case: 1, to: HOST }), 'paper'), { kind: 'consent', answer });
  }
});

test('два дела за квартал хозяин не примет и под расписку — ни одно, ни другое', () => {
  const start = lay(3, (t) => {
    district(t, ME).open = [paper(1, 2), paper(2, 2)];
    Object.assign(district(t, HOST), { bans: [...LOOSE], open: [paper(10, 2, 0, NOISY)] });
  }, { options: { notes: true, specialsPerTurn: Infinity } });
  for (const note of [undefined, true] as const) {
    const once = play(start, { kind: 'move', case: 1, to: HOST, ...(note && { note }) }, { kind: 'consent', answer: 'accept' });
    for (const again of [{}, { note: true }] as const) assert.match(whyNot(once, { kind: 'move', case: 2, to: HOST, ...again })!, /уже принимал/);
    assert.ok(!legalMoves(once).some((move) => move.kind === 'move' && move.to === HOST));
  }
});

// Просьбу под расписку человек перевёл в печать: бот решает как об обычной.
test('«за печать» на просьбу под расписку: бот платит, если обычное переселение с печатью того стоит', () => {
  const asked = (note: boolean, seals: number, style: BotStyle, thickness: number) => {
    const his = structuredClone(act(lay(3, (t) => { district(t, ME).bans = [...LOOSE]; }, ON), END));
    Object.assign(district(his, 1), { open: [paper(1, thickness)], bans: [...STRICT], seals });
    district(his, ME).open = [paper(10, 2, 0, NOISY)];
    his.zones = his.zones.map(() => []);
    return { game: act(his, { kind: 'move', case: 1, to: ME, ...(note ? { note } : {}) }), styles: [style, 'paper'] as BotStyle[] };
  };
  for (const [seals, style, thickness, pays] of [[2, 'trade', 2, true], [0, 'trade', 2, false], [2, 'mixed', 1, false], [2, 'trade', 3, true]] as const) {
    for (const note of [false, true]) {
      const party = asked(note, seals, style, thickness), after = answerNeighbour(party, 'fee');
      assert.equal(paysFee(party.game, style), pays, `${style}, ${thickness}, ${note}`);
      assert.equal(counted(after, 'moved'), pays ? 1 : 0);
      assert.equal(district(after, 1).owes, null);
    }
  }
});

test('ловушка: последним действием переслать дело тому, кому должен, — подписать станет что, а нечем', () => {
  const trap = (actions: number) => owing((g) => {
    Object.assign(district(g, HOST), { open: [], streak: 3, points: 50 });
    district(g, ME).open = [];
    g.zones[0] = [paper(20, 3, 0, NOISY)];  // у третьего этот зверь законен: переслать можно только хозяину
    g.turn!.actions = actions;
  });
  const send: Move = { kind: 'send', case: 20, to: HOST }, last = trap(1);
  assert.equal(whyNot(last, send), null);
  assert.equal(counted(play(last, send, END), 'sued'), 1, 'это и есть иск');
  for (const style of ['paper', 'trade', 'careful', 'mixed'] as const) {
    assert.ok(scorer(last, ME, BOTS[style], 'never')(send), `${style}: кто не платит, тому всё равно`);
    assert.equal(scorer(last, ME, BOTS[style], 'honest')(send), null, style);
    assert.ok(scorer(trap(2), ME, BOTS[style], 'honest')(send), 'осталось чем подписать — можно');
  }
  // Советчик зовёт и к пробе — любой пересылке: в ловушку и так не заведёт.
  const tried = new Set(['sign', 'force', 'meeting', 'raid', 'move', 'folder', 'door', 'complaint', 'note', 'repay']);
  const both = (g: Game) => { const { move, instead, untried } = advise(g, tried)!; return [move, instead?.move, untried?.move].map((one) => one?.kind); };
  assert.ok(!both(last).includes('send'));
  assert.ok(both(trap(2)).includes('send'));
});

// ── Партии с советчиком ──

const LIAR_TABLES = [3, 4, 5, 6] as const;
// Все вопросы человеку: за него — советчик, а «за печать» решает сосед.
function follow({ game, styles }: Party, look: (g: Game, advice: Advice) => void = () => {}): Game {
  let g = game;
  while (g.ask) {
    if (!waitsForMe(g)) {
      g = playToMe(g, styles);
      continue;
    }
    const advice = advise(g, NOTHING)!, { move } = advice;
    look(g, advice);
    g = move.kind === 'consent' ? answerNeighbour({ game: g, styles }, move.answer as 'accept' | 'fee' | 'refuse') : act(g, move);
  }
  return g;
}

test('2000 партий: советчика обманывают в 20–30 %, сам он и «платит» не обманывают никого', (t) => {
  const games = 500;
  let cheated = 0, given = 0, taken = 0, suits = 0;
  withNotes(() => {
    for (const players of LIAR_TABLES) {
      for (let seed = 0; seed < games; seed++) {
        const party = createParty(players, seed), end = follow(party), about = `за столом ${players}, зерно ${seed}`;
        const sued = end.log.flatMap((e) => (e.kind === 'sued' ? [e] : []));
        for (const e of sued) assert.equal(party.game.words![e.seat], 'never', `слово нарушил тот, кто держит: место ${e.seat}, ${about}`);
        for (const e of end.log) if (e.kind === 'repaid') assert.equal(party.game.words![e.seat], 'honest', about);
        cheated += sued.some((e) => e.to === ME) ? 1 : 0;
        suits += sued.length;
        given += end.log.some((e) => e.kind === 'moved' && e.note && e.seat === ME) ? 1 : 0;
        taken += end.log.some((e) => e.kind === 'moved' && e.note && e.to === ME) ? 1 : 0;
      }
    }
  });
  const all = games * LIAR_TABLES.length, share = cheated / all;
  t.diagnostic(`партий ${all}: обманут в ${(100 * share).toFixed(1)} %, дал расписку в ${(100 * given / all).toFixed(0)} %, взял — в ${(100 * taken / all).toFixed(0)} %, исков за партию — ${(suits / all).toFixed(2)}`);
  assert.ok(share >= 0.2 && share <= 0.3, `обманут в ${(100 * share).toFixed(1)} % партий`);
  assert.ok(given / all > 0.8 && taken / all > 0.45 && suits > 0, `дал — ${given}, взял — ${taken}, исков — ${suits}`);
});

test('советчик: должен — первой обещанная подпись; вдвоём расписку не предлагает', () => {
  let due = 0;
  withNotes(() => {
    for (const players of TABLE_SIZES) {
      for (let seed = 0; seed < 60; seed++) {
        follow(createParty(players, seed), (g, advice) => {
          const offers = [advice, advice.instead, advice.untried].filter((one) => one?.move.kind === 'move' && one.move.note);
          if (players === 2) assert.equal(offers.length, 0, `вдвоём, зерно ${seed}`);
          const { owes } = district(g, ME);
          if (g.ask!.kind !== 'turn' || !owes || owes.quarter > g.quarter || !legalMoves(g).some((move) => move.kind === 'repay')) return;
          assert.equal(advice.move.kind, 'repay', `за столом ${players}, зерно ${seed}, квартал ${g.quarter}`);
          due++;
        });
      }
    }
  });
  assert.ok(due > 200, String(due));
});

// ── Тайна ──

test('нрав соседей подменили — совет, слова, протокол и цена соседа те же до буквы', () => {
  let checked = 0, noted = 0;
  withNotes(() => {
    for (let seed = 0; seed < 60; seed++) {
      follow(createParty(TABLE_SIZES[seed % 5]!, seed), (g, advice) => {
        const { words: _, ...none } = g, said = JSON.stringify([advice, adviceText(g, advice), protocol(g)]);
        const flipped = g.words!.map((word, seat): Word => (seat === ME || word === 'never' ? 'honest' : 'never'));
        for (const other of [{ ...g, words: flipped }, { ...g, words: g.words!.map((): Word => 'never') }, none] as Game[]) {
          const blind = advise(other, NOTHING)!;
          assert.equal(JSON.stringify([blind, adviceText(other, blind), protocol(other)]), said, `зерно ${seed}, квартал ${g.quarter}`);
          for (const [from, d] of g.districts.entries()) {
            for (const c of d.open) for (const host of g.districts.keys()) if (host !== from) assert.equal(asksFee(other, from, host, c), asksFee(g, from, host, c));
          }
        }
        checked++;
        noted += g.ask!.kind === 'consent' && g.ask!.note ? 1 : 0;
      });
    }
  });
  assert.ok(checked > 1000 && noted > 10, `${checked}, ${noted}`);
});

// ── Слова ──

// Та же примета приказа, что в watch.test.ts; «вы лишь не получите» — не приказ, а цена.
const ASKS = /[А-Яа-яё]+(?:йте|ьте|ите|итесь|йтесь|ьтесь)(?![а-яё])/, PRICE = 'вы лишь не получите';
function fits(g: Game, advice: Advice): ReturnType<typeof adviceText> {
  const text = adviceText(g, advice);
  assert.ok(text.what.length <= TITLE_LIMIT, `${text.what.length}: ${text.what}`);
  for (const line of [text.why, text.goal, text.untried, text.instead]) assert.ok(line === null || line.length <= LINE_LIMIT, `${line?.length}: ${line}`);
  for (const line of [text.what, text.why]) assert.doesNotMatch(hisWords(line).replace(PRICE, ''), ASKS);
  return text;
}
const only = (move: Move): Advice => ({ move, parts: [], worth: 0, instead: null, untried: null });

test('совет словами: под расписку, подпись по расписке, ответ на просьбу под расписку', () => {
  const g = lay(3, (t) => {
    Object.assign(district(t, ME), { open: [paper(1, 3)], seals: 0 });
    Object.assign(district(t, HOST), { bans: [...LOOSE], open: [paper(10, 3, 0, NOISY)] });
  }, ON);
  const offer = fits(g, only({ kind: 'move', case: 1, to: HOST, note: true }));
  assert.match(offer.what, /^Переселите под расписку: гр\. .+ → Крот$/);
  assert.match(offer.why, /\+5 баллов сразу вместо \+3 и без печати.*в следующий ход — ваша подпись/);

  const pay = (id: number, quarter = 2) => fits(owing((t) => {
    t.quarter = quarter;
    district(t, ME).owes!.quarter = quarter;
  }), only({ kind: 'repay', case: id }));
  assert.match(pay(11).what, /^Подпишите по расписке: гр\. .+, сосед Крот$/);
  assert.match(pay(11).why, /Обещано.*Не поставите — вам −3, карта «Взыскание» и клеймо: расписок с вас больше не возьмут/);
  assert.match(pay(10).why, /Подпись последняя: \+2 балла — соседу\. Не поставите — вам −3/);
  assert.match(pay(11, 7).why, /Не поставите — вам −4/);
  assert.match(hisWords(pay(11).what + pay(11).why), /^Подписывает.*Не поставит — /);

  const his = structuredClone(act(lay(3, (t) => { district(t, ME).bans = [...LOOSE]; }, ON), END));
  Object.assign(district(his, 1), { open: [paper(1, 3)], bans: [...STRICT] });
  district(his, ME).open = [paper(10, 2, 0, NOISY)];
  const asked = act(his, { kind: 'move', case: 1, to: ME, note: true });
  const reply = (now: Game, answer: 'accept' | 'fee' | 'refuse') => fits(now, only({ kind: 'consent', answer }));
  assert.equal(advise(asked, NOTHING)!.move.kind === 'consent' && adviceText(asked, advise(asked, NOTHING)!).what, 'Примите зверя под расписку');
  for (const answer of ['accept', 'fee', 'refuse'] as const) assert.match(reply(asked, answer).why, /[Сс]лово его не проверено/, answer);
  assert.match(reply(asked, 'accept').why, /Вам \+1 сейчас.*обманет — вам ещё \+1, ему −3/);
  assert.match(reply(asked, 'refuse').why, /Соседу сразу \+5/);
  // Подпись уже ставил — это видели все, и «не проверено» было бы неправдой.
  const proven: Game = { ...asked, log: [...asked.log, { kind: 'repaid', seat: 1, to: 2, case: 99, signs: 1 }] };
  for (const answer of ['accept', 'fee', 'refuse'] as const) assert.match(reply(proven, answer).why, /Обещанных подписей от него уже 1/, answer);
});

test('в партиях с расписками слова в пределе, а в наблюдении нет приказов', () => {
  const met = new Set<string>();
  withNotes(() => {
    for (let seed = 0; seed < 300; seed++) {
      follow(createParty(TABLE_SIZES[seed % 5]!, seed), (g, advice) => {
        const { move } = advice;
        met.add(move.kind === 'move' && move.note ? 'note' : g.ask!.kind === 'consent' && g.ask!.note ? 'consent' : move.kind);
        fits(g, advice);
        if (advice.untried) fits(g, { ...advice.untried, instead: null, untried: null }); // проба — такой же совет, когда её выбрали
      });
    }
  });
  for (const kind of ['note', 'repay', 'consent']) assert.ok(met.has(kind), kind);
});

const lines = (g: Game): string => protocol(g).flatMap((b) => b.lines).join('\n');

test('протокол: под расписку, подпись на чужом деле и чей это отъезд', () => {
  const g = lay(3, (t) => {
    district(t, ME).open = [paper(1, 3)];
    Object.assign(district(t, HOST), { bans: [...LOOSE], open: [paper(10, 2, 0, NOISY)] });
  }, ON);
  assert.match(lines(play(g, { kind: 'move', case: 1, to: HOST, note: true }, { kind: 'consent', answer: 'accept' }, END)), /переселение под расписку: гр\. .+ — участок «Овраг»/);

  const turn = (id: number, own: boolean) => {
    const start = owing((t) => { Object.assign(district(t, HOST), { plan: 'stock', planDone: 1 }); });
    return protocol(play(start, ...(own ? [{ kind: 'sign', case: 1 } as const] : []), { kind: 'repay', case: id }, END)).find((b) => b.seat === ME)!;
  };
  assert.match(turn(11, false).lines[0]!, /подпись по расписке — дело соседа: [^,]+, участок «Овраг»(;|$)/);
  assert.doesNotMatch(turn(11, false).lines[0]!, /подписей|убыл/);
  // Последняя подпись: убыл зверь соседа, и баллы, и план — его, а не мои.
  const closed = turn(10, true);
  assert.match(closed.lines[0]!, /подписей — 1, убыл гр\. [^,]+; подпись по расписке — дело соседа: гр\. .+, участок «Овраг», убыл, личный план там выполнен/);
  assert.equal(closed.lines[0]!.match(/убыл/g)!.length, 2);
  assert.doesNotMatch(closed.lines[0]!, /; личный план выполнен/);
  assert.match(closed.lines[1]!, /Крот \+5/);
});

test('протокол: расписка погашена, иск и карта «Взыскание» — с обеих сторон', () => {
  assert.match(lines(act(owing((t) => { district(t, HOST).open = []; }), END)), /расписка погашена: подписывать нечего/);
  const suit = (title: string) => until(owing(), END, (after) => lines(after).includes(title));
  const plain = lines(suit('Выездные заморожены'));
  assert.match(plain, /иск: подписи нет — вам −3, Крот \+1, взыскание «Выездные заморожены»/);
  assert.doesNotMatch(plain, /^Крот \+1$/m, 'об иске сказано один раз');
  assert.match(lines(suit('Премия перечислена потерпевшему')), /иск: подписи нет — вам −4, Крот \+2, взыскание/);

  // Должник — сосед: ходит он, а потерпевший — я.
  const his = structuredClone(act(lay(3, () => {}, ON), END));
  Object.assign(district(his, 1), { owes: { to: ME, quarter: 1 }, open: [] });
  district(his, ME).open = [paper(1, 2)];
  assert.match(lines(until(his, END, (after) => lines(after).includes('Выездные'))), /иск: подписи нет — Крот −3, вам \+1/);

  // В последнем квартале карты нет.
  const last = owing((t) => { t.quarter = t.rules.quarters; district(t, ME).owes!.quarter = t.quarter; });
  const said = lines(act(last, END));
  assert.match(said, /иск: подписи нет — вам −4, Крот \+1/);
  assert.doesNotMatch(said, /взыскание/);
  assert.ok(added(last, act(last, END)).some((e) => e.kind === 'sued' && e.card === null));
});
