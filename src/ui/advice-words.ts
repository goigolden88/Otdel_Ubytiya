// Советчик словами: что сделать, почему, чего ещё не пробовали и к чему идём. Экрана здесь
// нет. Что советовать, решают правила (src/rules/advice.ts); числа фразы — их же числа, а о
// чём сказать, выбирает самое большое слагаемое оценки. Читает новичок, который правил не
// помнит: слова игры — только вместе с тем, что они значат.

import type { VetoKind } from '../data/court.ts';
import { HABITS } from '../data/habits.ts';
import type { OrderKind } from '../data/orders.ts';
import { TABLES } from '../data/tables.ts';
import type { Advice, Choice } from '../rules/advice.ts';
import { costsSeal, restOfTurn, signsLeft } from '../rules/advice.ts';
import { vetoesOn } from '../rules/bot-orders.ts';
import type { Reason } from '../rules/bots.ts';
import { act, auditLoss, auditOdds, rollBonus, rollChance, rollFrom } from '../rules/game.ts';
import { ladderTotal, stepGain } from '../rules/ladder.ts';
import { extraFee, raidCases, specialCost } from '../rules/moves.ts';
import { ownerOf, type Play } from '../rules/orders.ts';
import { DIE_FACES } from '../rules/random.ts';
import {
  candyValue, caseValue, district, findCase, isLast, isSmezhnik, isThick, isVetoed, jubileeValue, moveValue, raidValue, signsToGo, withoutExtra, workplaces,
} from '../rules/state.ts';
import type { Bet, Case, Favour, Game, Move, RollFor, Special } from '../rules/types.ts';
import { handView, safeView } from '../rules/view.ts';
import { keepsSeal, tripTerms, tripWords } from './offers.ts';
import { certificate, named, openCase } from './order-words.ts';
import { caseText, chief, plural, points, signed, until } from './words.ts';

export const LINE_LIMIT = 140;              // «почему», «к чему идём» и «ещё не пробовали» — не длиннее
export const TITLE_LIMIT = 64;              // …а само дело — короче

export interface AdviceText {
  what: string;
  why: string;
  goal: string | null;                      // к чему идём — в начале хода
  untried: string | null;
  instead: string | null;                   // почему не другое
  rules: string;                            // какой раздел «Правил» об этом
}

type Turn<K extends Move['kind']> = Extract<Move, { kind: K }>;

const TIMES = (n: number): string => `${n} ${plural(n, 'случае', 'случаях', 'случаях')} из ${DIE_FACES}`;
const beasts = (n: number): string => `${n} ${plural(n, 'зверь', 'зверя', 'зверей')}`;
const more = (n: number): string => `${n} ${plural(n, 'подпись', 'подписи', 'подписей')}`;

const seatOf = (g: Game): number => g.ask!.seat;
// Дело своё, из зоны — или чужое: того, кому должны подпись, и то, на которое пишут «Справку».
const caseOf = (g: Game, id: number): Case => findCase(g, seatOf(g), id)?.case ?? openCase(g, id)!;
export const nameOf = (g: Game, id: number): string => caseText(g, caseOf(g, id)).name;
// «гр. Филин и Чиж»: «гр.» — один раз, иначе два длинных имени не влезут в строку.
const both = (g: Game, ids: readonly number[]): string => ids.map((id, i) => (i ? nameOf(g, id).replace('гр. ', '') : nameOf(g, id))).join(' и ');
const zoneName = (g: Game, z: number): string => `«${TABLES[g.players].zones[z]!}»`;
const planWords = (g: Game): string =>
  `личный план: ${beasts(g.rules.numbers.planCases)} с привычкой «${HABITS[district(g, seatOf(g)).plan!].short}»`;
const whereOf = (g: Game, id: number): string => {
  const { zone } = findCase(g, seatOf(g), id)!;
  return zone === null ? 'ваш участок' : `зона ${zoneName(g, zone)}`;
};

// ── Числа ──

// Закроется столько дел личного плана — выполнится ли он и что прибавит.
function planGain(g: Game, cases: readonly Case[]): number {
  const { plan, planDone } = district(g, seatOf(g)), { planCases, planGain: gain } = g.rules.numbers;
  return plan && planDone + cases.filter((c) => c.habits.includes(plan)).length >= planCases ? gain : 0;
}
const jubilee = (g: Game, cases: readonly Case[]): number => cases.reduce((sum, c) => sum + jubileeValue(g, c), 0);

function betCases(g: Game, bet: Bet): readonly Case[] {
  return bet.for === 'raid' ? raidCases(g, seatOf(g), bet.zone) : (bet.for === 'force' ? [bet.case] : bet.cases).map((id) => caseOf(g, id));
}
export function betGain(g: Game, bet: Bet): number {
  const cases = betCases(g, bet), worth = bet.for === 'raid' ? raidValue : caseValue;
  return cases.reduce((sum, c) => sum + worth(g, c), 0) + jubilee(g, cases) + planGain(g, cases) + (bet.for === 'force' ? g.rules.numbers.forceBonus : 0) - extraFee(g);
}
export const betOf = (move: Turn<'force' | 'meeting' | 'raid'>): Bet =>
  (move.kind === 'force' ? { for: 'force', case: move.case } : move.kind === 'meeting' ? { for: 'meeting', cases: move.cases } : { for: 'raid', zone: move.zone });

// «Удача — в 3 случаях из 6, с печатью — в 4».
export function luck(g: Game, what: RollFor, brief = false): string {
  const seat = seatOf(g), bonus = rollBonus(g, seat, what), { seals } = district(g, seat);
  const plain = Math.round(rollChance(g, what.for, bonus, 0) * DIE_FACES), sealed = Math.round(rollChance(g, what.for, bonus, seals) * DIE_FACES);
  return `удача в ${TIMES(plain)}${sealed > plain && !brief ? `, с печатью — в ${sealed}` : ''}`;
}

