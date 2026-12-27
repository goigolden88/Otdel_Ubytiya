// Договор словами и числами: что ответит сосед, что получат оба, чем мешает пересылка.
// Экрана здесь нет: можно ли — у правил, попросит ли бот печать — у самого бота.

import { HABITS } from '../data/habits.ts';
import { isHuman, ME, type Party } from '../party.ts';
import { asksFee } from '../rules/bots.ts';
import { stepGain } from '../rules/ladder.ts';
import { VETOED, whyNot } from '../rules/moves.ts';
import { district, isLawful, isSmezhnik, isThick, moveValue, neighbours } from '../rules/state.ts';
import type { Case, Game } from '../rules/types.ts';
import { plural, points } from './words.ts';

export interface Offer {
  to: number;
  here: string;                             // законен ли там зверь
  lines: string[];                          // что ответит сосед или чем ему это мешает
  fee: boolean;                             // нажатие отдаёт печать
  why: string | null;                       // почему нельзя
}

function status(g: Game, c: Case, to: number): string {
  const banned = c.habits.filter((h) => district(g, to).bans.includes(h));
  return banned.length ? `Там «лишний»: ${banned.map((h) => HABITS[h].short).join(', ')}` : 'Там законен';
}

// ── Переселить ──

export const NO_SEAL = 'нужна печать, а её нет', UNLAWFUL_THERE = 'зверь и там «лишний»', ALREADY_HOSTED = 'в этом квартале уже принял';

function whyNotMove(g: Game, c: Case, to: number, fee: boolean): string | null {
  const why = whyNot(g, { kind: 'move', case: c.id, to });
  if (why === VETOED) return why;
  if (!isLawful(district(g, to), c)) return UNLAWFUL_THERE;
  if (district(g, to).hosted >= g.rules.numbers.hostPerQuarter) return ALREADY_HOSTED;
  if (fee && district(g, ME).seals < 1) return NO_SEAL;
  return why;
}

export function moveOffers(party: Party, c: Case): Offer[] {
  const g = party.game, { contracts } = district(g, ME);
  const gives = `участку ${points(g.rules.numbers.hostGain)}`;
  return neighbours(g, ME).map((to) => {
    const human = isHuman(party, to), fee = !human && asksFee(g, ME, to, c);
    const why = whyNotMove(g, c, to, fee);
    const answer = human ? `Может попросить печать; ${gives}`
      : isSmezhnik(g, to) ? 'Примет за печать: автомат, баллы ему ни к чему'
      : !fee ? `Примет: ${gives}`
      : `Примет за печать: ${isThick(g, c) ? 'дело толстое' : `у вас уже ${contracts} ${plural(contracts, 'договор', 'договора', 'договоров')}`}; ${gives}`;
    // Не хватает только печати — ответ соседа всё равно назван.
    return { to, here: status(g, c, to), lines: why === null || why === NO_SEAL ? [answer] : [], fee, why };
  });
}

// Что переселение даёт тому, кто просит: баллы сразу и ступень лестницы в отчёте.
export function moveTerms(g: Game, seat: number, c: Case): { now: number; contract: number; later: number } {
  const { contracts } = district(g, seat);
  return { now: moveValue(g, c), contract: contracts + 1, later: stepGain(g.rules.ladders.contracts, contracts) };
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
    return { to, here: status(g, c, to), lines: why ? [] : harm(g, to), fee: false, why };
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
