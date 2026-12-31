// Договор словами и числами: что ответит сосед, что получат оба, чем мешает пересылка.
// Экрана здесь нет: можно ли — у правил, попросит ли бот печать — у самого бота.

import { FEE_FROM_CONTRACTS } from '../data/bots.ts';
import { HABITS } from '../data/habits.ts';
import { isHuman, ME, type Party } from '../party.ts';
import { asksFee } from '../rules/bots.ts';
import { stepGain } from '../rules/ladder.ts';
import { extraFee, NO_NOTE, VETOED, whyNot } from '../rules/moves.ts';
import { district, isLawful, isSmezhnik, isThick, moveValue, neighbours } from '../rules/state.ts';
import type { Case, Game } from '../rules/types.ts';
import { byGender, chief, plural, points } from './words.ts';

// Условие сделки: сколько баллов сразу, вместе с личным планом, и почему нельзя.
export interface Terms { gain: number; why: string | null }

export interface Offer {
  to: number;
  here: string;                             // законен ли там зверь
  lines: string[];                          // что ответит сосед или чем ему это мешает
  fee: boolean;                             // обычное условие — за печать
  usual: Terms;
  note: Terms | null;                       // под расписку; null — здесь их не бывает
  why: string | null;                       // почему нельзя ни на каком условии
}

function status(g: Game, c: Case, to: number): string {
  const banned = c.habits.filter((h) => district(g, to).bans.includes(h));
  return banned.length ? `Там «лишний»: ${banned.map((h) => HABITS[h].short).join(', ')}` : 'Там законен';
}

// ── Переселить ──

export const NO_SEAL = 'нужна печать, а её нет', UNLAWFUL_THERE = 'зверь и там «лишний»';
// Сосед уже принимал: причина и слова на жетоне — в его роде.
export const hostedShort = (g: Game, to: number): string => `уже ${byGender(to, g, 'принял', 'приняла')}`;
export const alreadyHosted = (g: Game, to: number): string => `в этом квартале ${hostedShort(g, to)}`;

function whyNotMove(g: Game, c: Case, to: number, fee: boolean): string | null {
  const why = whyNot(g, { kind: 'move', case: c.id, to });
  if (why === VETOED) return why;
  if (!isLawful(district(g, to), c)) return UNLAWFUL_THERE;
  if (district(g, to).hosted >= g.rules.numbers.hostPerQuarter) return alreadyHosted(g, to);
  if (fee && district(g, ME).seals < 1) return NO_SEAL;
  return why;
}

// Почему нельзя под расписку: помеха всякому переселению — та же, что у обычного.
function whyNotNoted(g: Game, c: Case, to: number): string | null {
  const why = whyNotMove(g, c, to, false) ?? whyNot(g, { kind: 'move', case: c.id, to, note: true });
  switch (why) {
    case NO_NOTE.idle: return 'у соседа нет открытых дел';
    case NO_NOTE.owes: return `вы ещё должны: ${chief(district(g, ME).owes!.to, g)}`;
    case NO_NOTE.branded: return 'вам не верят: клеймо';
    case NO_NOTE.last: return 'последний квартал';
    default: return why;
  }
}

// За что бот возьмёт печать.
function feeFor(g: Game, c: Case): string {
  const { contracts } = district(g, ME);
  return isThick(g, c) ? 'дело толстое'
    : contracts >= FEE_FROM_CONTRACTS ? `у вас уже ${contracts} ${plural(contracts, 'договор', 'договора', 'договоров')}` : 'на вас клеймо';
}