const pennantNow = (g: Game): number => stepGain(g.rules.ladders.pennants, district(g, seatOf(g)).streak);
// Вымпел словами; первый в серии баллов не даёт, и об этом — честно.
function pennantWords(g: Game): string {
  const { pennants } = g.rules.ladders, { streak } = district(g, seatOf(g)), now = pennantNow(g);
  return now ? `вымпел: ${points(now)}` : `вымпел: первый — 0 баллов, второй подряд — ${signed(stepGain(pennants, streak + 1))}`;
}
const nextFolder = (g: Game): number => {
  const { folders, safe } = district(g, seatOf(g));
  return stepGain(g.rules.ladders.folders, folders + safe);
};

const biggest = (parts: Choice['parts']): Reason | null =>
  parts.reduce<Choice['parts'][number] | null>((a, b) => (a && a.amount >= b.amount ? a : b), null)?.why ?? null;

// ── Расписка ──

// Просят принять зверя под расписку.
const isNoted = (g: Game): boolean => g.ask!.kind === 'consent' && g.ask!.note === true;
// Просят приказом: условия — его.
const orderOf = (g: Game): Favour | null => (g.ask!.kind === 'consent' ? g.ask!.order ?? null : null);
// Сколько обещанных подписей это место уже поставило. Больше о слове соседа советчик не знает.
function wordOf(g: Game, seat: number): string {
  const paid = g.log.filter((e) => e.kind === 'repaid' && e.seat === seat).length;
  return paid ? `Обещанных подписей от него уже ${paid}` : 'Слово его не проверено';
}

// ── Приказы ──

// «Сыграйте …»
const ORDER: Readonly<Record<OrderKind, string>> = {
  backdate: '«Задним числом»', trip: '«Командировку»', certificate: '«Справку о справке»', void: '«Утратило силу»', candy: '«Коробку конфет»', seize: '«Выемку»',
};
const FORBIDS: Readonly<Record<VetoKind, string>> = { force: 'выезды', meeting: 'сборы', move: 'переселения', sign: 'вторую подпись за ход' };

function orderWhat(g: Game, move: Play, next?: Move): string {
  const start = `Сыграйте ${ORDER[move.order]}`;
  switch (move.order) {
    case 'backdate': return next ? `${start}, потом — ${nameFor(next)}` : start;
    case 'certificate': return `${start}: ${nameOf(g, move.case)}`;
    case 'trip': case 'candy': return `${start}: ${nameOf(g, move.case)} → ${chief(move.to, g)}`;
    case 'void': return `${start}: ${move.from !== null ? `лишняя подпись, ${nameOf(g, move.from)}` : vetoesOn(g, seatOf(g)).length ? 'снять вето' : 'взять печать'}`;
    case 'seize': return `${start}: ${chief(move.target, g)}`;
  }
}

// Почему этот приказ, а не другой: чем он полезен этому участку.
function whyTake(g: Game, place: number | null): string {
  const { board } = g, me = district(g, seatOf(g)), n = g.rules.numbers;
  if (place === null) return `На Доске ${board.length ? 'сейчас для вас слабее: во «Входящих» в среднем полезнее' : 'пусто'}. Что взято, соперники не узнают.`;
  const use = (kind: OrderKind): string => {
    switch (kind) {
      case 'backdate': return `Когда хороши сразу два особых действия, даст сделать второе за ${points(-n.backdateFee)}.`;
      case 'trip': return 'Когда свои действия кончатся, ваше дело подпишет сосед. Взамен — ваша подпись в следующий ход.';
      case 'certificate': return `Своё дело перед выездом или переселением станет дороже: скажем, ${signed(n.caseValue[2]!)} → ${signed(n.caseValue[3]!)}.`;
      case 'void': return vetoesOn(g, seatOf(g)).length ? 'На вас вето: приказ снимет его и действий не отнимет.'
        : me.open.some((c) => c.extra) ? 'На вашем деле лишняя подпись: приказ снимет её и действий не отнимет.' : 'Снимет вето или лишнюю подпись, а когда снимать нечего — даст печать.';
      case 'candy': return `Переселение без вашей печати и расписки, и договор: ещё ${signed(stepGain(g.rules.ladders.contracts, me.contracts))} в конце года.`;
      case 'seize': {
        const closed = g.districts.reduce((sum, _, seat) => sum + (seat === seatOf(g) ? 0 : handView(g, seatOf(g), seat).closed), 0);
        return closed ? `Закрытых приказов у соперников — ${closed}: один станет вашим.` : 'Заберёт у соперника закрытый приказ, когда такой появится.';
      }
    }
  };
  return `${use(board[place]!)}${board.length > 1 ? ' На Доске он для вас полезнее прочих.' : ''}`;
}

// Второе особое по «Задним числом» — числами партии, где приказ уже сыгран: цена в них вычтена.
function whyBackdate(g: Game, move: Play, next: Move): string {
  const then = act(g, move), n = g.rules.numbers, fee = signed(-n.backdateFee), start = `Откроет второе особое — ${nameFor(next)}`;
  switch (next.kind) {
    case 'force': case 'meeting': case 'raid':
      return `${start}: ${luck(then, betOf(next), true)}, тогда ${points(betGain(then, betOf(next)))}. Цена приказа, ${fee}, уже вычтена; провал — с ней же.`;
    case 'move': {
      const c = caseOf(then, next.case), now = moveValue(then, c, next.note) + planGain(then, [c]) - extraFee(then);
      return `${start}: вам ${points(now)}, цена приказа ${fee} уже вычтена. Договор — ещё ${signed(stepGain(g.rules.ladders.contracts, district(g, seatOf(g)).contracts))} в конце года.`;
    }
    case 'complaint':
      return `${start}: найдут — вам ${signed((next.safe ? n.safeGain : n.complaintGain) - extraFee(then))}${next.safe ? ' за первую папку' : ''}, нет — ${signed(-n.complaintFee - extraFee(then))}. Цена приказа, ${fee}, уже вычтена.`;
    default:
      return `${start}. Цена приказа — ${points(-n.backdateFee)}.`;
  }
}

