// Советчик словами: что сделать, почему, чего ещё не пробовали и к чему идём. Экрана здесь
// нет. Что советовать, решают правила (src/rules/advice.ts); числа фразы — их же числа, а о
// чём сказать, выбирает самое большое слагаемое оценки. Читает новичок, который правил не
// помнит: слова игры — только вместе с тем, что они значат.

import { HABITS } from '../data/habits.ts';
import { TABLES } from '../data/tables.ts';
import type { Advice, Choice } from '../rules/advice.ts';
import { costsSeal, restOfTurn, signsLeft } from '../rules/advice.ts';
import type { Reason } from '../rules/bots.ts';
import { auditLoss, auditOdds, rollBonus, rollChance, rollFrom } from '../rules/game.ts';
import { ladderTotal, stepGain } from '../rules/ladder.ts';
import { extraFee, raidCases, specialCost } from '../rules/moves.ts';
import { DIE_FACES } from '../rules/random.ts';
import {
  caseValue, district, findCase, isLast, isThick, isVetoed, jubileeValue, moveValue, raidValue, signsToGo, workplaces,
} from '../rules/state.ts';
import type { Bet, Case, Game, Move, RollFor, Special } from '../rules/types.ts';
import { safeView } from '../rules/view.ts';
import { caseText, chief, plural, points, signed } from './words.ts';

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
// Дело своё, из зоны — или того, кому должны подпись.
const caseOf = (g: Game, id: number): Case =>
  (findCase(g, seatOf(g), id) ?? findCase(g, district(g, seatOf(g)).owes!.to, id))!.case;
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
// Просят приказом: условия другие, и прежние слова о них неправда.
const isOrdered = (g: Game): boolean => g.ask!.kind === 'consent' && g.ask!.order !== undefined;
// Сколько обещанных подписей это место уже поставило. Больше о слове соседа советчик не знает.
const kept = (g: Game, seat: number): number => g.log.filter((e) => e.kind === 'repaid' && e.seat === seat).length;

// ── Что ──

export function whatWords(g: Game, move: Move): string {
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
      if (isOrdered(g)) return '';          // о приказах — позже, как и ниже
      return move.answer === 'accept' ? `Примите зверя${isNoted(g) ? ' под расписку' : ''}` : move.answer === 'fee' ? 'Примите, но за печать' : 'Откажите соседу';
    case 'repay':
      return `Подпишите по расписке: ${nameOf(g, move.case)}, сосед ${chief(district(g, seatOf(g)).owes!.to, g)}`;
    case 'take':                            // слова о приказах — вместе с советами о них
    case 'play':
      return '';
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
  const { hostGain, suitFee, suitGain } = g.rules.numbers, mine = signed(hostGain), paid = kept(g, from);
  const word = paid ? `Обещанных подписей от него уже ${paid}` : 'Слово его не проверено';
  if (answer === 'accept') return `Вам ${mine} сейчас, а в следующий ход — подпись соседа на вашем деле. ${word}: обманет — вам ещё ${signed(suitGain)}, ему ${signed(-suitFee)}.`;
  return answer === 'fee' ? `Печать сейчас надёжнее подписи потом. ${word}. Вам ${mine} и печать; откажется — пропадёт лишь этот ${mine}.`
    : `Соседу сразу ${theirs} и договор, а вам ${mine} и обещание подписи. ${word}. Отказ стоит вам только этого ${mine}.`;
}

function whyAnswer(g: Game, move: Turn<'risk' | 'seal' | 'consent'>): string {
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
      if (isOrdered(g)) return '';
      const c = findCase(g, ask.from, ask.case)!.case, theirs = signed(moveValue(g, c, ask.note) - extraFee(g)), mine = signed(n.hostGain);
      if (ask.note && move.kind === 'consent') return whyNoted(g, move.answer, ask.from, theirs);
      if (move.kind === 'consent' && move.answer === 'accept') return `Вам ${points(n.hostGain)} даром: у вас зверь законен, дела на него не заведут. Соседу ${theirs} и договор.`;
      const much = isThick(g, c) ? `Вам ${mine}, а соседу сразу ${theirs} и договор.` : `Вам ${mine}, а у соседа это уже договор № ${district(g, ask.from).contracts + 1}.`;
      return move.kind === 'consent' && move.answer === 'fee' ? `${much} Попросите за это печать. Откажется — вы лишь не получите ${mine}.`
        : `${much} Печати за это у него нет, а даром помогать сопернику незачем.`;
    }
    case 'turn':
    case 'take':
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
    case 'take': case 'play': return '';
    default: return whyAnswer(g, move);
  }
}

