// Советчик: что ответить на вопрос партии и из чего это следует. Ход — у бота «смешанный»
// (bots.ts), но без его случая: одна и та же видимая партия — один и тот же совет. Знает
// ровно то, что знает сам игрок: свой сейф и свой план, а чужие — нет; кто из соседей держит
// слово — тоже нет. Сам держит всегда (У-25). Слов здесь нет: их подставляет экран
// (src/ui/advice-words.ts).

import { BOTS, type BotStyle, type Word } from '../data/bots.ts';
import { asksFee, botMove, breaksWord, scorer, worthOf, type Part } from './bots.ts';
import { act } from './game.ts';
import { legalMoves } from './moves.ts';
import { district, findCase, isLast, isVetoed, signsToGo } from './state.ts';
import type { Game, LogEntry, Move } from './types.ts';

// Восемь действий правил; приписка — двумя видами: в отчёт и за закрытую дверь. С расписками —
// ещё два: переселить под расписку и поставить обещанную подпись.
export type Deed = 'sign' | 'force' | 'meeting' | 'raid' | 'move' | 'folder' | 'door' | 'complaint' | 'send' | 'note' | 'repay';
export const DEEDS: readonly Deed[] = ['sign', 'force', 'meeting', 'raid', 'move', 'folder', 'door', 'complaint', 'send'];
export const NOTE_DEEDS: readonly Deed[] = ['note', 'repay'];

// Предлагать ли расписку самому: вдвоём подпись досталась бы единственному сопернику (У-25).
const offersNotes = (g: Game): boolean => g.rules.options.notes && g.players > 2;
// Что в этой партии есть попробовать.
export const deedsOf = (g: Game): readonly Deed[] => (offersNotes(g) ? [...DEEDS, ...NOTE_DEEDS] : DEEDS);

export interface Choice {
  move: Move;
  parts: readonly Part[];                   // слагаемые оценки: первым по величине объясняют
  worth: number;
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

// Каких действий этот ход — проба: под расписку — и «переселить», и «под расписку».
export const deedsBy = (move: Move): readonly Deed[] =>
  (move.kind === 'move' && move.note ? ['move', 'note'] : [...DEEDS, ...NOTE_DEEDS].filter((deed) => deed === move.kind));

// Что игрок уже делал — по журналу партии.
export function deedsIn(log: readonly LogEntry[], seat: number): Deed[] {
  const done = new Set<Deed>();
  for (const e of log) {
    if (!('seat' in e) || e.seat !== seat) continue;
    if (e.kind === 'signed') done.add('sign');
    else if (e.kind === 'roll' && (e.what === 'force' || e.what === 'meeting' || e.what === 'raid')) done.add(e.what);
    else if (e.kind === 'moved') for (const deed of e.note ? ['move', 'note'] as const : ['move'] as const) done.add(deed);
    else if (e.kind === 'repaid') done.add('repay');
    else if (e.kind === 'sent') done.add('send');
    else if (e.kind === 'folder' || e.kind === 'door' || e.kind === 'complaint') done.add(e.kind);
  }
  return [...DEEDS, ...NOTE_DEEDS].filter((deed) => done.has(deed));
}

// Совет тому, кого спрашивают; null — спрашивать некого. tried — что игрок уже пробовал.
export function advise(g: Game, tried: ReadonlySet<string>): Advice | null {
  const { ask } = g;
  if (!ask) return null;
  if (ask.kind === 'turn') return turnAdvice(g, ask.seat, tried);
  // Риск, печать и просьбу соседа «смешанный» решает без жребия.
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
  if (move.kind !== 'sign' || !isLast(g)) return false;
  return signsToGo(findCase(g, seat, move.case)!.case) > signsLeft(g);
}

// Подписи до конца хода по советам и то, что после них: случай и соседи сюда не входят.
// С иного хода, и с подписи по расписке тоже, дальше не загадываем — останется он один. Личный план выполнен — тоже стоп: следующий
// ещё не вытянут, и совет не должен от него зависеть.
export function restOfTurn(g: Game, first: Move): { moves: Move[]; pennant: boolean; unknown: boolean } {
  const moves = [first];
  let now = g, move = first, unknown = false;
  while (move.kind === 'sign') {
    const seen = now.log.length;
    now = act(now, move);
    unknown = now.log.slice(seen).some(({ kind }) => kind === 'planDone');
    if (unknown || now.ask?.kind !== 'turn') break;
    move = turnAdvice(now, now.ask.seat, NOTHING).move;
    moves.push(move);
  }
  return { moves, unknown, pennant: move.kind === 'end' && now.turn!.clean && district(now, now.turn!.seat).open.length <= now.rules.numbers.openCasesForPennant };
}
const NOTHING: ReadonlySet<string> = new Set();

function turnAdvice(g: Game, seat: number, tried: ReadonlySet<string>): Advice {
  const parts = scorer(g, seat, BOTS[STYLE], WORD);
  const choices: Choice[] = [];
  let best = END;
  for (const move of legalMoves(g)) {
    if (move.kind === 'move' && move.note && !offersNotes(g)) continue;
    if (move.kind === 'play') continue;     // слов о приказах у советчика ещё нет: молчит о них и он
    const list = parts(move);
    if (!list || isIdle(g, seat, move)) continue;
    const choice = { move, parts: list, worth: worthOf(list) };
    choices.push(choice);
    if (choice.worth > best.worth) best = choice; // поровну — первый по порядку, а не по жребию
  }
  const top = (list: readonly Choice[]): Choice | null => list.reduce<Choice | null>((a, b) => (a && a.worth >= b.worth ? a : b), null);
  const others = choices.filter(({ move }) => move.kind !== best.move.kind);

  const left = deedsOf(g).filter((deed) => !tried.has(deed)), limit = slack(left.length);
  const fresh = [...others, ...sends(g, seat)].filter(({ move, worth }) =>
    deedsBy(move).some((deed) => left.includes(deed)) && move.kind !== best.move.kind && best.worth - worth <= limit);
  const untried = top(fresh);
  return { ...best, instead: top(others), untried: untried && { ...untried, behind: best.worth - untried.worth } };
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