const FREE = 'Действий не стоит';
function whyPlay(g: Game, { next }: Choice, move: Play): string {
  const me = district(g, seatOf(g)), n = g.rules.numbers, { ladders } = g.rules;
  switch (move.order) {
    case 'backdate':
      return whyBackdate(g, move, next!);
    case 'trip': {
      const c = caseOf(g, move.case);
      return `${tripWords(g, c)}. ${tripTerms(g, seatOf(g), c).gain === null ? `За всё дело — ${points(caseValue(g, c))}. ` : ''}${FREE}, но в следующий ход — ваша подпись на деле соседа.`;
    }
    case 'candy': {
      const c = caseOf(g, move.case), now = candyValue(g, c) + planGain(g, [c]);
      return `Вам ${points(now)} сразу и договор: ещё ${signed(stepGain(ladders.contracts, me.contracts))} в конце года. Стоит действия, но не печати и не расписки.${isSmezhnik(g, move.to) ? '' : ' Соседу — печать.'}`;
    }
    case 'certificate': {
      const was = caseOf(g, move.case), { now } = certificate(g, move.case), owner = ownerOf(g, move.case), worth = (c: Case): number => caseValue(g, c) + jubileeValue(g, c);
      if (owner === seatOf(g)) return `Дело станет толще и дороже: ${signed(worth(was))} → ${signed(worth(now))}. ${next ? `Следом — ${nameFor(next)}: лишней подписи не понадобится. ` : ''}${FREE}.`;
      const { streak } = district(g, owner);
      return `Сопернику нужна ещё подпись, баллы за дело прежние: ${signed(worth(now))}. ${streak ? `Вымпелов подряд у него ${streak}, следующий, ${signed(stepGain(ladders.pennants, streak))}, может сорваться. ` : ''}${FREE}.`;
    }
    case 'void': {
      if (move.from !== null) {
        const c = caseOf(g, move.from), rest = signsToGo(withoutExtra(c)), gain = caseValue(g, c) + jubileeValue(g, c);
        return `${rest ? `Останется ${more(rest)}, за дело — ${points(gain)}` : `Остальные подписи собраны: дело закроется сразу, вам ${points(gain + planGain(g, [c]))}`}. ${FREE}.`;
      }
      const on = vetoesOn(g, seatOf(g)), last = Math.max(...on.map((kind) => me.veto[kind]!));
      if (on.length) return `Суд запретил ${on.map((kind) => FORBIDS[kind]).join(', ')} — ${until(last, g.rules.quarters)}. Приказ снимет всё сразу. ${FREE}.`;
      return `Снимать нечего, и вместо этого дают печать: было ${me.seals}, станет ${Math.min(n.maxSeals, me.seals + n.voidSeals)}. ${FREE}.`;
    }
    case 'seize':
      return `Закрытых приказов там ${handView(g, seatOf(g), move.target).closed}: один, наугад, станет вашим, пригодится потом. Хозяину — печать из запаса, ${signed(n.seizeSeals)}. ${FREE}.`;
  }
}

// Просят приказом.
function whyOrdered(g: Game, order: Favour, from: number, c: Case): string {
  const { hostGain, suitGain, suitFee } = g.rules.numbers;
  if (order === 'candy') return `Вам ${points(hostGain)}${keepsSeal(g, seatOf(g)) ? ' и печать' : ', а печать хранить негде'}: у вас зверь законен, дела на него не заведут. Соседу ${signed(candyValue(g, c))} и договор.`;
  const { gain } = tripTerms(g, from, c);
  return `Вам это даром${gain === null ? '' : `, соседу сразу ${signed(gain)}`}. В следующий ход он подпишет ваше дело. ${wordOf(g, from)}: обманет — вам ${signed(suitGain)}, ему ${signed(-suitFee)}.`;
}

// ── Что ──

// next — ход, ради которого играют приказ.
export function whatWords(g: Game, move: Move, next?: Move): string {
  switch (move.kind) {
    case 'sign':
      return `Подпишите дело: ${nameOf(g, move.case)}, ${whereOf(g, move.case)}`;
    case 'force':
      return `Рискните выездом: ${nameOf(g, move.case)}, ${whereOf(g, move.case)}`;
    case 'meeting':
      return `Проведите собрание: ${both(g, move.cases)}`;
    case 'raid':
      return `Рискните самовывозом: ваш участок и ${zoneName(g, move.zone)}`;
    case 'move':
      return `Переселите ${move.note ? 'под расписку' : 'к соседу'}: ${nameOf(g, move.case)} → ${chief(move.to, g)}`;
    case 'send':
      return `Перешлите дело соседу: ${nameOf(g, move.case)} → ${chief(move.to, g)}`;
    case 'folder':
      return 'Положите папку в отчёт';
    case 'door':
      return 'Спрячьте папку в сейф';
    case 'complaint':
      return `Пожалуйтесь на ${move.safe ? 'сейф' : 'отчёт'}: ${chief(move.target, g)}`;
    case 'end':
      return 'Закончите ход';
    case 'risk':
      return move.take ? 'Рискните' : 'Откажитесь: риск не по карману';
    case 'seal':
      return g.ask!.kind === 'auditSeal' ? 'Отбейтесь печатью' : 'Доплатите печатью';
    case 'consent':
      if (orderOf(g)) return move.answer === 'accept' ? orderOf(g) === 'trip' ? 'Примите просьбу: подпись на деле соседа' : 'Примите зверя с «Коробкой конфет»' : 'Откажите соседу';
      return move.answer === 'accept' ? `Примите зверя${isNoted(g) ? ' под расписку' : ''}` : move.answer === 'fee' ? 'Примите, но за печать' : 'Откажите соседу';
    case 'repay':
      return `Подпишите по расписке: ${nameOf(g, move.case)}, сосед ${chief(district(g, seatOf(g)).owes!.to, g)}`;
    case 'take':
      return move.place === null ? 'Возьмите приказ вслепую, из «Входящих»' : `Возьмите приказ ${named(g.board[move.place]!)}`;
    case 'play':
      return orderWhat(g, move, next);
  }
}

