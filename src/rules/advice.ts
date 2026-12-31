// Советчик: что ответить на вопрос партии и из чего это следует. Ход — у бота «смешанный»
// (bots.ts), но без его случая: одна и та же видимая партия — один и тот же совет. Знает
// ровно то, что знает сам игрок: свой сейф и свой план, а чужие — нет; кто из соседей держит
// слово — тоже нет. Сам держит всегда (У-25). Слов здесь нет: их подставляет экран
// (src/ui/advice-words.ts).

import { BOTS, type BotStyle, type Word } from '../data/bots.ts';
import { vetoesOn } from './bot-orders.ts';
import { asksFee, botMove, breaksWord, certified, errandOf, scorer, seconds, turnChoice, worthOf, type Part } from './bots.ts';
import { act } from './game.ts';
import { legalMoves, specialsLeft } from './moves.ts';
import { district, findCase, isLast, isVetoed, signsToGo, withoutExtra } from './state.ts';
import type { Game, LogEntry, Move } from './types.ts';

// Восемь действий правил; приписка — двумя видами: в отчёт и за закрытую дверь. С расписками —
// ещё два: переселить под расписку и поставить обещанную подпись. С приказами — ещё одно:
// сыграть приказ, какой бы он ни был.
export type Deed = 'sign' | 'force' | 'meeting' | 'raid' | 'move' | 'folder' | 'door' | 'complaint' | 'send' | 'note' | 'repay' | 'play';
export const DEEDS: readonly Deed[] = ['sign', 'force', 'meeting', 'raid', 'move', 'folder', 'door', 'complaint', 'send'];
export const NOTE_DEEDS: readonly Deed[] = ['note', 'repay'];
export const ORDER_DEEDS: readonly Deed[] = ['play'];
const ALL_DEEDS: readonly Deed[] = [...DEEDS, ...NOTE_DEEDS, ...ORDER_DEEDS];

// Предлагать ли расписку самому: вдвоём подпись досталась бы единственному сопернику (У-25).
const offersNotes = (g: Game): boolean => g.rules.options.notes && g.players > 2;
// Что в этой партии есть попробовать.
export const deedsOf = (g: Game): readonly Deed[] =>
  [...DEEDS, ...(offersNotes(g) ? NOTE_DEEDS : []), ...(g.rules.options.cards ? ORDER_DEEDS : [])];

export interface Choice {
  move: Move;
  parts: readonly Part[];                   // слагаемые оценки: первым по величине объясняют
  worth: number;
  next?: Move;                              // ради чего играют приказ: этот ход — сразу за ним
}

export interface Advice extends Choice {
  instead: Choice | null;                   // лучший ход другого рода — почему не он
  untried: (Choice & { behind: number }) | null; // чего ещё не пробовали; behind — насколько совет выгоднее
}

const STYLE: BotStyle = 'mixed', WORD: Word = 'honest';
const END: Choice = { move: { kind: 'end' }, parts: [], worth: 0 };

// Насколько проба может уступать совету. Осталось мало неиспробованного — ищем настойчивее,
// иначе редкие действия (пересылка, самовывоз) не встретятся и за десять партий.
const slack = (left: number): number => (left > 5 ? 2 : left > 3 ? 3 : 4);

// Чужую пересылку бот почти не берёт: для пробы важно лишь, что соседу прибавится дело.
const SEND_WORTH = 0.4;

// Каких действий этот ход — проба: под расписку — и «переселить», и «под расписку», «Конфеты» —
// и «переселить», и приказ.
export const deedsBy = (move: Move): readonly Deed[] =>
  (move.kind === 'move' && move.note ? ['move', 'note'] : move.kind === 'play' && move.order === 'candy' ? ['move', 'play']
    : ALL_DEEDS.filter((deed) => deed === move.kind));

