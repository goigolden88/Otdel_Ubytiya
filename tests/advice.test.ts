// Советчик: бот от слагаемых не изменился; совет есть на каждом вопросе, его числа — числа
// правил, чужих тайн он не знает и играет не хуже бота. Экран: знак ведёт к ходу.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { adviceMemory } from '../src/advice.ts';
import { BOTS, type BotStyle } from '../src/data/bots.ts';
import { ORDERS } from '../src/data/orders.ts';
import type { Players } from '../src/data/tables.ts';
import { hintMemory } from '../src/hints.ts';
import { createParty, isMyTurn, ME, openQuarter, playOn, playToMe, restoreParty, waitsForMe } from '../src/party.ts';
import { advise, DEEDS, deedsIn, NOTE_DEEDS, ORDER_DEEDS, type Advice } from '../src/rules/advice.ts';
import { botMove, scorer, worthOf } from '../src/rules/bots.ts';
import { act, auditLoss, auditOdds, newGame } from '../src/rules/game.ts';
import { ladderTotal, stepGain } from '../src/rules/ladder.ts';
import { extraFee, legalMoves } from '../src/rules/moves.ts';
import { DIE_FACES } from '../src/rules/random.ts';
import { caseValue, district, findCase, isLast } from '../src/rules/state.ts';
import type { Game, Move, Venture } from '../src/rules/types.ts';
import { adviceText, betOf, LINE_LIMIT, rollReason, TITLE_LIMIT } from '../src/ui/advice-words.ts';
import { gameScreen, type FieldDoes } from '../src/ui/game.ts';
import { newGameScreen, type Start } from '../src/ui/new-game.ts';
import { stakes } from '../src/ui/outcome.ts';
import { rulesScreen } from '../src/ui/rules.ts';
import { rulesText } from '../src/ui/rules-text.ts';
import { el } from '../src/ui/dom.ts';
import { installDom, show } from './dom.ts';
import { added, END, lay, LOOSE, paper, PLAIN, play, withCards, withDie, withoutNotes } from './table.ts';

installDom();
const TABLE_SIZES = [2, 3, 4, 5, 6] as const satisfies readonly Players[];
const NOTHING: ReadonlySet<string> = new Set();
// Обещание советчика — одно и то же и с расписками, и без них: старые партии ещё доигрывают. И с
// приказами — тоже.
function both(name: string, run: (notes: boolean, cards: boolean) => void): void {
  test(name, () => run(true, false));
  test(`${name} — и без расписок`, () => withoutNotes(() => run(false, false)));
  test(`${name} — и с приказами`, () => withCards(() => run(true, true)));
}
// Ход по имени: приказ — каждый свой.
const nameOf = (move: Move): string => (move.kind === 'play' ? `play ${move.order}` : move.kind === 'move' && move.note ? 'note' : move.kind);
const PLAYS = ORDERS.map(({ kind }) => `play ${kind}`);

// ── Бот остался прежним ──

// Каждый ход и итог 100 партий: снято до того, как оценка стала списком слагаемых, и до расписок.
// Поэтому партии здесь — без них: так же идёт и та, что начата до обновления.
const PRINTS: Readonly<Record<number, [number, string]>> = {
  2: [7170, '2eca818618a5dcb3'], 3: [9804, '7406384552fe8940'], 4: [13066, 'd26f7ea45411b0b2'],
  5: [14102, 'ae45e7cc0ef00903'], 6: [16958, 'b22e87de3e23e7b1'],
};

test('боты ходят в точности как до советчика', () => {
  const styles = Object.keys(BOTS) as BotStyle[];
  for (const players of TABLE_SIZES) {
    const print = createHash('sha256');
    let moves = 0;
    for (let seed = 0; seed < 100; seed++) {
      let g = newGame({ players, seed, ...PLAIN });
      while (g.ask) {
        const move = botMove(g, styles[(g.ask.seat + seed) % styles.length]!);
        print.update(JSON.stringify(move));
        moves++;
        g = act(g, move);
      }
      print.update(JSON.stringify([g.result, g.districts.map((d) => [d.points, d.departed, d.seals])]));
    }
    assert.deepEqual([moves, print.digest('hex').slice(0, 16)], PRINTS[players], `за столом ${players}`);
  }
});

// Ход виден не всегда: бот испугался проверки на 1 % меньше — а выбрал то же. Поэтому и сами
// оценки, все до одной, — с кода до советчика; пересылки среди них — триста с лишним.
const WORTHS: Readonly<Record<number, [number, string]>> = {
  2: [9279, 'e7e2aa22898eac73'], 3: [13432, '1c163c4908ca994a'], 4: [19618, '5d48e3b8bee4466f'],
  5: [24961, 'da3dcf6ccd2df9de'], 6: [30361, '4f50f45e59dfc69c'],
};

