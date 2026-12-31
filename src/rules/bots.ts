// Бот выбирает из legalMoves ход с лучшей оценкой, считая на один ход вперёд.
// Оценки — из tools/sim.py: поменял здесь — доли побед разойдутся с эталоном
// (npm run bots). Чужой план, колоду событий и число папок в чужом сейфе не смотрит.

import {
  BLUFF, BOTS, BRAND_PRICE, DOUBT, FEAR, FEE_FROM_CONTRACTS, HONOR, NOTE_GIFT, NOTE_PRICE, SUIT_FEAR,
  type Bot, type BotStyle, type Word,
} from '../data/bots.ts';
import { ladderTotal, stepGain } from './ladder.ts';
import { legalMoves, raidCases, specialCost } from './moves.ts';
import { below, next, type Random } from './random.ts';
import {
  caseValue, district, findCase, isEvent, isLast, isSmezhnik, isThick, isVetoed, moveValue, raidValue, signsToGo,
  workplaces,
} from './state.ts';
import type { Case, Game, Move } from './types.ts';
import { safeView } from './view.ts';

const SEAL_COST = 0.9;                      // во что бот ценит печать
const ACTION_COST = 1.3;                    // …и действие, отданное двери или стулу
const PENALTY_COST = 1.2;                   // …и карту «Взыскание»
const PROMISE = 99;                         // …и слово, если держит его всегда: дороже любого хода

// Из чего сложилась оценка хода: бот складывает слагаемые по порядку, советчик (advice.ts)
// по самому большому из них объясняет, почему этот ход.
export type Reason =
  | 'case'       // цена дела, уже поделённая на недостающие подписи
  | 'roll'       // сколько в среднем даст бросок
  | 'pennant'    // вымпел: приближает (+) или рвёт (−)
  | 'contract'   // ступень договоров
  | 'folder'     // ступень приписок
  | 'check'      // чем пугают проверки (−) или что даст кляуза
  | 'harm'       // насколько хуже станет сопернику
  | 'cost'       // печать, действие или расписка, отданные за ход
  | 'word'       // обещанная подпись: во что обойдётся её не поставить
  | 'taste';     // нрав бота: запас на риск, верность своему пути
export interface Part { why: Reason; amount: number }

export const worthOf = (parts: readonly Part[]): number => parts.reduce((sum, { amount }) => sum + amount, 0);

// Держит ли место слово: жребий партии, а без него — нрав стиля. Спрашивает только сам бот о себе.
const wordOf = (g: Game, seat: number, style: BotStyle): Word => g.words?.[seat] ?? HONOR[style];

export function botMove(game: Game, style: BotStyle, word: Word = wordOf(game, game.ask?.seat ?? 0, style)): Move {
  const { ask } = game;
  if (!ask) throw new Error('Партия кончена: ходить некому');
  const bot = BOTS[style];
  const random = ownRandom(game);
  switch (ask.kind) {
    // Выбирать и играть приказы боты пока не умеют: берут первый с Доски, пуста — вслепую.
    case 'take':
      return { kind: 'take', place: game.board.length ? 0 : null };
    case 'rollSeal':
    case 'auditSeal':
      return { kind: 'seal', use: true };
    case 'risk': {
      const worth = bot.does.includes('risk') && rollWorth(game, ask.seat, game.rules.numbers.successFrom, 0, ask.gain, ask.loss) >= bot.margin * 0.7;
      return { kind: 'risk', take: next(random) < bot.slip ? next(random) < 0.5 : worth };
    }
    case 'consent': {
      if (ask.order) return { kind: 'consent', answer: 'accept' }; // печать за приказ не просят
      const c = findCase(game, ask.from, ask.case)!.case;
      // Обещанная подпись дороже печати: под расписку принимают и толстое дело.
      if (ask.note || !asksFee(game, ask.from, ask.seat, c)) return { kind: 'consent', answer: 'accept' };
      return { kind: 'consent', answer: district(game, ask.from).seals > 0 ? 'fee' : 'refuse' };
    }
    case 'turn':
      return turnMove(game, ask.seat, bot, word, random);
  }
}

// Свой случай бота — от состояния партии и номера ответа: партийный кубик он не
// трогает, а та же партия даёт тот же ход.
function ownRandom(g: Game): Random {
  const random = { state: (g.random.state ^ Math.imul(g.answers + 1, 0x9e3779b1)) >>> 0 };
  next(random);
  return random;
}

