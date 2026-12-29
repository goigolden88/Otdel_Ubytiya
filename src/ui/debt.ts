// Долг по расписке словами и числами: кому и к какому сроку, что спросить в конце хода, чем
// кончился иск. Экрана здесь нет: срок и цена — у правил, случившееся — из журнала.

import { PENALTIES } from '../data/penalty.ts';
import { isMyTurn, ME } from '../party.ts';
import { actionsGiven } from '../rules/game.ts';
import { VETOED } from '../rules/moves.ts';
import { district, isLast } from '../rules/state.ts';
import type { Game, LogEntry } from '../rules/types.ts';
import { sum, type Entry } from './log.ts';
import type { Term } from './outcome.ts';
import { chief, count, dative, points, signed, until } from './words.ts';

export const BRANDED = 'Клеймо: расписок не берут, за переселение просят печать';

// ── Кому и когда ──

// Кому должен я; due — срок вышел: расписка дана раньше, и ход идёт мой.
export function debt(g: Game): { to: number; due: boolean } | null {
  const { owes } = district(g, ME);
  return owes && { to: owes.to, due: isMyTurn(g) && owes.quarter <= g.quarter };
}

// Чьё дело я могу подписать по расписке прямо сейчас.
export function payable(g: Game): number | null {
  const owed = debt(g);
  return owed && isMyTurn(g) && g.turn!.actions > 0 && district(g, owed.to).open.length ? owed.to : null;
}

// Кто кому приколол листок: на своём участке — должники, на чужом — только мой. О чужих
// долгах между собой карта молчит.
export const debtors = (g: Game, seat: number): number[] =>
  g.districts.flatMap(({ owes }, who) => (owes?.to === seat && (seat === ME || who === ME) ? [who] : []));

export const debtLine = (g: Game, to: number): string => `Должны подпись: ${chief(to, g)}`;

// На листе кредитора. Ход без единого действия срок переносит, поэтому «этот» он не назовёт.
export function debtWords(g: Game, seat: number): string | null {
  const owed = debt(g);
  if (owed?.to !== seat) return null;
  const now = owed.due && (actionsGiven(g) > 0 || isLast(g));
  return `Вы должны подпись, до конца ${now ? 'этого' : 'следующего'} хода`;
}

// Действие осталось одно, а подпись обещана: свою поставить можно, но знать, чем она станет, надо.
export function promised(g: Game): string | null {
  return debt(g)?.due && payable(g) !== null && g.turn!.actions === 1 ? 'Последнее действие: вы обещали его соседу' : null;
}

// ── Конец хода ──

// choice — подпись ещё можно поставить; нет — остаётся только закончить.
export interface EndQuestion { to: number; words: string; choice: boolean }

// О чём спросить до конца хода; null — срок впереди, долга нет или расписка погаснет сама.
export function endQuestion(g: Game): EndQuestion | null {
  const owed = debt(g), { suitFee, suitLastFee } = g.rules.numbers;
  if (!owed?.due || !district(g, owed.to).open.length) return null;
  const { to } = owed;
  if (!actionsGiven(g)) return isLast(g) ? null : { to, words: 'Срок переносится на следующий ход', choice: false };
  if (!g.turn!.actions) return { to, words: 'Действия кончились: обещанной подписи не будет', choice: false };
  const price = isLast(g) ? signed(-suitFee - suitLastFee) : `${signed(-suitFee)}, клеймо и «Взыскание»`;
  return { to, words: `${chief(to, g)} ждёт подпись. Не поставите: ${price}`, choice: true };
}

// ── Иск ──

// Баллы одного иска: записи о них — сразу за ним.
function took(entries: readonly LogEntry[], from: number, seat: number): number {
  const rest = entries.slice(from + 1), next = rest.findIndex((e) => e.kind === 'sued');
  return sum((next < 0 ? rest : rest.slice(0, next)).filter((e) => e.kind === 'points' && e.why === 'suit'), seat);
}

// Строка хода: обманули меня, а в последнем квартале, где карты нет, — и обманул я.
export function suitWords(g: Game, entries: readonly LogEntry[]): string {
  return entries.map((e, i) => {
    if (e.kind !== 'sued' || !(e.to === ME || e.seat === ME && e.card === null)) return '';
    const mine = e.seat === ME, rival = mine ? e.to : e.seat;
    const them = `${dative(rival, g)} ${signed(took(entries, i, rival))}`, me = `вам ${signed(took(entries, i, ME))}`;
    return `${chief(rival, g)}: ${mine ? `вашей подписи нет — ${me}, ${them}` : `подписи нет — ${them}, ${me}`}. `;
  }).join('');
}

export interface Penalty {
  what: string;
  card: { title: string; text: string };
  terms: Term[];                            // всё, что этот конец хода сделал с моим счётом
  changes: string[];
}

// Окно «Взыскание»: слова не сдержал я, и карта открыта. before — партия до конца хода.
export function penaltyOf(before: Game, g: Game): Penalty | null {
  const added = g.log.slice(before.log.length), at = added.findIndex((e) => e.kind === 'sued' && e.seat === ME);
  if (at < 0) return null;
  const { to, card } = added[at] as Entry<'sued'>;
  if (card === null) return null;
  // Дальше — новый квартал: о нём скажет его карта.
  const next = added.findIndex((e, i) => i > at && e.kind === 'quarter'), entries = next < 0 ? added : added.slice(0, next);
  const { title, text } = PENALTIES[card]!;
  let suits = 0;
  const terms = entries.flatMap((e): Term[] => (e.kind !== 'points' || e.seat !== ME ? []
    : [{ label: e.why === 'pennant' ? 'Вымпел за этот ход' : suits++ ? `«${title}»` : 'Иск: подписи нет', amount: e.amount }]));
  const seals = entries.reduce((all, e) => (e.kind === 'seals' && e.seat === ME && e.why === 'suit' ? all + e.amount : all), 0);
  return {
    what: `Вы обещали подпись и не поставили: ${chief(to, g)} подаёт иск.`,
    card: { title, text }, terms,
    changes: [
      ...(seals ? [`Печатей ${count(seals)}`] : []),
      ...(g.rules.penalty[card]!.kind === 'freeze' ? [`Ни выездов, ни сборов — ${until(before.quarter + g.rules.numbers.penaltyVetoQuarters, g.rules.quarters)}`] : []),
      `${chief(to, g)}: ${points(took(entries, at, to))}`,
      `${BRANDED} — до конца года`,
    ],
  };
}

// ── «Выездные заморожены» ──

export const FROZEN = 'выездные заморожены: взыскание за расписку';

// По какой квартал; null — не заморожены. Вето одно и то же, что и от суда, отличает его журнал.
export function frozenTill(g: Game, seat: number): number | null {
  let quarter = 0, till = 0;
  for (const e of g.log) {
    if (e.kind === 'quarter') quarter = e.quarter;
    else if (e.kind === 'sued' && e.seat === seat && e.card !== null && g.rules.penalty[e.card]!.kind === 'freeze') till = quarter + g.rules.numbers.penaltyVetoQuarters;
  }
  return till >= g.quarter ? till : null;
}

// Причина отказа в выезде и сборах — по имени.
export const vetoReason = (g: Game, why: string | null): string | null => (why === VETOED && frozenTill(g, ME) !== null ? FROZEN : why);