// ── Чего ещё не пробовали ──

function trialWords(g: Game, move: Move): string {
  switch (move.kind) {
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
  `Ещё не пробовали ${trialWords(g, choice.move)} ${choice.behind <= EVEN ? 'Сейчас не хуже совета.' : 'Совет выгоднее, но попробовать можно.'}`;

// ── Почему не другое ──

const NAMES: Readonly<Record<string, string>> = {
  sign: 'подпись', force: 'выезд', meeting: 'собрание', raid: 'самовывоз', move: 'переселение',
  folder: 'папка в отчёт', door: 'сейф', complaint: 'кляуза', send: 'пересылка',
  note: 'переселение под расписку', repay: 'подпись по расписке',
};

function insteadWords(g: Game, best: Choice, { move, parts, worth }: Choice): string {
  const { actions } = g.turn!, spent = best.move.kind === 'sign' ? 1 : specialCost(g, best.move.kind as Special), left = actions - spent;
  const loses = -(parts.find(({ why }) => why === 'pennant')?.amount ?? 0);
  const rest = best.move.kind === 'sign' ? restOfTurn(g, best.move) : null;
  const because = (): string => {
    // Обещанное — раньше всего: оно не выгоднее, а дороже, если его не сделать.
    if (best.move.kind === 'repay') return left > 0 ? 'сначала — обещанная подпись, а там будет видно.' : 'действие одно, и оно обещано соседу.';
    // Причина должна остаться верной и через подпись, когда до этого дойдёт черёд.
    if (rest?.moves.some(({ kind }) => kind === move.kind)) return 'сначала важнее подпись, а это — следом.';
    if (rest?.unknown && move.kind !== 'sign') return 'сначала важнее подпись, а там будет видно.'; // новый личный план ещё не вытянут
    if (rest?.pennant && loses > 0 && loses >= best.worth - worth) return 'тогда не будет вымпела — награды за ход из одних подписей.';
    switch (move.kind) {
      case 'sign': return left > 0 ? `ещё успеете, после совета останется действий — ${left}.` : 'на одно действие это даст меньше.';
      case 'force': case 'meeting': case 'raid': return `${luck(g, betOf(move))}, а провал обойдётся дороже.`;
      case 'door': return best.move.kind === 'folder' ? 'он стоит действия, а папка в отчёт — даром.' : `даст ${signed(nextFolder(g))}, но стоит действия, и сейф могут вскрыть.`;
      case 'folder': return best.move.kind === 'door' ? 'там папка на виду, и ловить её легче.' : `даст ${signed(nextFolder(g))} в конце года, но её могут найти.`;
      case 'complaint': return `поймать выходит редко, а мимо — это ${points(-g.rules.numbers.complaintFee)}.`;
      default: return best.move.kind === 'sign' ? 'тоже можно, но подпись сейчас выгоднее.' : 'тоже можно, но такое действие за ход одно, а совет даст больше.';
    }
  };
  return `Почему не ${NAMES[move.kind === 'move' && move.note ? 'note' : move.kind]}: ${because()}`;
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
  const path = leads[best.kind] ?? (top.has ? top.id : null);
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
  поставите: 'поставит',
};
export const hisWords = (words: string): string => words.replace(/[А-ЯЁа-яё]+/g, (word) => HIS[word] ?? word);

// ── Всё вместе ──

const RULES: Partial<Record<Move['kind'], string>> = {
  end: 'turn', force: 'die', meeting: 'die', raid: 'die', risk: 'die', seal: 'die', folder: 'paths', door: 'paths', complaint: 'paths', repay: 'notes',
};

export function adviceText(g: Game, advice: Advice): AdviceText {
  const { move } = advice, turn = g.ask!.kind === 'turn' ? g.turn : null;
  const fresh = turn && !turn.signed && !turn.specials.length && !turn.refused;
  return {
    what: whatWords(g, move),
    why: whyWords(g, advice),
    goal: fresh ? goalWords(g, move) : null,
    untried: advice.untried && untriedWords(g, advice.untried),
    // О том же действии — один раз: «ещё не пробовали» уже назвало его.
    instead: advice.instead && move.kind !== 'end' && advice.instead.move.kind !== advice.untried?.move.kind ? insteadWords(g, advice, advice.instead) : null,
    rules: g.ask!.kind === 'auditSeal' ? 'paths' : isNoted(g) || move.kind === 'move' && move.note ? 'notes' : RULES[move.kind] ?? 'actions',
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