test('каждый ход боты ценят в точности как до советчика', () => {
  const styles = Object.keys(BOTS) as BotStyle[];
  for (const players of TABLE_SIZES) {
    const print = createHash('sha256');
    let count = 0;
    for (let seed = 0; seed < 20; seed++) {
      let g = newGame({ players, seed, ...PLAIN });
      while (g.ask) {
        const score = g.ask.kind === 'turn' ? scorer(g, g.ask.seat, BOTS.mixed) : null;
        for (const move of score ? legalMoves(g) : []) {
          const parts = score!(move);
          if (!parts) continue;
          print.update(`${JSON.stringify(move)} ${worthOf(parts).toFixed(6)}`);
          count++;
        }
        g = act(g, botMove(g, styles[(g.ask.seat + seed) % styles.length]!));
      }
    }
    assert.deepEqual([count, print.digest('hex').slice(0, 16)], WORTHS[players], `за столом ${players}`);
  }
});

// ── Партии со советчиком ──

// Все вопросы человеку в партии; в нечётных он слушает и «ещё не пробовали».
function eachAsk(players: Players, seed: number, look: (g: Game, advice: Advice, tried: ReadonlySet<string>) => void): Game {
  const party = createParty(players, seed);
  let g = party.game, tried: ReadonlySet<string> = NOTHING;
  while (g.ask) {
    if (!waitsForMe(g)) {
      g = playToMe(g, party.styles);
      continue;
    }
    tried = new Set(deedsIn(g.log, ME));
    const advice = advise(g, tried);
    assert.ok(advice, `совета нет: ${g.ask.kind}, зерно ${seed}`);
    look(g, advice, tried);
    g = act(g, seed % 2 && advice.untried ? advice.untried.move : advice.move);
  }
  return g;
}

const numbersOf = (words: string): number[] => (words.match(/[−+]?\d+/g) ?? []).map((n) => Number(n.replace('−', '-')));
const same = (a: Move, b: Move): boolean => JSON.stringify(a) === JSON.stringify(b);

// Что эта фраза обязана сказать — посчитано заново: ход делают, а бросок считает окно.
function expected(g: Game, move: Move): number[] {
  const me = district(g, ME), n = g.rules.numbers, { ladders } = g.rules;
  const luck = (bet: Venture): number[] => {
    const { plain, sealed } = stakes(g, bet);
    return [plain, ...(sealed !== null && sealed > plain ? [sealed] : [])].map((share) => Math.round(share * DIE_FACES));
  };
  const gained = (after: Game): number => added(g, after).reduce((sum, e) => (e.kind === 'points' && e.seat === ME ? sum + e.amount : sum), 0);
  const papers = me.folders + me.safe, folder = ladderTotal(ladders.folders, papers + 1) - ladderTotal(ladders.folders, papers);
  switch (move.kind) {
    case 'sign': {
      const after = act(g, move);
      return added(g, after).some((e) => e.kind === 'closed') ? [gained(after)] : [];
    }
    case 'force': case 'meeting': case 'raid': {
      const bet = betOf(move), now = stakes(g, bet);
      const plan = me.plan && me.planDone + now.cases.filter(({ case: c }) => c.habits.includes(me.plan!)).length >= n.planCases ? n.planGain : 0;
      // Во что обойдётся провал — по самому провалу; у собрания он — карта, и обещано худшее.
      return [...luck(bet), now.total + plan, move.kind === 'meeting' ? -n.consequenceBigFee - extraFee(g) : gained(withDie(g, move, 1))];
    }
    // Слово нарушено — иск по самому иску; карта за ним — уже случай.
    case 'repay': {
      const suit = added(g, act(g, END)).flatMap((e) => (e.kind === 'points' && e.seat === ME && e.why === 'suit' ? [e.amount] : []));
      return [isLast(g) ? suit[0]! + suit[1]! : suit[0]!];
    }
    case 'move': {
      const asked = act(g, move), after = asked.ask?.kind === 'consent' ? act(asked, { kind: 'consent', answer: 'accept' }) : asked;
      return [gained(after), stepGain(ladders.contracts, me.contracts)];
    }
    case 'folder':
      return [folder, Math.round(auditOdds(g, me.folders + 1).plain * DIE_FACES)];
    case 'door':
      return [folder, -n.safeFee];
    case 'complaint': {
      const fee = extraFee(g);
      return [(move.safe ? n.safeGain : n.complaintGain) - (move.safe ? 0 : fee), -n.complaintFee - fee];
    }
    // Приказ: сколько принесёт — по самому ходу, согласие соседа считая, и чего стоит.
    case 'play': {
      const asked = act(g, move), after = asked.ask?.kind === 'consent' ? act(asked, { kind: 'consent', answer: 'accept' }) : asked;
      switch (move.order) {
        case 'backdate': return [-n.backdateFee];
        case 'candy': return [gained(after), stepGain(ladders.contracts, me.contracts)];
        case 'trip': return gained(after) ? [gained(after)] : [findCase(g, ME, move.case)!.case.signs, findCase(after, ME, move.case)!.case.signs];
        case 'certificate': return [caseValue(g, after.districts.flatMap(({ open }) => open).find((c) => c.id === move.case)!)];
        case 'seize': return [district(g, move.target).hand.filter(({ open }) => !open).length];
        case 'void': return gained(after) ? [gained(after)] : move.from === null && district(after, ME).seals > me.seals ? [me.seals, district(after, ME).seals] : [];
      }
    }
    default:
      return [];
  }
}

