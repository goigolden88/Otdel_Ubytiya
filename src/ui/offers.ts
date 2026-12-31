// Договор словами и числами: что ответит сосед, что получат оба, чем мешает пересылка.
// Экрана здесь нет: можно ли — у правил, попросит ли бот печать — у самого бота.

import { FEE_FROM_CONTRACTS } from '../data/bots.ts';
import { HABITS } from '../data/habits.ts';
import { isHuman, ME, type Party } from '../party.ts';
import { asksFee } from '../rules/bots.ts';
import { stepGain } from '../rules/ladder.ts';
import { extraFee, NO_NOTE, VETOED, whyNot, whyNotSpecial } from '../rules/moves.ts';
import { whyNotPlay } from '../rules/orders.ts';
import { candyValue, caseValue, district, isLawful, isSmezhnik, isThick, jubileeValue, moveValue, neighbours, signsToGo, workplaces } from '../rules/state.ts';
import type { Case, Favour, Game, LogEntry } from '../rules/types.ts';
import { byGender, chief, plural, points, signed, signsWords } from './words.ts';

// Условие сделки: сколько баллов сразу, вместе с личным планом, и почему нельзя.
export interface Terms { gain: number; why: string | null }
// На каком условии просят принять зверя: обычно (даром или за печать), под расписку, с «Конфетами».
export type Way = 'usual' | 'note' | 'candy';

export interface Offer {
  to: number;
  here: string;                             // законен ли там зверь
  lines: string[];                          // что ответит сосед или чем ему это мешает
  fee: boolean;                             // обычное условие — за печать
  usual: Terms;
  note: Terms | null;                       // под расписку; null — здесь их не бывает
  candy: Terms | null;                      // с «Конфетами»; null — приказа нет или в этом ходу один уже был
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

// why — что сказали правила о таком переселении; причины, общие для всех условий, — короче.
function hostWords(g: Game, c: Case, to: number, why: string | null): string | null {
  if (why === VETOED) return why;
  if (!isLawful(district(g, to), c)) return UNLAWFUL_THERE;
  return district(g, to).hosted >= g.rules.numbers.hostPerQuarter ? alreadyHosted(g, to) : why;
}

function whyNotMove(g: Game, c: Case, to: number, fee: boolean): string | null {
  const rule = whyNot(g, { kind: 'move', case: c.id, to }), why = hostWords(g, c, to, rule);
  return why === rule && why !== VETOED && fee && district(g, ME).seals < 1 ? NO_SEAL : why;
}
const whyNotCandy = (g: Game, c: Case, to: number): string | null =>
  hostWords(g, c, to, whyNot(g, { kind: 'play', order: 'candy', case: c.id, to }));

// Почему нельзя под расписку: помеха всякому переселению — та же, что у обычного.
const whyNotNoted = (g: Game, c: Case, to: number): string | null =>
  noteWords(g, whyNotMove(g, c, to, false) ?? whyNot(g, { kind: 'move', case: c.id, to, note: true }));

function noteWords(g: Game, why: string | null): string | null {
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
    const note: Terms | null = g.rules.options.notes && !automat ? { gain: moveTerms(g, ME, c, 'note').now + more, why: whyNotNoted(g, c, to) } : null;
    const candy: Terms | null = canPlay(g, 'candy') ? { gain: moveTerms(g, ME, c, 'candy').now + more, why: whyNotCandy(g, c, to) } : null;
    const answer = human ? `Может попросить печать; ${gives}`
      : automat ? 'Примет за печать: автомат, баллы ему ни к чему'
      : !fee ? `Примет: ${gives}`
      : usual.why && note?.why === null ? `Возьмёт расписку вместо печати; ${gives}`
      : `Примет за печать: ${feeFor(g, c)}; ${gives}`;
    // Не хватает только печати — ответ соседа всё равно назван.
    return {
      to, here: status(g, c, to), lines: usual.why === null || usual.why === NO_SEAL ? [answer] : [], fee, usual, note, candy,
      why: note?.why === null || candy?.why === null ? null : usual.why,
    };
  });
}

// Что переселение даёт тому, кто просит: баллы сразу и ступень лестницы в отчёте.
export function moveTerms(g: Game, seat: number, c: Case, way: Way = 'usual'): { now: number; contract: number; later: number } {
  const { contracts } = district(g, seat);
  return { now: way === 'candy' ? candyValue(g, c) : moveValue(g, c, way === 'note'), contract: contracts + 1, later: stepGain(g.rules.ladders.contracts, contracts) };
}