// ── Почему ──

function whySign(g: Game, { move, parts }: Choice): string {
  const { case: id } = move as Turn<'sign'>, c = caseOf(g, id);
  const { zone } = findCase(g, seatOf(g), id)!, can = signsLeft(g);
  const rest = signsToGo(c),plan = planGain(g, [c]), gain = caseValue(g, c) + jubileeValue(g, c) + plan;
  // Вымпел обещаем, только если до конца хода советчик и сам не позовёт к броску или бумаге.
  const toPennant = biggest(parts) === 'pennant' && restOfTurn(g, move).pennant;
  if (rest === 1) {
    return `Это последняя подпись: зверь уедет, вам ${points(gain)}${plan ? `, из них ${signed(plan)} — ${planWords(g)}` : ''}.`
      + (toPennant && !plan ? ` А за ход из одних подписей дают ${pennantWords(g)}.` : '');
  }
  if (rest <= can) {
    return toPennant ? `Нужно ещё ${more(rest)}, успеете. За ход из одних подписей, когда участок почти чист, дают ${pennantWords(g)}.`
      : plan ? `Нужно ещё ${more(rest)}, успеете за этот ход. Зверь уедет: ${points(gain)}, из них ${signed(plan)} — ${planWords(g)}.`
      : `Нужно ещё ${more(rest)}, успеете за этот ход. Соберёте все — зверь уедет, вам ${points(gain)}.`;
  }
  return zone === null ? `Нужно ещё ${more(rest)}. ${rest <= g.turn!.actions ? 'Суд разрешил одну за ход' : 'За ход не успеть'}, но подписи не пропадут: закроете потом, вам ${points(gain)}.`
    : `Дела выгоднее сейчас нет, а подпись останется. Но зона общая: ${points(gain)} возьмёт тот, кто подпишет последним.`;
}

// Во что обойдётся провал выезда и самовывоза: баллы и что пропадёт.
function lossWords(g: Game, bet: Bet): string {
  const extra = extraFee(g), courtFee = g.rules.numbers.courtFee + extra, raidFee = g.rules.numbers.raidFee + extra, { safeFee } = g.rules.numbers, { seals, safe } = district(g, seatOf(g)), signs = betCases(g, bet).some((c) => c.signs);
  if (bet.for === 'force') return `${points(-courtFee)}, запрет суда${signs ? ', подписи пропадут' : ''}`;
  const lost = [...(seals ? ['печати'] : []), ...(signs ? ['подписи'] : []), ...(safe ? ['папки сейфа'] : [])];
  return `${signed(-raidFee - safeFee * safe)}${lost.length ? `, пропадут ${lost.join(', ')}` : ''}`;
}

const whyForce = (g: Game, move: Turn<'force'>): string =>
  `Бросок вместо подписей, ${luck(g, betOf(move))}. Дело закроется: ${points(betGain(g, betOf(move)))}. Провал: ${lossWords(g, betOf(move))}.`;

const whyMeeting = (g: Game, move: Turn<'meeting'>): string => {
  const { consequenceFee, consequenceBigFee } = g.rules.numbers;
  return `Бросок, ${luck(g, betOf(move))}. Тогда ${move.cases.length > 1 ? `уедут сразу ${beasts(move.cases.length)}` : 'зверь уедет'}: ${points(betGain(g, betOf(move)))}. `
    + `Провал: неприятность, самое большее ${points(-Math.max(consequenceFee, consequenceBigFee) - extraFee(g))}.`;
};

const whyRaid = (g: Game, move: Turn<'raid'>): string =>
  `Один бросок на все дела обоих мест: ${luck(g, betOf(move))}, ${points(betGain(g, betOf(move)))}. Провал: ${lossWords(g, betOf(move))}.`;

function whyMove(g: Game, move: Turn<'move'>): string {
  const c = caseOf(g, move.case), { contracts } = district(g, seatOf(g)), plan = planGain(g, [c]) - extraFee(g);
  const now = moveValue(g, c, move.note) + plan, later = signed(stepGain(g.rules.ladders.contracts, contracts));
  if (move.note) return `Вам ${points(now)} сразу вместо ${signed(moveValue(g, c) + plan)} и без печати, договор — ещё ${later} в конце года. За это в следующий ход — ваша подпись на деле соседа.`;
  return `У соседа его привычки не запрещены. ${costsSeal(g, seatOf(g), move) ? 'За приём он возьмёт одну вашу печать. ' : ''}Вам ${points(now)} сразу и договор: ещё ${later} в конце года.`;
}

