// Приказы словами и числами: что будет — до согласия, что вышло — после, и сколько стоит второе
// особое по «Задним числом». Экрана здесь нет; можно ли и почём — у правил, случившееся — из журнала.

import { COURT } from '../data/court.ts';
import { ORDERS, type OrderCard, type OrderKind } from '../data/orders.ts';
import { ME } from '../party.ts';
import { extraFee, specialsLeft, whyNot } from '../rules/moves.ts';
import { certified, ownerOf } from '../rules/orders.ts';
import { caseValue, district, isVetoed, jubileeValue, signsToGo, withoutExtra } from '../rules/state.ts';
import type { Case, Game, LogEntry, Numbers } from '../rules/types.ts';
import { handView } from '../rules/view.ts';
import type { Entry } from './log.ts';
import type { Term } from './outcome.ts';
import { planBonus, refusedWords } from './offers.ts';
import { caseText, chief, plural, points, signed, signsWords } from './words.ts';

export const cardOf = (kind: OrderKind): OrderCard => ORDERS.find((card) => card.kind === kind)!;
export const named = (kind: OrderKind): string => `«${cardOf(kind).title}»`;
// Правило целиком: его читают, когда приказ играют.
export const fullRule = (kind: OrderKind, n: Numbers): string => (cardOf(kind).play ?? cardOf(kind).rule)(n);

const nameOf = (g: Game, c: Case): string => caseText(g, c).name;
export const openCase = (g: Game, id: number): Case | null =>
  g.districts.flatMap(({ open }) => open).find((c) => c.id === id) ?? null;

// ── «Задним числом»: второе особое ──

const BACKDATE = named('backdate');

// Приказ сыгран, а второе особое ещё впереди.
export function extraWords(g: Game): string | null {
  const { turn } = g;
  if (turn?.seat !== ME || turn.played !== 'backdate' || specialsLeft(g, turn) < 1) return null;
  return `ещё одно особое, ${points(-g.rules.numbers.backdateFee)}${extraFee(g) ? '' : ' за второе'}`;
}

// Строка в окне особого действия: сколько их бывает и что стоит это.
export function specialsLine(g: Game): string {
  const fee = extraFee(g);
  if (fee) return `Второе особое по приказу ${BACKDATE}: ${points(-fee)}, уже вычтены.`;
  return g.turn?.played === 'backdate' ? `Особых действий в этом ходу — два: приказ ${BACKDATE}.` : 'Особое действие — одно за ход.';
}

// Цена — отдельным слагаемым: с ним обещанное сходится со счётом.
export const feeTerm = (fee: number): Term[] => (fee ? [{ label: `Приказ ${BACKDATE}`, amount: -fee }] : []);
export const feeLoss = (fee: number): string[] => (fee ? [`Приказ ${BACKDATE}: ${points(-fee)}`] : []);

// Сколько уже списано за действие, чья запись в журнале — at: цена стоит прямо перед ней.
export function feePaid(log: readonly LogEntry[], at: number): number {
  const e = log[at - 1];
  return e?.kind === 'points' && e.seat === ME && e.why === 'order' ? -e.amount : 0;
}

// ── «Справка о справке» ──

// Дела, на которые «Справку» можно выдать: они и светятся.
export const certifiable = (g: Game): number[] => g.districts.flatMap(({ open }) => open)
  .filter((c) => whyNotCertified(g, c.id) === null).map((c) => c.id);

export function whyNotCertified(g: Game, id: number): string | null {
  if (!openCase(g, id)) return 'дела в зоне ничьи: «Справку» пишут на дело участка';
  return whyNot(g, { kind: 'play', order: 'certificate', case: id });
}

export interface Certificate { name: string; now: Case; line: string }

export function certificate(g: Game, id: number): Certificate {
  const was = openCase(g, id)!, own = ownerOf(g, id) === ME, now = certified(g.rules.numbers, was, own);
  const worth = (c: Case): string => signed(caseValue(g, c) + jubileeValue(g, c)), signs = `${signsWords(was)} → ${signsWords(now)}`;
  return { name: nameOf(g, was), now, line: own ? `Подписей: ${signs}. За дело: ${worth(was)} → ${worth(now)}` : `Нужна ещё подпись: ${signs}. Баллы прежние: ${worth(now)}` };
}

// ── «Утратило силу» ──

export interface VoidOffer { from: number | null; label: string; note: string }