// Что игрок уже делал — по журналу партии.
export function deedsIn(log: readonly LogEntry[], seat: number): Deed[] {
  const done = new Set<Deed>();
  for (const [i, e] of log.entries()) {
    if (!('seat' in e) || e.seat !== seat) continue;
    const before = log[i - 1];
    // Сразу за «Командировкой» — подпись соседа, а не моя.
    if (e.kind === 'signed' && before?.kind === 'played' && before.order === 'trip') continue;
    if (e.kind === 'signed') done.add('sign');
    else if (e.kind === 'played') done.add('play');
    else if (e.kind === 'roll' && (e.what === 'force' || e.what === 'meeting' || e.what === 'raid')) done.add(e.what);
    else if (e.kind === 'moved') for (const deed of e.note ? ['move', 'note'] as const : ['move'] as const) done.add(deed);
    else if (e.kind === 'repaid') done.add('repay');
    else if (e.kind === 'sent') done.add('send');
    else if (e.kind === 'folder' || e.kind === 'door' || e.kind === 'complaint') done.add(e.kind);
  }
  return ALL_DEEDS.filter((deed) => done.has(deed));
}

// Совет тому, кого спрашивают; null — спрашивать некого. tried — что игрок уже пробовал.
export function advise(g: Game, tried: ReadonlySet<string>): Advice | null {
  const { ask } = g;
  if (!ask) return null;
  if (ask.kind === 'turn') return turnAdvice(g, ask.seat, tried);
  // Риск, печать, просьбу соседа и какой приказ взять «смешанный» решает без жребия.
  return { move: botMove(g, STYLE, WORD), parts: [], worth: 0, instead: null, untried: null };
}

// Сколько подписей ещё можно поставить в этот ход: вето суда — не больше одной.
export function signsLeft(g: Game): number {
  const { seat, actions, signed } = g.turn!;
  return isVetoed(g, seat, 'sign') ? Math.min(actions, Math.max(0, 1 - signed)) : actions;
}

// В последний квартал дело, которое не закрыть, подписывать незачем: год кончится раньше.
// Бот этого под вето не видит — ему всё равно, а человеку такой совет ни к чему.
function isIdle(g: Game, seat: number, move: Move): boolean {
  if (move.kind === 'play' && move.order === 'void') return isIdleVoid(g, seat, move.from);
  if (move.kind !== 'sign' || !isLast(g)) return false;
  return signsToGo(findCase(g, seat, move.case)!.case) > signsLeft(g);
}

// То же с «Утратило силу»: лишняя подпись на деле, которое уже не закрыть; вето, которое до своего
// срока ничему не помешает; печать, которую негде хранить.
function isIdleVoid(g: Game, seat: number, from: number | null): boolean {
  if (from !== null) return isLast(g) && signsToGo(withoutExtra(findCase(g, seat, from)!.case)) > signsLeft(g);
  const { seals, veto } = district(g, seat), turn = g.turn!, on = vetoesOn(g, seat);
  if (!on.length) return seals >= g.rules.numbers.maxSeals;
  return !on.some((kind) => !isLast(g) && veto[kind]! > g.quarter
    || turn.actions > 0 && (kind === 'sign' ? turn.signed + turn.actions > 1 : specialsLeft(g, turn) > 0));
}

// Подписи до конца хода по советам и то, что после них: случай и соседи сюда не входят.
// С иного хода, с приказа и с подписи по расписке тоже, дальше не загадываем — останется он один. Личный план выполнен — тоже стоп: следующий
// ещё не вытянут, и совет не должен от него зависеть.
export function restOfTurn(g: Game, first: Move): { moves: Move[]; pennant: boolean; unknown: boolean } {
  const moves = [first];
  let now = g, move = first, unknown = false;
  while (move.kind === 'sign') {
    const seen = now.log.length;
    now = act(now, move);
    unknown = now.log.slice(seen).some(({ kind }) => kind === 'planDone');
    if (unknown || now.ask?.kind !== 'turn') break;
    const advice = turnAdvice(now, now.ask.seat, NOTHING);
    move = advice.move;
    moves.push(move, ...(advice.next ? [advice.next] : []));
  }
  return { moves, unknown, pennant: move.kind === 'end' && now.turn!.clean && district(now, now.turn!.seat).open.length <= now.rules.numbers.openCasesForPennant };
}
const NOTHING: ReadonlySet<string> = new Set();