both('200 партий на столах 2–6: совет есть на каждом вопросе, ход допустим, слова в пределе, числа — из правил, слово держит', (notes, cards) => {
  const asked = new Set<string>(), advised = new Set<string>();
  let kept = 0, chained = 0;
  for (let seed = 0; seed < 200; seed++) {
    const { log } = eachAsk(TABLE_SIZES[seed % 5]!, seed, (g, advice, tried) => {
      asked.add(g.ask!.kind === 'rollSeal' ? `rollSeal ${g.ask!.roll.for === 'safe' ? 'safe' : 'roll'}` : g.ask!.kind === 'consent' && (g.ask!.note || g.ask!.order) ? `consent ${g.ask!.order ?? 'note'}` : g.ask!.kind);
      advised.add(nameOf(advice.move));
      // Приказ ради другого хода: он назван, и следом советуют именно его.
      if (advice.next) {
        assert.ok(advice.move.kind === 'play' && ['backdate', 'certificate'].includes(advice.move.order));
        assert.deepEqual(advise(act(g, advice.move), tried)!.move, advice.next, `зерно ${seed}, ${JSON.stringify(advice.move)}`);
        chained++;
      } else assert.ok(advice.move.kind !== 'play' || advice.move.order !== 'backdate', '«Задним числом» само по себе');
      const may = legalMoves(g), text = adviceText(g, advice), about = `зерно ${seed}, ${JSON.stringify(advice.move)}`;
      for (const choice of [advice, advice.instead, advice.untried]) {
        if (choice) assert.ok(may.some((move) => same(move, choice.move)), `нельзя: ${about}`);
      }
      assert.ok(text.what && text.why, `молчит: ${about}`);
      assert.ok(text.what.length <= TITLE_LIMIT, `${text.what.length}: ${text.what}`);
      for (const words of [text.why, text.goal, text.untried, text.instead]) {
        assert.ok(words === null || words.length <= LINE_LIMIT, `${words?.length}: ${words}`);
        assert.doesNotMatch(words ?? '', /undefined|NaN|null/);
      }
      if (advice.untried) assert.notEqual(advice.untried.move.kind, advice.move.kind);
      const said = numbersOf(text.why);
      for (const n of expected(g, advice.move)) assert.ok(said.includes(n), `нет ${n}: ${text.why} (${about})`);
      if (g.ask!.kind === 'risk') {
        assert.ok(said.includes(g.ask!.gain) && said.includes(-g.ask!.loss), text.why);
        // Рискуют, только если печать в запасе.
        if (advice.move.kind === 'risk' && advice.move.take) assert.ok(district(g, ME).seals > 0, text.why);
      }
      if (g.ask!.kind === 'auditSeal') assert.ok(said.includes(auditLoss(district(g, ME).folders)), text.why);
    });
    // Кто ходит только по советам, обещанную подпись ставит всегда.
    if (seed % 2 === 0) assert.ok(!log.some((e) => e.kind === 'sued' && e.seat === ME), `иск к тому, кто слушал советчика, зерно ${seed}`);
    kept += log.filter((e) => e.kind === 'repaid' && e.seat === ME).length;
  }
  assert.equal(kept > 20, notes, `обещанных подписей — ${kept}`);
  assert.deepEqual([...asked].sort(), ['auditSeal', 'consent', ...(cards ? ['consent candy'] : []), ...(notes ? ['consent note'] : []), ...(cards ? ['consent trip'] : []),
    'risk', 'rollSeal roll', 'rollSeal safe', ...(cards ? ['take'] : []), 'turn']);
  assert.equal(chained > 5, cards, String(chained));
  for (const kind of ['sign', 'force', 'meeting', 'raid', 'move', 'folder', 'door', 'complaint', 'end', ...(notes ? ['note', 'repay'] : []), ...(cards ? ['take', ...PLAYS] : [])]) assert.ok(advised.has(kind), `ни разу не посоветовал ${kind}`);
});