// Что можно снять; пусто — нечего, и вместо этого будет печать.
export function voidOffers(g: Game): VoidOffer[] {
  const veto = COURT.filter((card) => isVetoed(g, ME, card.veto)).map((card) => `«${card.title}»`);
  return [
    ...(veto.length ? [{ from: null, label: 'Снять вето', note: veto.join(', ') }] : []),
    ...district(g, ME).open.filter((c) => c.extra).map((c): VoidOffer => {
      const plain = withoutExtra(c), gain = caseValue(g, c) + jubileeValue(g, c) + planBonus(g, c);
      return { from: c.id, label: 'Снять лишнюю подпись',
        note: `${nameOf(g, c)}: ${signsToGo(plain) ? `подписей станет ${signsWords(plain)}` : `подписи собраны, дело закроется — ${signed(gain)}`}` };
    }),
  ];
}

export const NOTHING_TO_VOID = 'Снимать нечего: будет печать';
export const sealRoom = (g: Game): string => {
  const { seals } = district(g, ME), { maxSeals, voidSeals } = g.rules.numbers;
  return seals < maxSeals ? `Печатей было ${seals}, станет ${Math.min(maxSeals, seals + voidSeals)}` : `Печатей у вас ${seals}, больше не хранят: эта пропадёт`;
};

// Дело, которое закрыл сам приказ: снята лишняя подпись, а остальные были собраны, или последнюю
// поставил сосед по «Командировке» — её запись стоит между приказом и закрытием.
export function closedByOrder(entries: readonly LogEntry[]): Entry<'closed'> | null {
  const at = entries.findIndex((e) => e.kind === 'played' && (e.order === 'void' || e.order === 'trip')), e = entries[at];
  if (e?.kind !== 'played') return null;
  const next = entries[at + (e.order === 'trip' ? 2 : 1)];
  return next?.kind === 'closed' && next.case.id === e.case ? next : null;
}

// ── «Выемка» ──

const shutWords = (n: number): string => `${n} ${plural(n, 'закрытый приказ', 'закрытых приказа', 'закрытых приказов')}`;

export interface SeizeOffer { target: number; label: string; note: string }
export const seizeOffers = (g: Game): SeizeOffer[] => g.districts.flatMap((_, target) =>
  (whyNot(g, { kind: 'play', order: 'seize', target }) ? []
    : [{ target, label: 'Изъять', note: `${chief(target, g)}: ${shutWords(handView(g, ME, target).closed)}` }]));

// ── Сыграно ──

// Что сказать в нижней строке, когда приказ сыграл я; баллы закрытого дела — points.
export function playedWords(g: Game, added: readonly LogEntry[], gain: number): string {
  const refused = refusedWords(added);      // просьбе отказали — приказ не сыгран
  if (refused) return refused;
  const e = added.find((one): one is Entry<'played'> => one.kind === 'played')!, closed = closedByOrder(added);
  const seized = added.find((one): one is Entry<'seized'> => one.kind === 'seized');
  switch (e.order) {
    case 'backdate':
      return `${BACKDATE}: ${extraWords(g)}. `;
    case 'certificate': {
      const c = openCase(g, e.case!)!;
      return e.to === ME ? `Дело толще: ${nameOf(g, c)}, подписей ${signsWords(c)}. ` : `${nameOf(g, c)}: нужна ещё подпись. `;
    }
    case 'void': {
      if (closed) return `Подпись снята, дело закрыто: ${nameOf(g, closed.case)} ${signed(gain)}. `;
      if (e.case !== undefined) return 'Лишняя подпись снята. ';
      if (e.veto) return 'Вето снято. ';
      return added.some((one) => one.kind === 'seals') ? 'Снимать нечего: вам печать. ' : 'Снимать нечего, а печать хранить негде. ';
    }
    case 'seize':
      return `Изъят приказ ${named(seized!.order)}: теперь он у вас. `;
    case 'trip':
      return closed ? `Подпись соседа — последняя, дело закрыто: ${nameOf(g, closed.case)} ${signed(gain)}. ` : 'Сосед подписал ваше дело. ';
    default:
      return `Приказ ${named(e.order)} сыгран. `;
  }
}

// ── На карте ──

const ordersOf = (n: number): string => `${n} ${plural(n, 'приказ', 'приказа', 'приказов')}`;

// Метка у участка: сколько на руке и сколько из них закрытых. Какие закрытые — не здесь.
export function handWords(g: Game, seat: number): string {
  const { open, closed } = handView(g, ME, seat), all = open.length + closed;
  return `На руке — ${ordersOf(all)}${closed ? all === 1 ? ', закрытый' : `, из них закрытых — ${closed}` : ', все взяты с Доски'}.`;
}