function turnAdvice(g: Game, seat: number, tried: ReadonlySet<string>): Advice {
  const parts = scorer(g, seat, BOTS[STYLE], WORD), moves = legalMoves(g).filter((move) => isOffered(g, move));
  const choices = moves.flatMap((move): Choice[] => {
    if (isIdle(g, seat, move)) return [];
    // «Задним числом» само ничего не стоит: советуют его вместе со вторым особым.
    if (move.kind === 'play' && move.order === 'backdate') {
      const second = top(seconds(g, seat, BOTS[STYLE], WORD).filter((one) => isOffered(g, one.move))
        .map((one) => ({ move, parts: one.parts, worth: worthOf(one.parts), next: one.move })));
      return second ? [second] : [];
    }
    const list = parts(move);
    return list ? [{ move, parts: list, worth: worthOf(list) }] : [];
  });
  const best = bestOf(g, seat, choices, moves);
  // Ход, ради которого играют приказ, — часть совета, а не замена ему.
  const others = choices.filter(({ move }) => move.kind !== best.move.kind && move.kind !== best.next?.kind);

  const left = deedsOf(g).filter((deed) => !tried.has(deed)), limit = slack(left.length);
  const fresh = [...others, ...sends(g, seat)].filter(({ move, worth }) =>
    deedsBy(move).some((deed) => left.includes(deed)) && move.kind !== best.move.kind && move.kind !== best.next?.kind && best.worth - worth <= limit);
  const untried = top(fresh);
  return { ...best, instead: top(others), untried: untried && { ...untried, behind: best.worth - untried.worth } };
}

// Поровну — первый по порядку, а не по жребию.
const top = (list: readonly Choice[]): Choice | null => list.reduce<Choice | null>((a, b) => (a && a.worth >= b.worth ? a : b), null);
const isOffered = (g: Game, move: Move): boolean => move.kind !== 'move' || !move.note || offersNotes(g);

// Лучший ход — тем же порядком, что у бота: сперва «Командировка», когда действия кончились, и второе
// особое, ради которого сыграно «Задним числом»; перед ходом, который закроет своё дело, — «Справка».
function bestOf(g: Game, seat: number, choices: readonly Choice[], moves: Move[]): Choice {
  const worth = new Map(choices.map((choice) => [choice.move, choice.worth]));
  const pool = new Set(turnChoice(g, (move) => worth.get(move) ?? -Infinity, moves)), list = choices.filter(({ move }) => pool.has(move));
  const first = top(list);
  if (!first || first.worth <= 0) return END;
  const errand = errandOf(g, seat, list.filter((one) => one.worth === first.worth).map(({ move }) => move));
  const best = list.find(({ move }) => move === errand) ?? first, paper = certified(g, seat, best.move);
  return paper ? { ...best, move: paper, next: best.move } : best;
}

// Пересылка для пробы — любая возможная, лишь бы не нарушила слово; цена её та же: особое
// действие, а с ним и вымпел.
function sends(g: Game, seat: number): Choice[] {
  // Сколько стоит вымпел, знает сама оценка: у приписки он отдельным слагаемым.
  const pennant = scorer(g, seat, BOTS[STYLE], WORD)({ kind: 'folder' })?.find(({ why }) => why === 'pennant')?.amount ?? 0;
  return legalMoves(g).flatMap((move) => {
    if (move.kind !== 'send' || breaksWord(g, seat, move)) return [];
    const parts: Part[] = [{ why: 'harm', amount: SEND_WORTH * findCase(g, seat, move.case)!.case.thickness }, { why: 'pennant', amount: pennant }];
    return [{ move, parts, worth: worthOf(parts) }];
  });
}

// Возьмёт ли сосед печать — тот же вопрос, что решает оценка.
export const costsSeal = (g: Game, seat: number, move: Extract<Move, { kind: 'move' }>): boolean =>
  !move.note && asksFee(g, seat, move.to, findCase(g, seat, move.case)!.case) && district(g, seat).seals > 0;
