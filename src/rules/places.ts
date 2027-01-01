// Свойства мест (data/places.ts): что каждое место меняет в правилах. Ключа OPTIONS.places нет —
// все функции отвечают так, будто мест не различают.

import { AIRFIELD, GLADE, MARKET, PLACE_NUMBERS, SANATORIUM, STATION, type PlaceSet } from '../data/places.ts';
import { takeOrder } from './orders.ts';
import { candyValue, caseValue, changeSeals, district, gain, isLawful, isThick, moveValue, note, signsToGo } from './state.ts';
import type { Case, Game } from './types.ts';

// Это место, и у него свойство из этого набора.
const has = (g: Game, set: PlaceSet, zone: number | null, place: number): boolean => zone === place && g.rules.options.places === set;

// ── «Свои порядки» ──

export const placeForceBonus = (g: Game, zone: number | null): number => (has(g, 'customs', zone, STATION) ? PLACE_NUMBERS.stationBonus : 0);
export const takesThick = (g: Game, zone: number | null): boolean => has(g, 'customs', zone, MARKET);
export const fliesAnywhere = (g: Game, zone: number | null): boolean => has(g, 'customs', zone, AIRFIELD);

// Баллы за переселённое: с Поляны — целиком, как ни переселяй.
export const movedValue = (g: Game, c: Case, zone: number | null, terms: 'plain' | 'note' | 'candy'): number =>
  (has(g, 'customs', zone, GLADE) ? caseValue(g, c) : terms === 'candy' ? candyValue(g, c) : moveValue(g, c, terms === 'note'));

// Дело приезжает в место: в Санатории толстое худеет…
export const enterPlace = (g: Game, zone: number, c: Case): Case =>
  (has(g, 'customs', zone, SANATORIUM) && isThick(g, c) ? { ...c, slim: PLACE_NUMBERS.slimSigns } : c);
// …а уезжая, снова толстеет.
export function leavePlace(c: Case): Case {
  if (c.slim === undefined) return c;
  const { slim: _, ...plain } = c;
  return plain;
}

// ── «Гостинцы» ──

export const plansAll = (g: Game, zone: number | null): boolean => has(g, 'gifts', zone, SANATORIUM);

const canGiveOrder = (g: Game, seat: number): boolean =>
  g.rules.options.cards && district(g, seat).hand.length < g.rules.numbers.handLimit && g.inbox.length + g.discard.length > 0;

// Дело закрыто: чем место благодарит. Личный план Санатория считает close (game.ts).
export function giveGift(g: Game, seat: number, zone: number | null, c: Case): void {
  if (zone === null || g.rules.options.places !== 'gifts') return;
  const { giftSeals, giftActions, giftPoints } = PLACE_NUMBERS;
  const thanks = () => note(g, { kind: 'place', zone, seat, cases: [c.id] });
  switch (zone) {
    case STATION:
      if (district(g, seat).seals >= g.rules.numbers.maxSeals) return;
      thanks();
      return changeSeals(g, seat, giftSeals, 'place');
    case MARKET:
      if (g.turn?.seat !== seat) return;
      thanks();
      g.turn.actions += giftActions;
      return;
    case SANATORIUM: {
      const { plan } = district(g, seat);
      if (plan && !c.habits.includes(plan)) thanks();
      return;
    }
    case GLADE:
      thanks();
      return gain(g, seat, giftPoints, 'place');
    case AIRFIELD:
      if (!canGiveOrder(g, seat)) return;
      thanks();
      return takeOrder(g, seat, null);
  }
}

// Во что гостинец ценит бот: seal и action — его же цены печати и действия.
export function giftWorth(g: Game, seat: number, zone: number | null, c: Case, seal: number, action: number): number {
  if (zone === null || g.rules.options.places !== 'gifts') return 0;
  const { numbers } = g.rules, d = district(g, seat);
  switch (zone) {
    case STATION: return d.seals < numbers.maxSeals ? seal : 0;
    case MARKET: return action * 0.8;        // действие ещё надо на что-то потратить
    case SANATORIUM: return d.plan && !c.habits.includes(d.plan) ? numbers.planGain / numbers.planCases : 0;
    case GLADE: return PLACE_NUMBERS.giftPoints;
    case AIRFIELD: return canGiveOrder(g, seat) ? 0.6 : 0;
    default: return 0;
  }
}

// ── «Живут сами» ──

const trainIn = (quarter: number): boolean => quarter % PLACE_NUMBERS.trainEvery === 0;

// Начало квартала, со второго: до карты события. arrive — новое дело из колоды.
export function wakePlaces(g: Game, arrive: () => Case): void {
  if (g.rules.options.places !== 'alive' || g.quarter < 2) return;
  const tell = (zone: number, cases: readonly Case[], seat: number | null = null) => note(g, { kind: 'place', zone, seat, cases: cases.map(({ id }) => id) });
  g.zones.forEach((list, zone) => {
    switch (zone) {
      case STATION:
        if (!trainIn(g.quarter) || !list.length) return;
        tell(zone, list);
        g.zones[zone] = [];
        return;
      case GLADE: {
        if (list.length >= g.rules.numbers.zoneCapacity) return;
        const c = arrive();
        list.push(c);
        note(g, { kind: 'dealt', case: c, seat: null, zone });
        return tell(zone, [c]);
      }
      case SANATORIUM: {
        const cured = list.filter((c) => signsToGo(c) > 1);
        if (!cured.length) return;
        g.zones[zone] = list.map((c) => (cured.includes(c) ? { ...c, signs: c.signs + 1 } : c));
        return tell(zone, cured);
      }
      case MARKET:
        if (!list.length) return;
        g.zones[zone] = list.map((c) => ({ ...c, dearer: (c.dearer ?? 0) + PLACE_NUMBERS.marketGrowth }));
        return tell(zone, list);
      case AIRFIELD: {
        const c = list.shift();
        if (!c) return;
        const seats = g.districts.slice(0, g.players), most = Math.max(...seats.map((d) => d.points));
        const to = seats.findIndex((d) => d.points === most), d = district(g, to);
        (isLawful(d, c) ? d.residents : d.open).push(c);
        return tell(zone, [c], to);
      }
    }
  });
}

// Дело не закрыть в этот ход: стоит ли начинать. Множитель к оценке бота.
export function patience(g: Game, zone: number | null, toGo: number): number {
  if (zone === null || g.rules.options.places !== 'alive') return 1;
  if (zone === STATION) return trainIn(g.quarter + 1) ? 0 : 1; // уедет сам, и подпись с ним
  if (zone === SANATORIUM) return toGo <= 2 ? 0 : 1;           // эту подпись поставят процедуры
  return 1;
}