// За что обещано: расписка у места одна, поэтому речь о последней данной.
function owedByTrip(g: Game): boolean {
  const seat = seatOf(g);
  for (let i = g.log.length - 1; i >= 0; i--) {
    const e = g.log[i]!;
    if (e.kind === 'moved' && e.note && e.seat === seat) return false;
    if (e.kind === 'played' && e.order === 'trip' && e.seat === seat) return true;
  }
  return false;
}

// Обещанная подпись: что она даёт соседу и во что обойдётся её не поставить.
function whyRepay(g: Game, { case: id }: Turn<'repay'>): string {
  const c = caseOf(g, id), { suitFee, suitLastFee } = g.rules.numbers, closes = signsToGo(c) === 1;
  const forWhat = `Обещано за ${owedByTrip(g) ? '«Командировку»' : 'переселение'}`;
  const start = closes ? `${forWhat}. Подпись последняя: ${points(caseValue(g, c) + jubileeValue(g, c))} — соседу.` : `${forWhat}, стоит одного действия.`;
  return `${start} Не поставите — вам ${isLast(g) ? `${signed(-suitFee - suitLastFee)}, и отыграть уже не успеть.`
    : `${signed(-suitFee)}, карта «Взыскание» и клеймо${closes ? ' до конца года' : ': расписок с вас больше не возьмут'}.`}`;
}

function whyFolder(g: Game): string {
  const { folders } = district(g, seatOf(g)), caught = Math.round(auditOdds(g, folders + 1).plain * DIE_FACES);
  return `Папка — запись об отъезде, которого не было. Даром даст ${points(nextFolder(g))} в конце года. Но она на виду: проверка ловит в ${TIMES(caught)}.`;
}
const whyDoor = (g: Game): string =>
  `Папка даст ${points(nextFolder(g))} в конце года. Соседи увидят лишь закрытую дверь: вдруг там пусто? Если вскроют — папка пропала, и ${points(-g.rules.numbers.safeFee)}.`;

function whyComplaint(g: Game, { target, safe }: Turn<'complaint'>): string {
  const extra = extraFee(g), { safeGain } = g.rules.numbers, d = district(g, target);
  const complaintGain = g.rules.numbers.complaintGain - extra, complaintFee = g.rules.numbers.complaintFee + extra;
  if (safe) {
    const { doors } = safeView(g, seatOf(g), target);
    return `Дверь закрывали ${doors} ${plural(doors, 'раз', 'раза', 'раз')}: там папки или пусто. Бросок, ${luck(g, { for: 'safe', target })}: ${signed(safeGain)} за папку. Мимо или пусто: ${signed(-complaintFee)}.`;
  }
  const odds = auditOdds(g, d.folders), caught = Math.round((d.seals ? odds.sealed : odds.plain) * DIE_FACES);
  return `Папок с выдумками в отчёте — ${d.folders}, ловят в ${TIMES(caught)}. Поймают — вам ${points(complaintGain)}, а соперник потеряет папки. Нет — вам ${signed(-complaintFee)}.`;
}

function whySend(g: Game, { to }: Turn<'send'>): string {
  const { streak } = district(g, to);
  return streak ? `Баллов не даст, но помешает: у соседа вымпелов подряд — ${streak}, а с лишним делом серия может прерваться.`
    : 'Баллов не даст, зато у соседа станет делом больше: ему тратить подписи, а не вам.';
}

function whyEnd(g: Game): string {
  const me = district(g, seatOf(g)), { actions, clean, specials } = g.turn!, { openCaseFee, openCasesForPennant } = g.rules.numbers;
  const open = me.open.length, idle = actions ? `Действий осталось — ${actions}, но` : '';
  const start = !actions ? 'Действия кончились.'
    : !workplaces(g, seatOf(g)).flat().length ? `${idle} подписывать нечего.`
    : isVetoed(g, seatOf(g), 'sign') ? `${idle} суд дал лишь одну подпись за ход.`
    : isLast(g) ? `${idle} закрыть ещё одно дело уже не успеть.` : `${idle} любое сейчас дороже, чем даст.`;
  const next = clean && open <= openCasesForPennant ? ` За ход ${specials.length ? 'без бросков и бумаг' : 'из одних подписей'} дают ${pennantWords(g)}.`
    : open ? ` На участке остаётся дел — ${open}: ${isLast(g) ? `за каждое ${points(-openCaseFee)}` : 'ими займётесь в следующий ход'}.` : ' На участке чисто.';
  return start + next;
}

// Просят под расписку: чего стоит обещание. Прежние подписи соседа — в протоколе, их видели все.
function whyNoted(g: Game, answer: Turn<'consent'>['answer'], from: number, theirs: string): string {
  const { hostGain, suitFee, suitGain } = g.rules.numbers, mine = signed(hostGain), word = wordOf(g, from);
  if (answer === 'accept') return `Вам ${mine} сейчас, а в следующий ход — подпись соседа на вашем деле. ${word}: обманет — вам ещё ${signed(suitGain)}, ему ${signed(-suitFee)}.`;
  return answer === 'fee' ? `Печать сейчас надёжнее подписи потом. ${word}. Вам ${mine} и печать; откажется — пропадёт лишь этот ${mine}.`
    : `Соседу сразу ${theirs} и договор, а вам ${mine} и обещание подписи. ${word}. Отказ стоит вам только этого ${mine}.`;
}