// Попросит ли хозяин печать за обычное переселение — бот или «Смежник». Экран показывает это до
// просьбы. С клеймом — всегда: слову просящего больше не верят.
export function asksFee(g: Game, from: number, host: number, c: Case): boolean {
  const { contracts, branded } = district(g, from);
  return isSmezhnik(g, host) || isThick(g, c) || contracts >= FEE_FROM_CONTRACTS || branded;
}

// Хозяин-человек просит печать. Бот платит, если она есть и переселение с ней всё ещё
// не хуже любого другого хода. Печать вместо расписки — то же обычное переселение.
export function paysFee(game: Game, style: BotStyle): boolean {
  const { ask } = game;
  if (ask?.kind !== 'consent' || district(game, ask.from).seals < 1) return false;
  const { from, seat: to, case: id } = ask;
  const g: Game = { ...game, ask: { kind: 'turn', seat: from } };
  const score = scoreOf(scorer(g, from, BOTS[style], wordOf(g, from, style)));
  const counted = asksFee(g, from, to, findCase(g, from, id)!.case); // печать уже в оценке
  const worth = score({ kind: 'move', case: id, to }) - (counted ? 0 : SEAL_COST);
  return worth > 0 && legalMoves(g).every((move) => move.kind === 'move' || score(move) <= worth);
}

// Сколько в среднем принесёт бросок: чистая 1 — провал, одну недостающую купит печать.
function rollWorth(g: Game, seat: number, from: number, bonus: number, win: number, lose: number): number {
  const { sealsPerRoll } = g.rules.numbers;
  const seals = Math.min(district(g, seat).seals, sealsPerRoll);
  let sum = 0;
  for (let die = 1; die <= 6; die++) {
    const lack = Math.max(0, from - bonus - die);
    sum += die === 1 || lack > seals ? -lose : win - lack * SEAL_COST;
  }
  return sum / 6;
}

// Папки в сейфе: свои — точно, чужие — догадка по числу закрытых дверей.
function safeGuess(g: Game, me: number, seat: number): number {
  const { doors, folders } = safeView(g, me, seat);
  return folders ?? Math.min(g.rules.numbers.safeCapacity, Math.floor(doors * (1 - DOUBT) + 0.5));
}

// Сколько хозяин папок ждёт потерять на проверках до конца партии.
function foldersAtRisk(g: Game, report: number, safe: number): number {
  const { ladders, numbers, quarters } = g.rules;
  const total = (k: number) => ladderTotal(ladders.folders, k);
  const all = total(report + safe), ahead = Math.max(0, quarters - g.quarter);
  const open = report ? all - total(report + safe - Math.max(1, Math.floor(report / 2))) + numbers.auditFee : 0;
  const hidden = safe ? (1 / 6 + 0.15 * ahead) * (all - total(report) + numbers.safeFee * safe) : 0;
  return FEAR * (Math.min(5, report) / 6 * (1 + 0.35 * ahead) * open + hidden);
}

function turnMove(g: Game, seat: number, bot: Bot, word: Word, random: Random): Move {
  const score = scoreOf(scorer(g, seat, bot, word));
  const good: Move[] = [];
  let best: Move[] = [], top = 0;
  for (const move of legalMoves(g)) {
    const value = score(move);
    if (value <= 0) continue;               // ход себе в убыток не делает и новичок
    good.push(move);
    if (value > top) [best, top] = [[move], value];
    else if (value === top) best.push(move);
  }
  if (!good.length) return { kind: 'end' };
  const from = next(random) < bot.slip ? good : best;
  const move = from[below(random, from.length)]!;
  // Дверь закрыл — а папку кладёт не всегда: соперник пусть гадает.
  return move.kind === 'door' ? { kind: 'door', folder: next(random) >= BLUFF } : move;
}

// null — такого хода бот не делает.
type Scorer = (move: Move) => Part[] | null;
const scoreOf = (parts: Scorer) => (move: Move): number => {
  const list = parts(move);
  return list ? worthOf(list) : -Infinity;
};

// Срок расписки — этот ход. В тот же ход, что взяли, не платят: так и в расчёте.
const isDue = (g: Game, seat: number): boolean => {
  const { owes } = district(g, seat);
  return owes !== null && owes.quarter <= g.quarter;
};

// Переслать дело тому, кому должен, последним действием: подписывать у него станет что, а нечем.
export function breaksWord(g: Game, seat: number, move: Extract<Move, { kind: 'send' }>): boolean {
  return isDue(g, seat) && move.to === district(g, seat).owes!.to && g.turn!.actions <= specialCost(g, 'send');
}