export function moveOffers(party: Party, c: Case): Offer[] {
  const g = party.game, more = planBonus(g, c) - extraFee(g); // сверх цены: личный план и цена второго особого
  const gives = `участку ${points(g.rules.numbers.hostGain)}`;
  return neighbours(g, ME).map((to) => {
    const human = isHuman(party, to), automat = isSmezhnik(g, to), fee = !human && asksFee(g, ME, to, c);
    const usual: Terms = { gain: moveTerms(g, ME, c).now + more, why: whyNotMove(g, c, to, fee) };
    const note: Terms | null = g.rules.options.notes && !automat ? { gain: moveTerms(g, ME, c, true).now + more, why: whyNotNoted(g, c, to) } : null;
    const answer = human ? `Может попросить печать; ${gives}`
      : automat ? 'Примет за печать: автомат, баллы ему ни к чему'
      : !fee ? `Примет: ${gives}`
      : usual.why && note?.why === null ? `Возьмёт расписку вместо печати; ${gives}`
      : `Примет за печать: ${feeFor(g, c)}; ${gives}`;
    // Не хватает только печати — ответ соседа всё равно назван.
    return {
      to, here: status(g, c, to), lines: usual.why === null || usual.why === NO_SEAL ? [answer] : [], fee, usual, note,
      why: note?.why === null ? null : usual.why,
    };
  });
}

// Что переселение даёт тому, кто просит: баллы сразу и ступень лестницы в отчёте.
export function moveTerms(g: Game, seat: number, c: Case, noted = false): { now: number; contract: number; later: number } {
  const { contracts } = district(g, seat);
  return { now: moveValue(g, c, noted), contract: contracts + 1, later: stepGain(g.rules.ladders.contracts, contracts) };
}

// Условия словами для двух кнопок; расписок здесь не бывает — выбирать не из чего, список пуст.
export interface Condition extends Terms { note: boolean; label: string }
export const conditions = ({ usual, note, fee }: Offer): Condition[] => (note ? [
  { note: false, label: fee ? 'За печать' : 'Как обычно', gain: usual.gain, why: usual.why === NO_SEAL ? 'нет печати' : usual.why },
  { note: true, label: 'Под расписку', ...note },
] : []);
export const noteMeans = (g: Game, to: number): string => `Расписка: в следующий ход — ваша подпись на ${byGender(to, g, 'его', 'её')} деле`;

// Слово соседа — по тому, что видели все; о нраве (У-22) здесь не знают. Нарушить слово можно
// раз, дальше клеймо, поэтому все сдержанные — это и все сосчитанные; погасшая сама не в счёт.
export function neighbourWord(g: Game, seat: number): string {
  const { owes, branded } = district(g, seat);
  if (branded) return 'Клеймо: не держит';
  const kept = g.log.filter((e) => e.kind === 'repaid' && e.seat === seat).length;
  // Род — того, чьё слово, а не того, кому должны.
  const said = (he: string, she: string): string => byGender(seat, g, he, she);
  return [
    ...(kept ? [`${said('Держал', 'Держала')} слово: ${kept} из ${kept}`] : []),
    ...(owes ? [owes.to === ME ? `${said('Должен', 'Должна')} вам подпись` : `Ещё ${said('должен', 'должна')}: ${chief(owes.to, g)}`] : []),
  ].join('. ') || `Расписок не ${said('давал', 'давала')}: слово не проверено`;
}

// Закроется это дело — выполнится ли мой личный план и что прибавит.
export function planBonus(g: Game, c: Case): number {
  const { plan, planDone } = district(g, ME), { planCases, planGain } = g.rules.numbers;
  return plan && c.habits.includes(plan) && planDone + 1 >= planCases ? planGain : 0;
}

// ── Переслать по принадлежности ──

export function sendOffers(g: Game, c: Case): Offer[] {
  return neighbours(g, ME).map((to) => {
    const why = whyNot(g, { kind: 'send', case: c.id, to });
    return { to, here: status(g, c, to), lines: why ? [] : harm(g, to), fee: false, usual: { gain: 0 - extraFee(g), why }, note: null, why };
  });
}

function harm(g: Game, to: number): string[] {
  const { openCasesForPennant: limit, openCaseFee } = g.rules.numbers;
  const { open, streak } = district(g, to), after = open.length + 1;
  return [
    `Открытых дел там станет ${after}; не закроют до конца года — ${points(-openCaseFee)}`,
    after <= limit ? `Вымпелу это не мешает: открытых дел не больше ${limit}`
      : streak ? `Вымпелов подряд — ${streak}: серия прервётся, если к концу хода открытых дел больше ${limit}`
      : `Вымпела не будет, если к концу хода открытых дел больше ${limit}`,
  ];
}