test('«успеете» — только если успеть можно: и под вето суда, и в последний квартал', () => {
  let veto = 0, soon = 0;
  for (let seed = 0; seed < 400; seed++) {
    eachAsk(TABLE_SIZES[seed % 5]!, seed, (g, advice) => {
      if (g.ask!.kind !== 'turn' || advice.move.kind !== 'sign') return;
      const { case: id } = advice.move, { why } = adviceText(g, advice), about = `зерно ${seed}, квартал ${g.quarter}: ${why}`;
      let now = g;
      while (findCase(now, ME, id) && legalMoves(now).some((move) => same(move, { kind: 'sign', case: id }))) now = act(now, { kind: 'sign', case: id });
      const closes = !findCase(now, ME, id);
      if (/успеете/.test(why)) assert.ok(closes, about);
      if (isLast(g)) assert.ok(closes, `в последний квартал — подпись, от которой ничего не будет: ${about}`);
      soon += /успеете/.test(why) ? 1 : 0;
      veto += (district(g, ME).veto.sign ?? 0) >= g.quarter ? 1 : 0;
    });
  }
  assert.ok(veto > 20 && soon > 100, `${veto}, ${soon}`);
});

test('цена провала названа целиком: папки в сейфе и подписи на делах тоже пропадут', () => {
  const met = { safe: 0, raid: 0, force: 0, sealSafe: 0, sealForce: 0 };
  const lossOf = (g: Game, after: Game): number => added(g, after).reduce((sum, e) => (e.kind === 'points' && e.seat === ME ? sum + e.amount : sum), 0);
  for (let seed = 0; seed < 600; seed++) {
    eachAsk(TABLE_SIZES[seed % 5]!, seed, (g, advice) => {
      const { why } = adviceText(g, advice), { move } = advice, about = `зерно ${seed}, квартал ${g.quarter}: ${why}`;
      const ask = g.ask!, roll = ask.kind === 'rollSeal' ? ask.roll : move.kind === 'raid' || move.kind === 'force' ? betOf(move) : null;
      if (roll?.for !== 'raid' && roll?.for !== 'force') return;
      if (ask.kind === 'rollSeal' && !(move.kind === 'seal' && move.use)) return;
      const after = ask.kind === 'rollSeal' ? act(g, { kind: 'seal', use: false }) : withDie(g, move, 1);
      assert.ok(numbersOf(why).includes(lossOf(g, after)), `провал — ${lossOf(g, after)}: ${about}`);
      const cases = roll.for === 'force' ? [findCase(g, ME, roll.case)!.case] : [...district(g, ME).open, ...g.zones[roll.zone]!];
      const signed = cases.some((c) => c.signs), safe = roll.for === 'raid' && district(g, ME).safe > 0;
      if (signed) assert.match(why, /Провал.*подпис|без неё.*подпис/, about);
      if (safe) assert.match(why, /сейф/, about);
      assert.ok(why.length <= LINE_LIMIT, `${why.length}: ${why}`);
      if (ask.kind === 'rollSeal') met[roll.for === 'raid' && safe ? 'sealSafe' : 'sealForce']++;
      else met[roll.for] += signed ? 1 : 0, met.safe += safe ? 1 : 0;
    });
  }
  for (const [what, times] of Object.entries(met)) assert.ok(times, `ни разу: ${what} ${JSON.stringify(met)}`);
});

test('жалоба на сейф: пустой сейф — тоже провал, и о печати сказано, что она может уйти зря', () => {
  let asked = 0, sealed = 0;
  for (let seed = 0; seed < 300; seed++) {
    eachAsk(TABLE_SIZES[seed % 5]!, seed, (g, advice) => {
      const { move } = advice, { why } = adviceText(g, advice);
      if (move.kind === 'complaint' && move.safe) asked++;
      else if (g.ask!.kind === 'rollSeal' && g.ask!.roll.for === 'safe' && move.kind === 'seal' && move.use) sealed++;
      else return;
      assert.match(why, /пуст/, why);
      assert.ok(numbersOf(why).includes(-g.rules.numbers.complaintFee), why);
      if (g.ask!.kind === 'rollSeal') assert.match(why, /зря/, why);
    });
  }
  assert.ok(asked > 5 && sealed > 5, `${asked}, ${sealed}`);
});

both('«почему не…» не спорит со следующим советом того же хода', () => {
  const kindOf = (move: Move): string => (move.kind === 'play' ? nameOf(move) : move.kind);
  let checked = 0, pennants = 0;
  for (let seed = 0; seed < 400; seed++) {
    let said: { words: string; kind: string; quarter: number; pennant: boolean }[] = [];
    const end = eachAsk(TABLE_SIZES[seed % 5]!, seed, (g, advice) => {
      if (g.ask!.kind !== 'turn') return;
      if (!g.turn!.signed && !g.turn!.specials.length) said = [];
      const about = `зерно ${seed}, квартал ${g.quarter}`;
      if (seed % 2 === 0) {                 // в нечётных ход бывает и не по совету
        for (const one of said) {
          assert.ok(one.kind !== kindOf(advice.move) || /сначала/.test(one.words), `${about}: «${one.words}» — а теперь ${advice.move.kind}`);
          if (one.pennant) assert.ok(advice.move.kind === 'sign' || advice.move.kind === 'end' && g.turn!.clean && district(g, ME).open.length <= g.rules.numbers.openCasesForPennant, `${about}: «${one.words}» — а вымпела не будет`);
          checked++;
        }
      }
      const { instead } = adviceText(g, advice);
      if (instead && advice.move.kind === 'sign') {
        const pennant = /вымпел/.test(instead);
        pennants += pennant ? 1 : 0;
        said.push({ words: instead, kind: kindOf(advice.instead!.move), quarter: g.quarter, pennant });
      }
    });
    assert.ok(end.result);
  }
  assert.ok(checked > 150 && pennants > 20, `${checked}, ${pennants}`);
});