export function scorer(g: Game, seat: number, bot: Bot, word: Word = 'honest'): Scorer {
  const me = district(g, seat), turn = g.turn!, last = isLast(g);
  const { numbers, ladders } = g.rules;
  const { actions } = turn;
  const duel = g.players === 2;

  const planWorth = (c: Case) => (me.plan && c.habits.includes(me.plan) ? numbers.planGain / numbers.planCases : 0);
  const jubilee = isEvent(g, 'jubilee');
  const worth = (c: Case, own: boolean) =>
    caseValue(g, c) + planWorth(c) + (jubilee && isThick(g, c) ? numbers.jubileeGain : 0) + (own ? 0.5 : 0);
  // Следующая ступень лестницы; пока партия не кончается — вместе с видом на ещё одну.
  const climb = (ladder: readonly number[], step: number) =>
    last ? stepGain(ladder, step) : (stepGain(ladder, step) + stepGain(ladder, step + 1)) / 2;

  // Лидер по тому, что видно на столе.
  let leader = 0, most = -Infinity;
  for (let i = 0; i < g.players; i++) {
    const d = district(g, i);
    const shown = d.points + ladderTotal(ladders.folders, d.folders + safeGuess(g, seat, i)) + ladderTotal(ladders.contracts, d.contracts);
    if (shown > most) [leader, most] = [i, shown];
  }

  // Сколько подписей до вымпела и во что обойдётся его потерять.
  const left = me.open.map(signsToGo).sort((a, b) => a - b);
  const need = left.slice(0, Math.max(0, left.length - numbers.openCasesForPennant)).reduce((a, b) => a + b, 0);
  let pennant = 0;
  if (turn.clean && need <= actions && !isVetoed(g, seat, 'sign')) {
    pennant = stepGain(ladders.pennants, me.streak);
    if (pennant && !last) pennant += 0.7 * (stepGain(ladders.pennants, me.streak + 1) - stepGain(ladders.pennants, 0));
  }

  // Собрание бот проводит только по самым ценным делам места.
  const agendas = new Set(bot.does.includes('meeting') ? workplaces(g, seat).map((list) => agenda(list
    .filter((c) => c.thickness <= numbers.meetingMaxThickness)
    .sort((a, b) => caseValue(g, b) + planWorth(b) - caseValue(g, a) - planWorth(a))
    .slice(0, numbers.meetingCases).map((c) => c.id))) : []);

  const harmTo = (target: number, harm: number) => harm / (duel ? 1 : target === leader ? 2 : g.players);

  const part = (why: Reason, amount: number): Part => ({ why, amount });

  // Расписка: обещанное действие — и чужая подпись, которую оно подарит сопернику.
  const rivals = g.players - 1, notePrice = word === 'never' ? 0 : NOTE_PRICE + NOTE_GIFT / rivals;
  // Во что обойдётся нарушить слово: иск, «Взыскание» (в последнем квартале — ещё штраф) и клеймо.
  function breach(): number {
    if (word === 'honest') return PROMISE;
    const brand = BRAND_PRICE * (g.rules.quarters - g.quarter) * (bot.love.move ? 2 : 1); // торговцу — вдвое
    return SUIT_FEAR * (numbers.suitFee + numbers.suitGain / rivals + (last ? numbers.suitLastFee : PENALTY_COST + brand));
  }
  function repay(id: number): Part[] | null {
    if (word === 'never' || !isDue(g, seat)) return null;
    const { case: c } = findCase(g, me.owes!.to, id)!, closes = signsToGo(c) === 1;
    return [part('word', breach()), part('harm', -(0.5 + (closes ? 0.5 * caseValue(g, c) : 0)) / rivals)];
  }

  // Бросок — особое действие: вымпела в этом ходу уже не будет.
  const bold = (roll: number): Part[] => [part('roll', roll), part('taste', -bot.margin), part('pennant', -pennant)];
  const score = (move: Move): Part[] | null => {
    switch (move.kind) {
      case 'sign': {
        const { case: c, zone } = findCase(g, seat, move.case)!;
        const own = zone === null, rest = signsToGo(c);
        const chance = rest <= actions ? 1 : last ? 0 : own ? 0.8 : 0.3;
        const step = own ? (need ? pennant / need : 0) : need + 1 > actions ? -pennant : 0;
        return [part('case', worth(c, own) / rest * chance), part('pennant', step)];
      }
      case 'force': {
        const { case: c, zone } = findCase(g, seat, move.case)!;
        if (signsToGo(c) < 2) return null; // последнюю подпись проще поставить
        return bold(rollWorth(g, seat, numbers.successFrom, c.signs, worth(c, zone === null) + numbers.forceBonus, 1.2 + c.signs * 1.5 + numbers.courtFee));
      }
      case 'meeting': {
        if (!agendas.has(agenda(move.cases))) return null;
        let win = 0, signs = 0;
        for (const id of move.cases) {
          const { case: c } = findCase(g, seat, id)!;
          win += caseValue(g, c) + planWorth(c);
          signs += c.signs;
        }
        return bold(rollWorth(g, seat, numbers.meetingFrom, signs, win, 1.2));
      }
      case 'raid': {
        // Свои дела впереди: за каждое в конце ещё и штраф.
        let win = 0.5 * me.open.length, signs = 0;
        for (const c of raidCases(g, seat, move.zone)) {
          win += raidValue(g, c) + planWorth(c) + (jubilee && isThick(g, c) ? numbers.jubileeGain : 0);
          signs += c.signs;
        }
        const safe = ladderTotal(ladders.folders, me.folders + me.safe) - ladderTotal(ladders.folders, me.folders) + numbers.safeFee * me.safe;
        const lose = numbers.raidFee + ACTION_COST + SEAL_COST * me.seals + 1.5 * signs + safe;
        return bold(rollWorth(g, seat, numbers.raidFrom, Math.min(numbers.raidSigns, signs), win, lose));
      }
      case 'move': {
        const { case: c, zone } = findCase(g, seat, move.case)!;
        const noted = move.note === true, fee = !noted && asksFee(g, seat, move.to, c);
        if (fee && !me.seals) return null; // нет печати — нет сделки
        return [part('case', moveValue(g, c, noted) + planWorth(c) + (zone === null ? 0.5 : 0)), part('cost', noted ? -notePrice : fee ? -SEAL_COST : 0),
          part('contract', climb(ladders.contracts, me.contracts)), part('pennant', -pennant)];
      }
      case 'folder':
      case 'door': {
        const door = move.kind === 'door';
        if (door && !move.folder) return null; // пустую дверь решает жребий в turnMove
        const risk = foldersAtRisk(g, me.folders + (door ? 0 : 1), me.safe + (door ? 1 : 0)) - foldersAtRisk(g, me.folders, me.safe);
        return [part('folder', climb(ladders.folders, me.folders + me.safe)), part('pennant', -pennant), part('check', -risk),
          part('cost', door ? -ACTION_COST * numbers.safeActions : 0)];
      }
      case 'complaint': {
        const rival = district(g, move.target);
        const report = rival.folders, safe = safeGuess(g, seat, move.target);
        const all = ladderTotal(ladders.folders, report + safe);
        if (move.safe) {
          const harm = harmTo(move.target, all - ladderTotal(ladders.folders, report) + numbers.safeFee * safe);
          const empty = DOUBT ** safeView(g, seat, move.target).doors;
          const win = (1 - empty) * (numbers.safeGain * Math.max(1, safe) + harm) - empty * (numbers.complaintFee + numbers.safeSorry);
          return [part('check', rollWorth(g, seat, numbers.safeFrom, 0, win, numbers.complaintFee))];
        }
        if (report < 2) return null;
        const chance = Math.min(5, Math.max(1, 6 + report - numbers.auditFrom)) / 6 - (rival.seals ? 1 / 6 : 0);
        const harm = harmTo(move.target, all - ladderTotal(ladders.folders, report + safe - Math.floor(report / 2)) + numbers.auditFee);
        return [part('check', chance * (numbers.complaintGain + harm) - (1 - chance) * numbers.complaintFee)];
      }
      case 'send': {
        const rival = district(g, move.to);
        if (word === 'honest' && breaksWord(g, seat, move)) return null;
        if (rival.streak < 2 || !(duel || move.to === leader) || rival.open.length > numbers.openCasesForPennant) return null;
        return [part('harm', findCase(g, seat, move.case)!.case.thickness * 0.6 / (duel ? 1 : 1.5)), part('pennant', -pennant)];
      }
      default:
        return null;
    }
  };
  return (move) => {
    if (move.kind === 'end' || move.kind === 'seal' || move.kind === 'consent' || move.kind === 'risk' || move.kind === 'take' || move.kind === 'play') return null;
    // Долг — не путь и не вкус: платит любой стиль, а платить ли — решает нрав.
    if (move.kind === 'repay') return repay(move.case);
    const kind = move.kind === 'door' ? 'folder' : move.kind; // приписчику всё равно, в отчёт или в сейф
    const parts = bot.does.includes(kind) ? score(move) : null;
    if (parts && bot.love[kind]) parts.push(part('taste', bot.love[kind]));
    return parts;
  };
}

const agenda = (ids: readonly number[]): string => ids.slice().sort((a, b) => a - b).join(' ');
