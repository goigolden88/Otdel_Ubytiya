// Что случилось между двумя кадрами партии — по порядку и по местам: кто сходил, что куда
// поехало. Берётся из журнала; о том, что за чужой дверью и какой приказ изъят, здесь нет ни
// слова. Рисует и двигает motion.ts.

import type { OrderKind } from '../../data/orders.ts';
import { certified } from '../../rules/orders.ts';
import { withoutExtra } from '../../rules/state.ts';
import type { Case, Game } from '../../rules/types.ts';

// Место на карте: участок или зона.
export type PlaceId = { readonly seat: number } | { readonly zone: number };

// actor — чей ход; null — начало квартала.
export type Step = { actor: number | null } & (
  | { kind: 'quarter' }
  | { kind: 'arrive'; seat: number; case: Case; at: PlaceId; settled: boolean }
  | { kind: 'sign'; case: Case; at: PlaceId; hand?: number } // hand — подпись соседа по «Командировке»: едет от его участка
  | { kind: 'leave'; case: Case; at: PlaceId }              // убыл: чемодан и рельсы
  | { kind: 'settle' | 'send'; case: Case; at: PlaceId; to: number }
  | { kind: 'refuse'; case: Case; at: PlaceId; to: number } // сосед отказал: сходил и вернулся
  | { kind: 'stamp'; seat: number; words: string }          // оттиск на участке
  | { kind: 'repay'; case: Case; at: PlaceId; seat: number; to: number } // подпись по расписке: дело — кредитора, листок снят
  | { kind: 'void' | 'suit'; seat: number; to: number }     // расписка seat у to погасла сама или порвана: иск
  | { kind: 'folder' | 'door' | 'flag' | 'ban' | 'opened'; seat: number }
  | { kind: 'complaint'; seat: number; to: number }
  // Сыгран приказ: spot — дело, к которому он движется, to — участок, где его действие
  | { kind: 'order'; order: OrderKind; seat: number; to: number; spot: Spot | null });

type Spot = { case: Case; at: PlaceId };

export function story(was: Game, now: Game): Step[] {
  const spots = new Map<number, Spot>(), out: Step[] = [];
  was.zones.forEach((list, zone) => { for (const c of list) spots.set(c.id, { case: c, at: { zone } }); });
  was.districts.forEach(({ open, residents }, seat) => { for (const c of [...open, ...residents]) spots.set(c.id, { case: c, at: { seat } }); });
  let actor = was.turn?.seat ?? null, opened = false; // начало квартала: дела приносит карта, а не чей-то ход
  let hand: number | null = null;           // чья рука поставит следующую подпись, если не того, кто ходит

  for (const e of now.log.slice(was.log.length)) {
    switch (e.kind) {
      case 'quarter':
        actor = null;
        opened = true;
        out.push({ actor, kind: 'quarter' });
        break;
      case 'turn':
        actor = e.seat;
        opened = false;
        // Дела хода открываются раньше записи о самом ходе.
        for (let i = out.length - 1, left = now.rules.numbers.casesPerTurn; left && i >= 0; i--, left--) {
          const step = out[i]!;
          if (step.kind !== 'arrive' || step.seat !== e.seat) break;
          step.actor = e.seat;
        }
        break;
      case 'drawn': {
        const at: PlaceId = e.zone === null ? { seat: e.seat } : { zone: e.zone };
        spots.set(e.case.id, { case: e.case, at });
        out.push({ actor: opened ? null : e.seat, seat: e.seat, kind: 'arrive', case: e.case, at, settled: e.settled });
        break;
      }
      case 'signed': {
        const spot = spots.get(e.case);
        if (!spot) break;
        spot.case = { ...spot.case, signs: e.signs };
        out.push({ actor, kind: 'sign', ...spot, ...(hand === null ? {} : { hand }) });
        hand = null;
        break;
      }
      case 'repaid': {
        const spot = spots.get(e.case);
        if (!spot) break;
        spot.case = { ...spot.case, signs: e.signs };
        out.push({ actor, kind: 'repay', ...spot, seat: e.seat, to: e.to });
        break;
      }
      case 'noteVoid':
      case 'sued':
        out.push({ actor, kind: e.kind === 'sued' ? 'suit' : 'void', seat: e.seat, to: e.to });
        break;
      case 'closed': {
        const spot = spots.get(e.case.id);
        spots.delete(e.case.id);
        if (spot && e.by !== 'move') out.push({ actor, kind: 'leave', ...spot });
        break;
      }
      case 'amnesty':
        for (const id of e.cases) {
          const spot = spots.get(id);
          if (spot) out.push({ actor, kind: 'leave', ...spot });
          spots.delete(id);
        }
        break;
      case 'moved':
      case 'sent': {
        const spot = spots.get(e.case);
        if (!spot) break;
        out.push({ actor, kind: e.kind === 'moved' ? 'settle' : 'send', ...spot, to: e.to });
        if (e.kind === 'sent') spots.set(e.case, { case: spot.case, at: { seat: e.to } });
        break;
      }
      case 'consent': {
        const spot = spots.get(e.case), no = e.answer === 'refuse' || e.answer === 'noDeal';
        // Просили только подписать: зверь никуда не ходил.
        if (no && e.order === 'trip') out.push({ actor, kind: 'stamp', seat: e.seat, words: 'отказ' });
        else if (spot && no) out.push({ actor, kind: 'refuse', ...spot, to: e.seat });
        break;
      }
      case 'court':
        // Дело проиграно — зверь остаётся жильцом: ехать некуда.
        out.push({ actor, kind: 'stamp', seat: e.seat, words: e.lost ? 'суд' : 'вето' });
        break;
      case 'raidFailed':
      case 'consequence':
        out.push({ actor, kind: 'stamp', seat: e.seat, words: 'срыв' });
        break;
      case 'auditResult':
        out.push({ actor, kind: 'stamp', seat: e.seat, words: e.caught ? 'поймали' : 'чисто' });
        break;
      case 'folder':
      case 'door':
        out.push({ actor, kind: e.kind, seat: e.seat });
        break;
      case 'safeOpened':
        out.push({ actor, kind: 'opened', seat: e.seat });
        break;
      case 'pennant':
        out.push({ actor, kind: 'flag', seat: e.seat });
        break;
      case 'redaction':
        out.push({ actor, kind: 'ban', seat: e.seat });
        break;
      case 'complaint':
        out.push({ actor, kind: 'complaint', seat: e.seat, to: e.target });
        break;
      case 'played': {
        if (e.order === 'trip') hand = e.to!; // просьбы видны подписью, которая следом, и переездом
        if (e.order === 'trip' || e.order === 'candy') break;
        const spot = e.case === undefined ? undefined : spots.get(e.case);
        if (spot && e.order === 'certificate') spot.case = certified(now.rules.numbers, spot.case, e.to === e.seat);
        if (spot && e.order === 'void') spot.case = withoutExtra(spot.case);
        out.push({ actor, kind: 'order', order: e.order, seat: e.seat, to: e.to ?? e.seat, spot: spot ? { ...spot } : null });
        break;
      }
    }
  }
  return out;
}

// «Дальше» пролистывает чужие ходы: остаётся последний — с него продолжать.
export function lastTurn(steps: readonly Step[]): Step[] {
  const actor = steps[steps.length - 1]?.actor;
  let from = steps.length;
  while (from > 0 && steps[from - 1]!.actor === actor) from--;
  return steps.slice(from);
}