both('вымпел обещан — до конца хода советчик не зовёт ни к броску, ни к бумаге', () => {
  let promised = 0;
  for (let seed = 0; seed < 700; seed += 2) {   // чётные зёрна: ходят только по советам
    let words: string | null = null;
    eachAsk(TABLE_SIZES[(seed / 2) % 5]!, seed, (g, advice) => {
      if (g.ask!.kind !== 'turn') return;
      const { kind } = advice.move;
      if (!g.turn!.signed && !g.turn!.specials.length) words = null;
      if (words) assert.ok(kind === 'sign' || kind === 'end', `зерно ${seed}, квартал ${g.quarter}: «${words}» — а теперь ${kind}`);
      const { why } = adviceText(g, advice);
      if (kind === 'sign' && /За ход из одних подписей|за ход из одних подписей/.test(why)) { words = why; promised++; }
    });
  }
  assert.ok(promised > 10, String(promised));
});

both('слова совета не зависят от того, что ещё не вытянуто: ни жребий, ни новый личный план', () => {
  let asked = 0;
  // Партии, где новый план менял слова, пока советчик заглядывал за него.
  for (const seed of [160, 209, 257, 282, 509, 595, 702, 753, 819, 1048, 1082, 1287]) {
    eachAsk(TABLE_SIZES[seed % 5]!, seed, (g, advice, tried) => {
      const said = JSON.stringify(adviceText(g, advice));
      for (const state of [1, 77_777, 123_456_789]) {
        const other = { ...g, random: { ...g.random, state } } as Game;
        assert.equal(JSON.stringify(adviceText(other, advise(other, tried)!)), said, `зерно ${seed}, квартал ${g.quarter}`);
      }
      asked++;
    });
  }
  assert.ok(asked > 300, String(asked));
});

test('личный план: где он назван — там и сказано, что это', () => {
  let named = 0;
  for (let seed = 0; seed < 200; seed++) {
    eachAsk(TABLE_SIZES[seed % 5]!, seed, (g, advice) => {
      const { why } = adviceText(g, advice);
      if (!/личн/.test(why)) return;
      named++;
      assert.match(why, /с привычкой «/, why);
      assert.ok(why.length <= LINE_LIMIT, `${why.length}: ${why}`);
    });
  }
  assert.ok(named > 20, String(named));
});

both('«Подробнее» ведёт в раздел, который в «Правилах» есть; о расписке — в её раздел', (notes) => {
  const g = eachAsk(4, 3, () => {}), ids = new Set(rulesText(g.rules.numbers, g.rules.ladders, {}, g.rules.options).map(({ id }) => id)), led = new Set<string>();
  for (let seed = 0; seed < 20; seed++) {
    eachAsk(4, seed, (now, advice) => {
      const { rules } = adviceText(now, advice), { move } = advice;
      assert.ok(ids.has(rules), rules);
      assert.equal(rules === 'notes', move.kind === 'repay' || nameOf(move) === 'note' || nameOf(move) === 'play trip'
        || now.ask!.kind === 'consent' && (now.ask!.note === true || now.ask!.order === 'trip'));
      led.add(rules);
    });
  }
  assert.equal(led.has('notes'), notes);
});

both('чужих тайн советчик не знает: подменили планы, сейфы, колоды и случай — совет тот же', () => {
  let checked = 0;
  for (let seed = 0; seed < 40; seed++) {
    eachAsk(TABLE_SIZES[seed % 5]!, seed, (g, advice, tried) => {
      const other: Game = {
        ...g, seed: g.seed + 1, random: { state: 987654321 - seed }, nextCase: g.nextCase + 500,
        // Карта этого квартала открыта всем, следующие — нет.
        deck: [...g.deck.slice(0, g.quarter), ...g.deck.slice(g.quarter).reverse()],
        districts: g.districts.map((d, seat) => (seat === ME || d.plan === null ? d
          : { ...d, plan: d.plan === 'tail' ? 'sleep' : 'tail', planDone: 1 - Math.min(1, d.planDone), safe: d.doors ? Math.max(0, d.doors - d.safe) : 0 })),
      };
      const blind = advise(other, tried)!;
      assert.deepEqual(blind, advice, `зерно ${seed}`);
      assert.deepEqual(adviceText(other, blind), adviceText(g, advice), `зерно ${seed}`);
      checked++;
    });
  }
  assert.ok(checked > 500, String(checked));
});