function whyAnswer(g: Game, move: Turn<'risk' | 'seal' | 'consent' | 'take'>): string {
  const ask = g.ask!, n = g.rules.numbers;
  switch (ask.kind) {
    case 'risk':
      return move.kind === 'risk' && move.take
        ? `Бросок, ${luck(g, { for: 'risk' })}. Удача: ${points(ask.gain)}, провал: ${signed(-ask.loss)}. Печать в запасе есть — в среднем это в плюс.`
        : `Печати в запасе нет, а без неё ${luck(g, { for: 'risk' })}. Удача: ${signed(ask.gain)}, провал: ${signed(-ask.loss)}. Отказ ничего не стоит.`;
    case 'rollSeal': {
      const { roll } = ask, start = `Не хватило ${ask.cost}, печать это добавит.`;
      if (roll.for === 'risk') {
        const card = g.rules.events[g.event!]!;
        return card.kind === 'risk' ? `${start} Тогда ${points(card.gain)}, а без неё ${points(-card.loss)}. Печать того стоит.` : start;
      }
      if (roll.for === 'safe') return `${start} Сейф вскроют: ${signed(n.safeGain)} за каждую папку. Но если он пуст, печать уйдёт зря, и ${points(-n.complaintFee - extraFee(g))} — как и без неё.`;
      const bad = roll.for === 'meeting' ? 'неприятность, а дела останутся' : lossWords(g, roll);
      return `${start} Тогда вам ${points(betGain(g, roll))}, а без неё ${bad}.`;
    }
    case 'auditSeal': {
      const lost = auditLoss(district(g, ask.seat).folders);
      return `Проверка нашла выдумки, но печать её остановит, и папки целы. Без печати заберут папок — ${lost}, и ещё ${points(-n.auditFee)}.`;
    }
    case 'consent': {
      const { case: c } = findCase(g, ask.from, ask.case)!;
      if (ask.order) return whyOrdered(g, ask.order, ask.from, c);
      const theirs = signed(moveValue(g, c, ask.note) - extraFee(g)), mine = signed(n.hostGain);
      if (ask.note && move.kind === 'consent') return whyNoted(g, move.answer, ask.from, theirs);
      if (move.kind === 'consent' && move.answer === 'accept') return `Вам ${points(n.hostGain)} даром: у вас зверь законен, дела на него не заведут. Соседу ${theirs} и договор.`;
      const much = isThick(g, c) ? `Вам ${mine}, а соседу сразу ${theirs} и договор.` : `Вам ${mine}, а у соседа это уже договор № ${district(g, ask.from).contracts + 1}.`;
      return move.kind === 'consent' && move.answer === 'fee' ? `${much} Попросите за это печать. Откажется — вы лишь не получите ${mine}.`
        : `${much} Печати за это у него нет, а даром помогать сопернику незачем.`;
    }
    case 'take':
      return move.kind === 'take' ? whyTake(g, move.place) : '';
    case 'turn':
      return '';
  }
}

export function whyWords(g: Game, choice: Choice): string {
  const { move } = choice;
  switch (move.kind) {
    case 'sign': return whySign(g, choice);
    case 'force': return whyForce(g, move);
    case 'meeting': return whyMeeting(g, move);
    case 'raid': return whyRaid(g, move);
    case 'move': return whyMove(g, move);
    case 'folder': return whyFolder(g);
    case 'door': return whyDoor(g);
    case 'complaint': return whyComplaint(g, move);
    case 'send': return whySend(g, move);
    case 'end': return whyEnd(g);
    case 'repay': return whyRepay(g, move);
    case 'play': return whyPlay(g, choice, move);
    default: return whyAnswer(g, move);
  }
}

// ── Чего ещё не пробовали ──

function orderTrial(g: Game, move: Play, next?: Move): string {
  switch (move.order) {
    case 'backdate': return `второе особое — ${nameFor(next!)}, ${signed(-g.rules.numbers.backdateFee)} к счёту.`;
    case 'trip': return `${nameOf(g, move.case)} → ${chief(move.to, g)}. Вам подпись, а потом с вас.`;
    case 'candy': return `${nameOf(g, move.case)} → ${chief(move.to, g)}. Это договор и баллы.`;
    case 'certificate': return `${nameOf(g, move.case)}. Сопернику — ещё подпись.`;
    case 'void': return move.from !== null ? 'снимет лишнюю подпись.' : vetoesOn(g, seatOf(g)).length ? 'снимет вето.' : 'снимать нечего, даст печать.';
    case 'seize': return `${chief(move.target, g)}. Закрытый приказ — вам, печать — хозяину.`;
  }
}

function trialWords(g: Game, { move, next }: Choice): string {
  switch (move.kind) {
    case 'play': return `приказ ${named(move.order)}: ${orderTrial(g, move, next)}`;
    case 'sign': return `подпись: ${nameOf(g, move.case)}. Соберёте все — зверь уедет.`;
    case 'force': return `выезд: ${nameOf(g, move.case)}. Бросок вместо подписей, ${luck(g, betOf(move), true)}.`;
    case 'meeting': return `собрание: ${both(g, move.cases)}. Бросок, ${luck(g, betOf(move), true)}.`;
    case 'raid': return `самовывоз: ${zoneName(g, move.zone)}. Один бросок на все дела, ${luck(g, betOf(move), true)}.`;
    case 'move': return move.note
      ? `переселение под расписку: ${nameOf(g, move.case)} → ${chief(move.to, g)}. Вам ${signed(moveValue(g, caseOf(g, move.case), true))}, но с вас подпись.`
      : `переселение: ${nameOf(g, move.case)} → ${chief(move.to, g)}. Это договор и баллы.`;
    case 'repay': return `подпись по расписке: ${nameOf(g, move.case)}. Соседу она обещана.`;
    case 'folder': return `приписку: папка в отчёт, даром, ${signed(nextFolder(g))} в конце года.`;
    case 'door': return `сейф: папка за закрытой дверью, ${signed(nextFolder(g))} в конце года.`;
    case 'complaint': return `кляузу на ${move.safe ? 'сейф' : 'отчёт'}: ${chief(move.target, g)}. Найдут выдумки — вам баллы.`;
    case 'send': return `пересылку: ${nameOf(g, move.case)} → ${chief(move.to, g)}. Дело уйдёт соседу.`;
    default: return '';
  }
}
const EVEN = 0.7;                           // совет выгоднее не больше чем на столько — это «не хуже»
const untriedWords = (g: Game, choice: Choice & { behind: number }): string =>
  `Ещё не пробовали ${trialWords(g, choice)} ${choice.behind <= EVEN ? 'Сейчас не хуже совета.' : 'Совет выгоднее, но попробовать можно.'}`;

