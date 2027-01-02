// Партия на этом устройстве: человек — первый участок, остальные — боты. Здесь —
// кто за кого отвечает; сами ходы делают правила (act), экран только показывает.
// В комнате ходит сервер (link), а место человека — какое досталось (sit).

import { BOTS, LIARS, type BotStyle, type Word } from './data/bots.ts';
import type { Options } from './data/options.ts';
import { DISTRICTS, type Players } from './data/tables.ts';
import { botMove, paysFee } from './rules/bots.ts';
import { act, newGame } from './rules/game.ts';
import { legalMoves } from './rules/moves.ts';
import { createRandom, next, sample, shuffle } from './rules/random.ts';
import { isLast } from './rules/state.ts';
import type { Ask, ConsentAnswer, Favour, Game, Move, Venture } from './rules/types.ts';
import type { RoomMove } from './room/protocol.ts';

// За каким местом сидит человек у этого экрана: на одном телефоне — всегда за первым, в комнате —
// какое досталось. Живое: сменилось — новое видят все, кто его импортирует. Меняет только sit().
export let ME = 0;

// Люди за столом комнаты — по местам; null — бот. На одном телефоне пусто. away — связи нет или за
// человека сейчас ходит бот.
export interface Guest { name: string; away: 'lost' | 'bot' | null }
export let GUESTS: readonly (Guest | null)[] = [];

export function sit(seat = 0, guests: readonly (Guest | null)[] = []): void {
  ME = seat;
  GUESTS = guests;
}

// Партия комнаты: ход — просьба серверу, а партия приходит от него, по шагу за раз. Сосед просит
// печать — спрашивают того, кто просил его: в вопросе consent тогда seat и from — одно место.
export interface Link {
  ready(): boolean;                         // на связи: ходить можно
  send(move: RoomMove): void;
  has(): boolean;                           // пришло то, чего на экране ещё нет
  take(all: boolean): Game | null;          // следующий шаг; all — сразу последний
  listen(field: LinkNews | null): void;     // поле на экране; null — его убрали
}
export interface LinkNews {
  came(): void;                             // новый шаг; шага нет — сервер ответа не принял
  people(): void;                           // кто-то отошёл или вернулся, связь пропала или нашлась
}

export interface Party {
  game: Game;
  styles: readonly BotStyle[];              // боты по местам, начиная с первого после человека
  read?: number;                            // квартал, карту которого человек уже закрыл
  watch?: boolean;                          // наблюдение: за человека ходит советчик
  decisions?: Decisions;                    // нет — партию начали в прошлой сборке или она комнаты
  link?: Link;                              // партия комнаты; нет — на этом телефоне
}

// Кто отвечал на вопросы человеку: он сам или, пока он смотрел, советчик.
export interface Decisions {
  own: number;
  adviser: number;
  partial?: boolean;                        // начало партии не сосчитано
}

// Половина ходов наугад — мерка для расчёта, а не сосед по столу.
export const STYLES: readonly BotStyle[] = (Object.keys(BOTS) as BotStyle[]).filter((style) => style !== 'novice');

// own — участок, который человек выбрал сам; null — какой выпадет. options — другие ответы
// развилок на эту партию: их дают только проверки — партии без расписок и без приказов.
export function createParty(players: Players, seed: number, own: number | null = null, options: Partial<Options> = {}): Party {
  // Свой случай, не партийный: стили не сдвигают кубика. Первый квартал начинает человек.
  const styles = sample(createRandom(~seed), STYLES, players - 1);
  const game: Game = { ...newGame({ players, seed, options }), faces: seating(players, seed, own), words: givenWords(players, seed) };
  return { styles, decisions: { own: 0, adviser: 0 }, game: openQuarter(game, styles) };
}

// Кто за каким местом (У-18): правила знают только номера мест, а имя, начальник, цвет и
// знак — от участка. Случай — третий, свой: ни кубик, ни стили соседей от него не зависят.
const SEATING = 0x5ea7;
function seating(players: Players, seed: number, own: number | null): number[] {
  const all = shuffle(createRandom(seed ^ SEATING), DISTRICTS.map((_, face) => face));
  return (own === null ? all : [own, ...all.filter((face) => face !== own)]).slice(0, players);
}

// В записи прошлых сборок рассадки нет; битая — всё равно что нет: участки по порядку мест.
const seated = (faces: unknown, players: number): faces is number[] =>
  Array.isArray(faces) && faces.length === players && new Set(faces).size === players && faces.every((face) => Number.isInteger(face) && face in DISTRICTS);

// Кто из соседей держит слово (У-22) — тоже свой случай от зерна. Место человека — всегда
// «платит»: нарушить его он может и сам, а за него здесь никто не решает.
const WORDS = 0x1057;
function givenWords(players: Players, seed: number): Word[] {
  const random = createRandom(seed ^ WORDS);
  return Array.from({ length: players }, (_, seat) => (seat !== ME && next(random) < LIARS ? 'never' : 'honest'));
}