test('чужих закрытых приказов и порядка «Входящих» советчик не знает: 200 партий, подменили — совет тот же', () => withCards(() => {
  let checked = 0, held = 0;
  for (let seed = 0; seed < 200; seed++) {
    eachAsk(TABLE_SIZES[seed % 5]!, seed, (g, advice, tried) => {
      // Все карты, которых я не вижу, — в одну кучу, и раздать заново столько же.
      const rivals = g.districts.map((d, seat) => (seat === ME ? 0 : d.hand.filter(({ open }) => !open).length));
      const heap = [...g.districts.flatMap((d, seat) => (seat === ME ? [] : d.hand.filter(({ open }) => !open).map(({ order }) => order))), ...g.inbox].reverse();
      const districts = g.districts.map((d, seat) => (seat === ME ? d : { ...d, hand: d.hand.map((one) => (one.open ? one : { order: heap.shift()!, open: false })) }));
      const mine = (e: Game['log'][number]) => !('seat' in e) || e.seat === ME || e.kind !== 'inbox' && (e.kind !== 'seized' || e.from === ME);
      const other: Game = { ...g, districts, inbox: heap, log: g.log.map((e) => (mine(e) ? e : { ...e, order: 'void' } as typeof e)), random: { state: 77 + seed } };
      const blind = advise(other, tried)!;
      assert.deepEqual(blind, advice, `зерно ${seed}`);
      assert.deepEqual(adviceText(other, blind), adviceText(g, advice), `зерно ${seed}`);
      checked++;
      held += rivals.some(Boolean) ? 1 : 0;
    });
  }
  assert.ok(checked > 3000 && held > 1000, `${checked}, ${held}`);
}));

for (const cards of [false, true]) test(`кто слушает советчика, выигрывает не реже смешанного бота на том же месте${cards ? ' — и с приказами' : ''}`, () => (cards ? withCards : (run: () => void) => run())(() => {
  const share = (players: Players, seed: number, hero: (g: Game) => Move): number => {
    let g = newGame({ players, seed });
    while (g.ask) g = act(g, g.ask.seat === ME ? hero(g) : botMove(g, 'mixed'));
    return g.result!.winner === ME ? 1 : 0;
  };
  let advised = 0, bot = 0;
  for (const players of TABLE_SIZES) {
    for (let seed = 1000; seed < 1200; seed++) {
      advised += share(players, seed, (g) => advise(g, NOTHING)!.move);
      bot += share(players, seed, (g) => botMove(g, 'mixed'));
    }
  }
  assert.ok(advised >= bot, `из 1000 партий: по совету — ${advised}, бот — ${bot}`);
}));

both('кто пробует «ещё не пробовали», за три партии обычно встречает все действия', (notes, cards) => {
  const every = [...DEEDS, ...(notes ? NOTE_DEEDS : []), ...(cards ? ORDER_DEEDS : [])];
  let whole = 0, all = 0;
  const met = new Map<string, number>();
  for (const players of TABLE_SIZES) {
    if (notes && players === 2) continue;   // вдвоём расписок советчик не предлагает
    for (let series = 0; series < 40; series++) {
      const tried = new Set<string>();
      for (let party = 0; party < 3; party++) {
        const { styles, game } = createParty(players, 5000 + series * 3 + party);
        let g = game;
        while (g.ask) {
          if (!waitsForMe(g)) {
            g = playToMe(g, styles);
            continue;
          }
          const advice = advise(g, tried)!;
          g = act(g, advice.untried?.move ?? advice.move);
          for (const deed of deedsIn(g.log, ME)) tried.add(deed);
        }
      }
      all++;
      if (tried.size === every.length) whole++;
      for (const deed of tried) met.set(deed, (met.get(deed) ?? 0) + 1);
    }
  }
  // С расписками проб одиннадцать, а не девять: собрать все за те же три партии труднее.
  assert.ok(whole / all >= (notes ? 0.7 : 0.75), `все действия — в ${whole} сериях из ${all}`);
  // Реже всех — кляуза: она просит папок или дверей у соперников, а их не заставишь.
  for (const deed of every) assert.ok(met.get(deed)! / all >= (deed === 'complaint' ? 0.75 : 0.9), `${deed}: ${met.get(deed)} из ${all}`);
});

test('после броска советчик объясняет, из чего он сложился', () => {
  const g = lay(4, (now) => { now.districts[ME]!.open = [paper(1, 3, 1)]; });
  const move: Move = { kind: 'force', case: 1 };
  const why = (die: number): string => {
    const { what, why: words } = rollReason(play(withDie(g, move, die, (after) => after.ask?.kind !== 'rollSeal')), ME)!;
    return `${what}. ${words}`;
  };
  assert.match(why(5), /^Почему вышло\. Нужно было 5, вышло 6: кубик 5, подписи \+1\.$/);
  assert.match(why(2), /^Почему сорвалось\. Нужно было 5, вышло 3: кубик 2, подписи \+1\. Удача была в 3 случаях из 6/);
  assert.match(why(1), /Чистая 1 — провал всегда/);
  assert.equal(rollReason(g, ME), null);
});