// ── Почему не другое ──

const NAMES: Readonly<Record<string, string>> = {
  sign: 'подпись', force: 'выезд', meeting: 'собрание', raid: 'самовывоз', move: 'переселение',
  folder: 'папка в отчёт', door: 'сейф', complaint: 'кляуза', send: 'пересылка',
  note: 'переселение под расписку', repay: 'подпись по расписке',
};
const nameFor = (move: Move): string => (move.kind === 'play' ? `приказ ${named(move.order)}` : NAMES[move.kind === 'move' && move.note ? 'note' : move.kind]!);

// Сколько действий возьмёт совет: приказ — ни одного, кроме «Конфет», но следом — ход, ради которого он.
const spends = (g: Game, { move, next }: Pick<Choice, 'move' | 'next'>): number =>
  (move.kind === 'play' ? (move.order === 'candy' ? specialCost(g, 'move') : 0) + (next ? spends(g, { move: next }) : 0) : move.kind === 'sign' ? 1 : specialCost(g, move.kind as Special));
const same = (a: Move, b: Move): boolean => a.kind === b.kind && (a.kind !== 'play' || b.kind !== 'play' || a.order === b.order);

function insteadWords(g: Game, best: Choice, { move, parts, worth }: Choice): string {
  const left = g.turn!.actions - spends(g, best), free = (one: Move): boolean => one.kind === 'play' && one.order !== 'candy' && one.order !== 'backdate';
  const loses = -(parts.find(({ why }) => why === 'pennant')?.amount ?? 0);
  const rest = best.move.kind === 'sign' ? restOfTurn(g, best.move) : null;
  const because = (): string => {
    // Приказ действий не отнимает: что бы ни было выгоднее, успеют и то и другое.
    if (free(best.move) && !best.next) return 'сначала приказ: действий он не отнимает, а там будет видно.';
    if (free(move)) return 'сначала совет: приказ действий не отнимает, его успеть можно и после.';
    // Обещанное — раньше всего: оно не выгоднее, а дороже, если его не сделать.
    if (best.move.kind === 'repay') return left > 0 ? 'сначала — обещанная подпись, а там будет видно.' : 'действие одно, и оно обещано соседу.';
    // Причина должна остаться верной и через подпись, когда до этого дойдёт черёд.
    if (rest?.moves.some((one) => same(one, move))) return 'сначала важнее подпись, а это — следом.';
    if (rest?.unknown && move.kind !== 'sign') return 'сначала важнее подпись, а там будет видно.'; // новый личный план ещё не вытянут
    if (rest?.pennant && loses > 0 && loses >= best.worth - worth) return 'тогда не будет вымпела — награды за ход из одних подписей.';
    if (move.kind === 'play' && move.order === 'backdate') return `второе особое — это ${signed(-g.rules.numbers.backdateFee)} к счёту, а совет даст больше.`;
    switch (move.kind) {
      case 'sign': return left > 0 ? `ещё успеете, после совета останется действий — ${left}.` : 'на одно действие это даст меньше.';
      case 'force': case 'meeting': case 'raid': return `${luck(g, betOf(move))}, а провал обойдётся дороже.`;
      case 'door': return best.move.kind === 'folder' ? 'он стоит действия, а папка в отчёт — даром.' : `даст ${signed(nextFolder(g))}, но стоит действия, и сейф могут вскрыть.`;
      case 'folder': return best.move.kind === 'door' ? 'там папка на виду, и ловить её легче.' : `даст ${signed(nextFolder(g))} в конце года, но её могут найти.`;
      case 'complaint': return `поймать выходит редко, а мимо — это ${points(-g.rules.numbers.complaintFee)}.`;
      default: return best.move.kind === 'sign' ? 'тоже можно, но подпись сейчас выгоднее.' : 'тоже можно, но такое действие за ход одно, а совет даст больше.';
    }
  };
  return `Почему не ${nameFor(move)}: ${because()}`;
}

// ── К чему идём ──

const grows = (ladder: readonly number[], had: number): string => (stepGain(ladder, had + 1) > stepGain(ladder, had) ? ', дальше — больше' : '');