// Нрава нет или он битый — жребий заново: от зерна он выйдет тот же.
const worded = (words: unknown, players: number): words is Word[] =>
  Array.isArray(words) && words.length === players && words.every((word, seat) => word === 'honest' || (word === 'never' && seat !== ME));

// Ответили ещё раз. Начало не сосчитано — счёт так и остаётся неполным.
export function decided({ decisions }: Party, by: 'own' | 'adviser'): Decisions {
  const was = decisions ?? { own: 0, adviser: 0, partial: true };
  return { ...was, [by]: was[by] + 1 };
}

// ── Партия из записи ──

const counted = (value: Decisions | undefined): Decisions | null =>
  (value && typeof value === 'object' && [value.own, value.adviser].every((n) => Number.isInteger(n) && n >= 0) ? { own: value.own, adviser: value.adviser, ...(value.partial === true ? { partial: true } : {}) } : null);

const MAY_BE_NULL = ['event', 'plan', 'turn', 'ask', 'result', 'owes'];

// Те же поля того же рода, что у образца; содержимое списков не сверяется.
function alike(value: object, pattern: object): boolean {
  const given = value as Record<string, unknown>;
  return Object.entries(pattern).every(([key, sample]) => {
    const v = given[key];
    if (MAY_BE_NULL.includes(key)) return v === null || typeof v === 'object' || typeof v === typeof sample;
    return typeof v === typeof sample && Array.isArray(v) === Array.isArray(sample) && (v === null) === (sample === null);
  });
}

// Партия, начатая до расписок (У-21), доигрывается без них: дописать то, чего в ней не было, и
// только это. Примета старой записи — нет самого ключа; в новой пропажа поля — уже поломка.
function beforeNotes(game: Game, { rules: { numbers, penalty } }: Game): Game {
  const { options } = game.rules;
  if (options.notes !== undefined) return game;
  const { noteCut, suitFee, suitGain, suitLastFee, penaltyFee, penaltyGain, penaltyVetoQuarters } = numbers;
  return {
    ...game,
    rules: {
      ...game.rules, penalty, options: { ...options, notes: false },
      numbers: { ...game.rules.numbers, noteCut, suitFee, suitGain, suitLastFee, penaltyFee, penaltyGain, penaltyVetoQuarters },
    },
    districts: game.districts.map((d) => ({ ...d, owes: null, branded: false })),
  };
}

// То же с приказами (У-27): партия, начатая до них, доигрывается без них. Начатая ещё до расписок —
// и без тех, и без других.
function beforeCards(game: Game, { rules: { numbers, orders } }: Game): Game {
  const { options } = game.rules;
  if (options.cards !== undefined) return game;
  const {
    handLimit, boardSize, orderQuarters, backdateFee, tripSigns, certificateSigns, voidSeals, candyCut, candySeals, seizeSeals,
  } = numbers;
  return {
    ...game,
    rules: {
      ...game.rules, orders, options: { ...options, cards: false },
      numbers: {
        ...game.rules.numbers, handLimit, boardSize, orderQuarters, backdateFee, tripSigns, certificateSigns, voidSeals, candyCut, candySeals, seizeSeals,
      },
    },
    inbox: [], board: [], discard: [],
    turn: game.turn && { ...game.turn, played: null },
    districts: game.districts.map((d) => ({ ...d, hand: [] })),
  };
}

// null — продолжить это нельзя: запись битая или от другой сборки правил.
export function restoreParty(value: unknown): Party | null {
  try {
    const { game: { faces, words, ...saved }, styles, read, watch, decisions, watched } = value as Party & { watched?: unknown };
    const { faces: _, words: __, ...sample } = createParty(saved.players, 0).game;
    const game = beforeCards(beforeNotes(saved, sample), sample);
    const good = styles.length === game.players - 1 && styles.every((style) => STYLES.includes(style))
      && alike(game, sample) && alike(game.random, sample.random)
      && alike(game.rules, sample.rules) && alike(game.rules.numbers, sample.rules.numbers)
      && game.quarter >= 1 && game.quarter <= game.rules.quarters
      && game.zones.length === sample.zones.length && game.districts.length === sample.districts.length
      && game.districts.every((d) => alike(d, sample.districts[0]!))
      && (game.result !== null || legalMoves(game).length > 0);
    if (!good) return null;
    const known = counted(decisions);
    return {
      game: { ...game, ...(seated(faces, game.players) ? { faces } : {}), words: worded(words, game.players) ? words : givenWords(game.players, game.seed) }, styles,
      ...(typeof read === 'number' ? { read } : {}), ...(watch === true ? { watch } : {}),
      // Проба наблюдения писала кварталы, где ходил советчик: хоть столько решений — его.
      ...(known ? { decisions: known } : Array.isArray(watched) && watched.length ? { decisions: { own: 0, adviser: watched.length, partial: true } } : {}),
    };
  } catch {
    return null;
  }
}