// ── Память ──

function memoryStorage(start: Record<string, string> = {}) {
  const data = new Map(Object.entries(start));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true,
    get: () => ({ getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } }) });
  return data;
}

test('память советчика: выбор и пробы живут дольше партии, битая запись — всё равно что нет', () => {
  const data = memoryStorage(), memory = adviceMemory();
  assert.deepEqual([memory.on(), memory.chosen()], [false, false]);
  memory.note(['sign']);
  assert.equal(adviceMemory().chosen(), false, 'сделал ход — ещё не значит решил о советчике');
  memory.choose(true);
  memory.note(['sign', 'move']);
  const again = adviceMemory();
  assert.deepEqual([again.on(), again.chosen(), [...again.tried()]], [true, true, ['sign', 'move']]);
  for (const broken of ['{', 'null', '{"on":1,"tried":[]}', '{"on":true}', '[]']) {
    data.set('ou_advice', broken);
    assert.deepEqual([adviceMemory().chosen(), adviceMemory().tried().size], [false, 0], broken);
  }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new Error('закрыто'); } });
  const closed = adviceMemory();
  closed.choose(true);
  closed.note(['raid']);
  assert.deepEqual([closed.on(), closed.tried().has('raid')], [true, true]);
});

// ── Экран ──

const does: FieldDoes = { moved() {}, title() {}, protocol() {}, rules() {}, report() {}, ask() {}, answered() {} };
const quietParty = (game: Game) => ({ game, styles: Array<BotStyle>(game.players - 1).fill('mixed'), read: game.quarter });
function field(game: Game, on = true, rules: (section?: string) => void = () => {}) {
  memoryStorage();
  const memory = adviceMemory(), party = quietParty(game);
  if (on) memory.choose(true);
  const hints = hintMemory();
  return { memory, party, page: show(gameScreen(party, { ...does, rules }, { ...hints, wants: (id) => !memory.on() && hints.wants(id) }, undefined, memory)) };
}
// На чём сейчас знак советчика.
const marked = (page: ReturnType<typeof show>): string | null =>
  /<(?:\w+) [^>]*?\badvised\b(?!-)[^>]*>/.exec(page.html())?.[0].match(/(?:place|piece|go|tab|sign|force|move|send|meeting|raid|order|playOrder|trip-to|void|seizeAt|take|takeIt|candy)-[\w-]+|note-\d|takeBlind|certifyGo|voidGo|seizeGo|candyGo|noteGo|dealGo|gatherGo|mapNo|takeRisk|refuseRisk|paySeal|skipSeal|payAudit|takeAudit|acceptIt|feeIt|refuseIt|endTurn|endAnyway|keepWorking|tabPlace|adviceLine|folder|complaint|throw|toReport|toSafe|onReport-\d|onSafe-\d/)?.[0] ?? null;

both('знак ведёт к ходу: касаясь только его, доходишь до окна или до самого хода', (notes, cards) => {
  const reached = new Set<string>();
  for (let seed = 0; seed < (cards ? 25 : 60); seed++) {
    const players = TABLE_SIZES[seed % 5]!, party = createParty(players, seed);
    let g = party.game;
    for (let left = cards ? 60 : 12; g.ask && left; left--) { // приказы — со второго квартала
      if (!isMyTurn(g)) {
        g = waitsForMe(g) ? openQuarter(act(g, advise(g, NOTHING)!.move), party.styles) : playToMe(g, party.styles);
        continue;
      }
      const advice = advise(g, NOTHING)!, { page, party: mine } = field(g);
      assert.match(page.text('advice'), /Советчик/);
      for (let taps = 0; mine.game === g && !page.has('window'); taps++) {
        const at = marked(page);
        assert.ok(at && taps < 7, `тупик: ${JSON.stringify(advice.move)}, знак ${at}, зерно ${seed}`);
        if (at === 'endTurn') break;        // первые полсекунды хода кнопка не слушает
        page.press(at);
      }
      if (page.has('window')) assert.ok(marked(page) && page.has('windowAdvice'), `окно без совета: ${JSON.stringify(advice.move)}`);
      else if (mine.game !== g) assert.deepEqual(mine.game, playOn(act(g, advice.move), mine.styles), `сделан не тот ход: ${JSON.stringify(advice.move)}`);
      reached.add(nameOf(advice.move));
      g = playOn(act(g, advice.move), party.styles);
    }
  }
  for (const kind of ['sign', 'force', 'meeting', 'raid', 'move', 'folder', 'end', ...(notes ? ['note', 'repay'] : []), ...(cards ? PLAYS : [])]) assert.ok(reached.has(kind), kind);
});

const table = (): Game => lay(4, (g) => {
  g.districts[ME]!.open = [paper(1, 1), paper(2, 3)];
  g.districts[1]!.bans = [...LOOSE];
});

