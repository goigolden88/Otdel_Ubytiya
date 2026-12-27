// Советчик: бот от слагаемых не изменился; совет есть на каждом вопросе, его числа — числа
// правил, чужих тайн он не знает и играет не хуже бота. Экран: знак ведёт к ходу.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { adviceMemory } from '../src/advice.ts';
import { BOTS, type BotStyle } from '../src/data/bots.ts';
import type { Players } from '../src/data/tables.ts';
import { hintMemory } from '../src/hints.ts';
import { createParty, isMyTurn, ME, openQuarter, playOn, playToMe, restoreParty, waitsForMe } from '../src/party.ts';
import { advise, DEEDS, deedsIn, type Advice } from '../src/rules/advice.ts';
import { botMove } from '../src/rules/bots.ts';
import { act, auditLoss, auditOdds, newGame } from '../src/rules/game.ts';
import { ladderTotal, stepGain } from '../src/rules/ladder.ts';
import { legalMoves } from '../src/rules/moves.ts';
import { DIE_FACES } from '../src/rules/random.ts';
import { district } from '../src/rules/state.ts';
import type { Game, Move, Venture } from '../src/rules/types.ts';
import { adviceText, betOf, LINE_LIMIT, rollReason, TITLE_LIMIT } from '../src/ui/advice-words.ts';
import { gameScreen, type FieldDoes } from '../src/ui/game.ts';
import { newGameScreen } from '../src/ui/new-game.ts';
import { stakes } from '../src/ui/outcome.ts';
import { rulesScreen } from '../src/ui/rules.ts';
import { rulesText } from '../src/ui/rules-text.ts';
import { installDom, show } from './dom.ts';
import { added, lay, LOOSE, paper, play, withDie } from './table.ts';

installDom();
const TABLE_SIZES = [2, 3, 4, 5, 6] as const satisfies readonly Players[];
const NOTHING: ReadonlySet<string> = new Set();

// ── Бот остался прежним ──

// Каждый ход и итог 100 партий: снято до того, как оценка стала списком слагаемых.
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
      let g = newGame({ players, seed });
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
      return [...luck(bet), now.total + plan, -(move.kind === 'force' ? n.courtFee : move.kind === 'raid' ? n.raidFee : n.consequenceBigFee)];
    }
    case 'move': {
      const asked = act(g, move), after = asked.ask?.kind === 'consent' ? act(asked, { kind: 'consent', answer: 'accept' }) : asked;
      return [gained(after), stepGain(ladders.contracts, me.contracts)];
    }
    case 'folder':
      return [folder, Math.round(auditOdds(g, me.folders + 1).plain * DIE_FACES)];
    case 'door':
      return [folder, -n.safeFee];
    case 'complaint':
      return [move.safe ? n.safeGain : n.complaintGain, -n.complaintFee];
    default:
      return [];
  }
}

test('200 партий на столах 2–6: совет есть на каждом вопросе, ход допустим, слова в пределе, числа — из правил', () => {
  const asked = new Set<string>(), advised = new Set<string>();
  for (let seed = 0; seed < 200; seed++) {
    eachAsk(TABLE_SIZES[seed % 5]!, seed, (g, advice) => {
      asked.add(g.ask!.kind === 'rollSeal' ? `rollSeal ${g.ask!.roll.for === 'safe' ? 'safe' : 'roll'}` : g.ask!.kind);
      advised.add(advice.move.kind);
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
  }
  assert.deepEqual([...asked].sort(), ['auditSeal', 'consent', 'risk', 'rollSeal roll', 'rollSeal safe', 'turn']);
  for (const kind of ['sign', 'force', 'meeting', 'raid', 'move', 'folder', 'door', 'complaint', 'end']) assert.ok(advised.has(kind), `ни разу не посоветовал ${kind}`);
});

test('«Подробнее» ведёт в раздел, который в «Правилах» есть', () => {
  const g = eachAsk(4, 3, () => {}), ids = new Set(rulesText(g.rules.numbers, g.rules.ladders, {}, g.rules.options).map(({ id }) => id));
  for (let seed = 0; seed < 20; seed++) eachAsk(4, seed, (now, advice) => assert.ok(ids.has(adviceText(now, advice).rules)));
});

test('чужих тайн советчик не знает: подменили планы, сейфы, колоды и случай — совет тот же', () => {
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

test('кто слушает советчика, выигрывает не реже смешанного бота на том же месте', () => {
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
});

test('кто пробует «ещё не пробовали», за три партии обычно встречает все действия', () => {
  let whole = 0, all = 0;
  const met = new Map<string, number>();
  for (const players of TABLE_SIZES) {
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
      if (tried.size === DEEDS.length) whole++;
      for (const deed of tried) met.set(deed, (met.get(deed) ?? 0) + 1);
    }
  }
  assert.ok(whole / all >= 0.75, `все действия — в ${whole} сериях из ${all}`);
  // Реже всех — кляуза: она просит папок или дверей у соперников, а их не заставишь.
  for (const deed of DEEDS) assert.ok(met.get(deed)! / all >= (deed === 'complaint' ? 0.75 : 0.9), `${deed}: ${met.get(deed)} из ${all}`);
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
  /<(?:\w+) [^>]*?\badvised\b(?!-)[^>]*>/.exec(page.html())?.[0].match(/(?:place|piece|go|tab|sign|force|move|send|meeting|raid)-[\w-]+|dealGo|gatherGo|mapNo|endTurn|endAnyway|keepWorking|tabPlace|adviceLine|folder|complaint|throw|toReport|toSafe|onReport-\d|onSafe-\d/)?.[0] ?? null;

test('знак ведёт к ходу: касаясь только его, доходишь до окна или до самого хода', () => {
  const reached = new Set<string>();
  for (let seed = 0; seed < 60; seed++) {
    const players = TABLE_SIZES[seed % 5]!, party = createParty(players, seed);
    let g = party.game;
    for (let left = 12; g.ask && left; left--) {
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
      reached.add(advice.move.kind);
      g = playOn(act(g, advice.move), party.styles);
    }
  }
  for (const kind of ['sign', 'force', 'meeting', 'raid', 'move', 'folder', 'end']) assert.ok(reached.has(kind), kind);
});

const table = (): Game => lay(4, (g) => {
  g.districts[ME]!.open = [paper(1, 1), paper(2, 3)];
  g.districts[1]!.bans = [...LOOSE];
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
    let given: [number, boolean] | null = null;
    show(newGameScreen((players, adviser) => { given = [players, adviser]; }, () => {}, wanted)).press('start');
    assert.deepEqual(given, [4, wanted]);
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