// ── Ходы ──

export const isMyTurn = (g: Game): boolean => g.ask?.kind === 'turn' && g.ask.seat === ME;

// Мой ход начинается с приказа: какой взять.
export const myTakeAsk = (g: Game): boolean => g.ask?.kind === 'take' && g.ask.seat === ME;

// Человек бросил кубик, и вопрос о печати ждёт его самого.
export function mySealAsk(g: Game): { die: number; bonus: number; cost: number; bet: Venture } | null {
  const { ask } = g;
  if (ask?.kind !== 'rollSeal' || ask.seat !== ME || ask.roll.for === 'safe') return null;
  return { die: ask.die, bonus: ask.bonus, cost: ask.cost, bet: ask.roll };
}

// Рисковая карта: ввязаться или отказаться.
export const myRiskAsk = (g: Game): boolean => g.ask?.kind === 'risk' && g.ask.seat === ME;

// Квартал открыт, а карту его человек ещё не закрыл: боты ждут.
export const cardWaits = ({ game, read }: Party): boolean =>
  !game.result && game.quarter !== read && (game.event !== null || isLast(game));

// Сосед просит принять зверя; note — под расписку, order — приказом: «Конфетами» о том же, а
// «Командировкой» о подписи на его деле.
export function myConsentAsk(g: Game): { from: number; case: number; note?: true; order?: Favour } | null {
  const { ask } = g;
  return ask?.kind === 'consent' && ask.seat === ME
    ? { from: ask.from, case: ask.case, ...(ask.note ? { note: true } : {}), ...(ask.order ? { order: ask.order } : {}) } : null;
}

// Я пожаловался на сейф, и не хватило одного.
export function mySafeAsk(g: Game): { die: number; cost: number; target: number } | null {
  const { ask } = g;
  return ask?.kind === 'rollSeal' && ask.seat === ME && ask.roll.for === 'safe'
    ? { die: ask.die, cost: ask.cost, target: ask.roll.target } : null;
}

// Поймали на приписках, но можно отбиться печатью; by — кто нажаловался, null — ревизия или сверка.
export function myAuditAsk(g: Game): { die: number; by: number | null } | null {
  const { ask } = g;
  return ask?.kind === 'auditSeal' && ask.seat === ME ? { die: ask.die, by: ask.by } : null;
}

// За человека не отвечает никто: на любом его вопросе партия стоит.
export const waitsForMe = (g: Game): boolean => g.ask?.seat === ME;

// Сосед, который отвечает сам, — не бот и не «Смежник». Отошедший — тоже человек: вернётся.
export const isHuman = ({ game, styles, link }: Party, seat: number): boolean =>
  seat < game.players && seat !== ME && (link ? !!GUESTS[seat] : !styles[seat - 1]);

// Кто ещё отвечает за человека, кроме него: после его хода партия на одном телефоне идёт дальше сама —
// до ответа соседа, до конца вопросов нового квартала или никуда.
export type After = 'stop' | 'reply' | 'quarter';
export function answerHere(party: Party, move: Move, after: After): Game {
  const { game, styles } = party;
  if (move.kind === 'consent') return answerNeighbour(party, move.answer as Exclude<ConsentAnswer, 'noDeal'>);
  const next = act(game, move);
  return after === 'stop' ? next : after === 'reply' ? playOn(next, styles) : openQuarter(next, styles);
}

// Ответ соседу. Просить печать можно всегда, а дать её или нет, решает сосед.
export function answerNeighbour({ game, styles }: Party, answer: 'accept' | 'fee' | 'refuse'): Game {
  const paid = answer !== 'fee' || paysFee(game, styles[myConsentAsk(game)!.from - 1]!);
  return act(game, { kind: 'consent', answer: paid ? answer : 'noDeal' });
}

const answer = (g: Game, ask: Ask, styles: readonly BotStyle[]): Move => botMove(g, styles[ask.seat - 1]!);

// Начало квартала: проверки и риск соседей — до вопроса человеку или до первого хода.
export function openQuarter(game: Game, styles: readonly BotStyle[]): Game {
  let g = game;
  while (g.ask && !g.turn && !waitsForMe(g)) g = act(g, answer(g, g.ask, styles));
  return g;
}

// Чужие ходы: до конца одного хода бота, до вопроса человеку или до конца партии.
export function playOn(game: Game, styles: readonly BotStyle[]): Game {
  let g = openQuarter(game, styles);
  if (g !== game) return g;
  while (g.ask && !waitsForMe(g)) {
    const move = answer(g, g.ask, styles);
    g = act(g, move);
    if (move.kind === 'end') return openQuarter(g, styles);
  }
  return g;
}

// До вопроса человеку, но не дальше карты нового квартала.
export function playToMe(game: Game, styles: readonly BotStyle[]): Game {
  let g = game;
  while (g.ask && !waitsForMe(g) && g.quarter === game.quarter) g = playOn(g, styles);
  return g;
}