// Перезагрузка, «Продолжить», новая партия с рисковой картой: окно встаёт раньше поля.
test('окно открылось вместе с полем — знак на кнопке уже стоит', () => {
  const met = new Map<string, string>(), all = ['risk', 'consent', 'auditSeal', 'печать: safe', 'печать: risk', 'печать: force'];
  for (let seed = 0; seed < 300 && !all.every((name) => met.has(name)); seed++) {
    eachAsk(TABLE_SIZES[seed % 5]!, seed, (g, advice) => {
      const { kind } = g.ask!, name = g.ask!.kind === 'rollSeal' ? `печать: ${g.ask!.roll.for}` : kind;
      if (kind === 'turn' || met.has(name)) return;
      show(el('div'));                      // на странице ещё ничего нет
      const { page } = field(g), at = page.has('window') ? marked(page) : null;
      met.set(name, at ?? 'нет');
      assert.ok(at, `${name}: кнопка без знака, ${JSON.stringify(advice.move)}`);
    });
  }
  for (const name of all) assert.ok(met.has(name), `${name}: ни разу`);
});

test('слово и знак — об одном: рамка на надписи — «коснитесь надписи»', () => {
  let met = 0;
  for (let seed = 0; seed < 10; seed++) eachAsk(4, seed, (g, { move }) => {
    if (move.kind !== 'sign' || met > 20) return;
    const { page, party } = field(g);
    // Надписи негде встать — подпись вторым касанием зверя: это другой случай.
    while (party.game === g && marked(page) !== `go-sign-${move.case}`) page.press(marked(page)!);
    if (party.game !== g) return;
    assert.match(page.text('adviceLine'), /надписи «подпись» в синей рамке/);
    met++;
  });
  assert.ok(met > 10, String(met));
});

test('советчик говорит — подсказки первой партии молчат; отпустили — возвращаются они', () => {
  const { page, memory } = field(table());
  assert.ok(page.has('advice') && !page.has('hint'));
  page.press('adviserOff');
  assert.equal(memory.on(), false);
  assert.ok(!page.has('advice') && page.has('hint') && page.has('adviserOn'));
  page.press('adviserOn');
  assert.ok(memory.on() && page.has('advice') && !page.has('hint'));
});

test('без памяти о советчике поле прежнее', () => {
  memoryStorage();
  const page = show(gameScreen(quietParty(table()), does));
  assert.ok(!page.has('advice') && !page.has('adviserOn'));
  assert.equal(marked(page), null);
});

test('выбрали другое — совет одной строкой, касание возвращает его целиком', () => {
  const { page } = field(table());
  page.press('place-d2');
  assert.ok(!page.has('advice') && page.has('adviceLine'));
  page.press('adviceLine');
  assert.ok(page.has('advice'));
});

test('«Ещё не пробовали» переставляет знак на пробу, а «вернуться» — обратно', () => {
  const { page } = field(table()), was = page.text('advice');
  assert.ok(page.has('untried'));
  page.press('untried');
  assert.match(page.text('advice'), /Проба: /);
  page.press('adviceBack');
  assert.equal(page.text('advice'), was);
});

test('«Подробнее» просит открыть раздел «Правил», и он раскрыт', () => {
  let asked: string | undefined;
  field(table(), true, (section) => { asked = section; }).page.press('adviceMore');
  assert.ok(asked);
  memoryStorage();
  const html = show(rulesScreen(hintMemory(), () => {}, adviceMemory(), 'die')).html();
  assert.match(html, /rules-die [^>]*"open"/);
  assert.doesNotMatch(html, /rules-paths [^>]*"open"/);
});

test('в «Правилах» советчика зовут и отпускают', () => {
  memoryStorage();
  const memory = adviceMemory(), page = show(rulesScreen(hintMemory(), () => {}, memory));
  page.press('adviserSwitch');
  assert.ok(memory.on());
  page.press('adviserSwitch');
  assert.ok(!memory.on());
});

test('«Новая партия» отдаёт выбор вместе со столом', () => {
  for (const wanted of [true, false]) {
    let given: Start | null = null;
    show(newGameScreen((start) => { given = start; }, () => {}, wanted)).press('start');
    assert.deepEqual(given, { players: 4, own: null, adviser: wanted, watch: false });
  }
});

test('партия прошлой сборки открывается, и советчик в ней включается', () => {
  const old = JSON.parse(JSON.stringify(createParty(4, 7)));
  assert.ok(!('adviser' in old), 'о советчике в записи партии — ни слова');
  const party = restoreParty(old)!;
  memoryStorage();
  const memory = adviceMemory();
  const game = playToMe(play(party.game.ask!.kind === 'risk' ? act(party.game, { kind: 'risk', take: false }) : party.game), party.styles);
  assert.ok(isMyTurn(game));
  const page = show(gameScreen({ ...party, game, read: game.quarter }, does, null, undefined, memory));
  assert.ok(!page.has('advice'), 'сам он в чужую партию не лезет');
  page.press('adviserOn');
  assert.ok(page.has('advice'));
});