function goalWords(g: Game, best: Move): string {
  const me = district(g, seatOf(g)), { ladders, numbers } = g.rules, papers = me.folders + me.safe;
  const paths = [
    { id: 'paper', has: ladderTotal(ladders.pennants, me.streak) + (me.streak ? 1 : 0) },
    { id: 'deals', has: ladderTotal(ladders.contracts, me.contracts) },
    { id: 'folders', has: ladderTotal(ladders.folders, papers) },
    { id: 'records', has: me.forced * numbers.forceBonus },
  ];
  // Совет сам шаг по одному из путей — о нём и речь; иначе — о том, где набрано больше.
  const top = paths.reduce((a, b) => (b.has > a.has ? b : a));
  const leads: Partial<Record<Move['kind'], string>> = { move: 'deals', folder: 'folders', door: 'folders', force: 'records' };
  const path = (best.kind === 'play' && best.order === 'candy' ? 'deals' : leads[best.kind]) ?? (top.has ? top.id : null);
  switch (path) {
    case 'paper':
      return `К чему идём: вымпелы за ходы из одних подписей. Таких ходов подряд — ${me.streak}, следующий даст ${points(pennantNow(g))}.`;
    case 'deals':
      return `К чему идём: договоры с соседями. ${me.contracts ? `Их у вас ${me.contracts}, следующий` : 'Первый'} в конце года даст ${signed(stepGain(ladders.contracts, me.contracts))}${grows(ladders.contracts, me.contracts)}.`;
    case 'folders':
      return isLast(g) && papers ? `К чему идём: приписки. Папок у вас ${papers}, в конце года это ${points(ladderTotal(ladders.folders, papers))}.`
        : `К чему идём: приписки. ${papers ? `Папок у вас ${papers}, следующая` : 'Первая папка'} в конце года даст ${signed(nextFolder(g))}${grows(ladders.folders, papers)}.`;
    case 'records':
      return `К чему идём: рекорды — удачные выезды. Каждый даёт ${signed(numbers.forceBonus)} сверх цены дела.`;
    default:
      return 'К чему идём: набрать за год больше баллов, чем соседи. Каждый уехавший зверь — это баллы.';
  }
}

// ── Ходит он сам ──

// Смотрят — советчик говорит о себе: игрока он ничего сделать не просит.
const HIS: Readonly<Record<string, string>> = {
  Подпишите: 'Подписывает', Рискните: 'Рискует', Проведите: 'Проводит', Переселите: 'Переселяет', Перешлите: 'Пересылает', Положите: 'Кладёт',
  Спрячьте: 'Прячет', Пожалуйтесь: 'Жалуется', Закончите: 'Заканчивает', Откажитесь: 'Отказывается', Отбейтесь: 'Отбивается', Доплатите: 'Доплачивает',
  Примите: 'Принимает', Откажите: 'Отказывает', Попросите: 'Просит', успеете: 'успеет', Соберёте: 'Соберёт', закроете: 'закроет', займётесь: 'займётся',
  поставите: 'поставит', Возьмите: 'Берёт', Сыграйте: 'Играет',
};
export const hisWords = (words: string): string => words.replace(/[А-ЯЁа-яё]+/g, (word) => HIS[word] ?? word);

// ── Всё вместе ──

const RULES: Partial<Record<Move['kind'], string>> = {
  end: 'turn', force: 'die', meeting: 'die', raid: 'die', risk: 'die', seal: 'die', folder: 'paths', door: 'paths', complaint: 'paths', repay: 'notes',
};

export function adviceText(g: Game, advice: Advice): AdviceText {
  const { move } = advice, turn = g.ask!.kind === 'turn' ? g.turn : null;
  const fresh = turn && !turn.signed && !turn.specials.length && !turn.refused && !turn.played;
  const promises = isNoted(g) || orderOf(g) === 'trip' || move.kind === 'move' && move.note || move.kind === 'play' && move.order === 'trip';
  return {
    what: whatWords(g, move, advice.next),
    why: whyWords(g, advice),
    goal: fresh ? goalWords(g, move) : null,
    untried: advice.untried && untriedWords(g, advice.untried),
    // О том же действии — один раз: «ещё не пробовали» уже назвало его.
    instead: advice.instead && move.kind !== 'end' && advice.instead.move.kind !== advice.untried?.move.kind ? insteadWords(g, advice, advice.instead) : null,
    rules: g.ask!.kind === 'auditSeal' ? 'paths' : promises ? 'notes' : RULES[move.kind] ?? 'actions',
  };
}

// ── После броска ──

// Почему вышло так: последний мой бросок по журналу. Проверку отчёта бросает не жалобщик —
// о ней своё.
export function rollReason(g: Game, seat: number): { what: string; why: string } | null {
  let at = g.log.length - 1;
  for (let e = g.log[at]; e; e = g.log[--at]) if ((e.kind === 'roll' && e.seat === seat) || (e.kind === 'audit' && e.by === seat)) break;
  const e = g.log[at], after = g.log.slice(at);
  if (e?.kind === 'audit') {
    const caught = after.some((x) => x.kind === 'auditResult' && x.seat === e.seat && x.caught);
    return { what: caught ? 'Почему поймали' : 'Почему не поймали', why: 'К кубику прибавляют папки сверх первой: чем толще отчёт, тем легче поймать. Сорвать проверку можно печатью.' };
  }
  if (e?.kind !== 'roll') return null;
  const { die, bonus, what } = e, need = rollFrom(g, what), chance = TIMES(Math.round(rollChance(g, what, bonus, 0) * DIE_FACES));
  const won = after.some((x) => x.kind === 'rollResult' && x.seat === seat && x.success);
  const paid = after.reduce((sum, x) => (x.kind === 'seals' && x.seat === seat && x.why === 'roll' ? sum - x.amount : sum), 0);
  if (die === 1) return { what: 'Почему сорвалось', why: `Чистая 1 — провал всегда, даже с подписями и печатью. Удача была в ${chance}.` };
  const made = [`кубик ${die}`, ...(bonus ? [`подписи ${signed(bonus)}`] : []), ...(paid ? [`печать ${signed(paid)}`] : [])].join(', ');
  const sum = `Нужно было ${need}, вышло ${die + bonus + paid}${bonus || paid ? `: ${made}` : ''}.`;
  return won ? { what: 'Почему вышло', why: sum } : { what: 'Почему сорвалось', why: `${sum} Удача была в ${chance}: так бывает.` };
}