// Условия словами для кнопок; условие одно — выбирать не из чего, список пуст.
export interface Condition extends Terms { way: Way; label: string }
export const conditions = ({ usual, note, candy, fee }: Offer): Condition[] => (note || candy ? [
  { way: 'usual', label: fee ? 'За печать' : 'Как обычно', gain: usual.gain, why: usual.why === NO_SEAL ? 'нет печати' : usual.why },
  ...(note ? [{ way: 'note', label: 'Под расписку', ...note } as const] : []),
  ...(candy ? [{ way: 'candy', label: 'С конфетами', ...candy } as const] : []),
] : []);
// Чего стоит каждое условие, кроме обычного, — из тех, что сейчас возможны.
export const wayMeans = (g: Game, { to, note, candy }: Offer): string[] => [
  ...(note?.why === null ? [`Расписка: ${signLater(g, to)}`] : []),
  ...(candy?.why === null ? [`С конфетами: ${signed(candy.gain)} вам, ${isSmezhnik(g, to) ? 'а печать не нужна и автомату' : `соседу печать не из ваших${keepsSeal(g, to) ? '' : ' — но запас полон, пропадёт'}`}`] : []),
];
const signLater = (g: Game, to: number): string => `в следующий ход — ваша подпись на ${byGender(to, g, 'его', 'её')} деле`;
export const keepsSeal = (g: Game, seat: number): boolean => district(g, seat).seals < g.rules.numbers.maxSeals;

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

// ── Просьбы приказом: «Коробка конфет» и «Командировка» ──

// Приказ на руке, и в этом ходу ни один ещё не сыгран.
export const canPlay = (g: Game, order: Favour): boolean =>
  !g.turn?.played && district(g, ME).hand.some((held) => held.order === order);

const whyNotTrip = (g: Game, id: number, to: number): string | null => noteWords(g, whyNot(g, { kind: 'play', order: 'trip', case: id, to }));

// Кого попросить подписать это дело: оба соседа, недоступный — с причиной.
export interface TripOffer { to: number; note: string; why: string | null }
export const tripOffers = (g: Game, id: number): TripOffer[] => neighbours(g, ME).map((to) => {
  const why = whyNotTrip(g, id, to);
  return { to, note: why ?? signLater(g, to), why };
});

// Что подпись соседа сделает с делом: сколько подписей станет, а последняя — сколько принесёт сразу.
export function tripTerms(g: Game, seat: number, c: Case): { after: Case; gain: number | null } {
  const after = { ...c, signs: c.signs + g.rules.numbers.tripSigns };
  return { after, gain: signsToGo(after) ? null : caseValue(g, c) + jubileeValue(g, c) + (seat === ME ? planBonus(g, c) : 0) };
}
export function tripWords(g: Game, c: Case): string {
  const { after, gain } = tripTerms(g, ME, c);
  return gain === null ? `Подпись соседа: было ${signsWords(c)}, станет ${signsWords(after)}` : `Подпись соседа — последняя: дело закроется, вам ${signed(gain)}`;
}

const whyNotAsk = (g: Game, order: Favour, c: Case, to: number): string | null =>
  (order === 'trip' ? whyNotTrip(g, c.id, to) : whyNotCandy(g, c, to));

// Почему об этом деле не попросить никого; null — есть кого.
export const whyNotCase = (g: Game, order: Favour, c: Case): string | null => joined(g, neighbours(g, ME).map((to) => [to, whyNotAsk(g, order, c, to)] as const));
// Дела, о которых просить можно: они и светятся.
export const askable = (g: Game, order: Favour): number[] =>
  workplaces(g, ME).flat().filter((c) => whyNotCase(g, order, c) === null).map((c) => c.id);

// Почему приказ-просьбу сейчас не сыграть ни с каким делом.
export function whyNotFavour(g: Game, order: Favour): string | null {
  const cases = workplaces(g, ME).flat(), [first] = neighbours(g, ME);
  // Сперва то, что закрывает просьбу на весь ход, потом — соседи и звери.
  const why = whyNotPlay(g, g.turn!, { kind: 'play', order, case: -1, to: first! }) ?? (order === 'candy' ? whyNotSpecial(g, g.turn!, 'move') : null);
  if (why) return why;
  if (!cases.length) return 'открытых дел нет: просить не о чем';
  return joined(g, neighbours(g, ME).map((to) => {
    const whys = cases.map((c) => whyNotAsk(g, order, c, to));
    // Зверь «лишний» — беда этого дела, прочее мешает всем.
    return [to, whys.includes(null) ? null : whys.find((one) => one !== UNLAWFUL_THERE) ?? 'ваши звери и там «лишние»'] as const;
  }));
}

// Мешает обоим одно и то же — сказано раз, разное — по имени.
function joined(g: Game, list: readonly (readonly [number, string | null])[]): string | null {
  if (list.some(([, why]) => why === null)) return null;
  return list.every(([, why]) => why === list[0]![1]) ? list[0]![1] : list.map(([to, why]) => `${chief(to, g)} — ${why}`).join('; ');
}

// Мне отказали: что с приказом; null — отказа не было.
export function refusedWords(added: readonly LogEntry[]): string | null {
  const no = added.find((e) => e.kind === 'consent' && e.from === ME && (e.answer === 'refuse' || e.answer === 'noDeal'));
  if (no?.kind !== 'consent') return null;
  return `Сосед отказал. ${no.order === 'trip' ? 'Командировка осталась у вас. ' : no.order === 'candy' ? 'Конфеты целы. ' : ''}`;
}

// ── Переслать по принадлежности ──

export function sendOffers(g: Game, c: Case): Offer[] {
  return neighbours(g, ME).map((to) => {
    const why = whyNot(g, { kind: 'send', case: c.id, to });
    return { to, here: status(g, c, to), lines: why ? [] : harm(g, to), fee: false, usual: { gain: 0 - extraFee(g), why }, note: null, candy: null, why };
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
