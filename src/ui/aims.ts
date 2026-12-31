// Ходы прямо с карты: что светится, когда на ней выбран зверь или место, и что сделает
// касание. Можно ли — у правил, что ответит сосед — у договора (offers.ts); рисует board.ts.

import { ME, isMyTurn, type Party } from '../party.ts';
import { legalMoves, specialsLeft, VETOED, whyNot, whyNotSpecial } from '../rules/moves.ts';
import { caseValue, isLawful, district, findCase, jubileeValue, neighbours, signsToGo, workplaces } from '../rules/state.ts';
import type { Case, Favour, Game } from '../rules/types.ts';
import type { ActIcon } from './map/pictures.ts';
import type { PlaceId } from './map/story.ts';
import { FROZEN, payable, vetoReason } from './debt.ts';
import { alreadyHosted, askable, hostedShort, moveOffers, NO_SEAL, planBonus, sendOffers, UNLAWFUL_THERE, type Offer } from './offers.ts';
import { certifiable } from './order-words.ts';
import { stakes, toMove } from './outcome.ts';
import { isAutomat, percent, signed } from './words.ts';

export interface Chosen { place: PlaceId | null; case: number | null }

// why — почему нельзя: место отмечено, касание называет причину. at — чей это жетон;
// note — что ответит сосед.
export interface Aim { id: string; at: PlaceId; icon: ActIcon; words: string; why: string | null; note?: string; run(): void }

export interface Aims {
  ready: boolean;                           // мой ход, и дела можно подписывать
  owes: number | null;                      // кредитор: его дела ждут моей подписи по расписке
  sign: Aim | null;                         // второе касание выбранного зверя
  seats: ReadonlyMap<number, Aim>;          // соседи: поселить или переслать — жетоном, не участком
  pointed: number | null;                   // на чей участок навели: его жетон крупнее
  station: Aim | null;                      // «Вокзал», первая зона: выехать
  chips: readonly Aim[];                    // жетоны ходов у выбранного места
  gather: { fit: readonly number[]; picked: readonly number[] } | null; // собрание: звери по выбору
  // Выбирают дело для приказа: ids — какие годятся; rivals — и дела соперников тоже («Справка»)
  target: { ids: readonly number[]; rivals: boolean } | null;
}
// Приказы, которым дело указывают на карте.
export type Pointing = 'certificate' | Favour;

// Все жетоны, которые стоят на карте.
export const pillsOf = ({ sign, seats, station, chips }: Aims): readonly Aim[] =>
  [...(sign ? [sign] : []), ...seats.values(), ...(station ? [station] : []), ...chips];

export interface AimDoes {
  sign(id: number): void;
  repay(id: number): void;
  deal(kind: 'move' | 'send', id: number, offer: Offer): void;
  force(id: number): void;
  meeting(place: PlaceId, fit: readonly Case[]): void;
  raid(zone: number): void;
  folder(): void;
  complaint(seat: number): void;
}

export const STATION = 0;                   // рельсы на карте — от неё

const SHORT: Readonly<Record<string, string>> = {
  [VETOED]: 'вето', [FROZEN]: 'вето', [NO_SEAL]: 'нет печати', [UNLAWFUL_THERE]: '«лишний»',
  // Отказ закрывает обоих соседей, и жетон стоит не только у отказавшего — без «кто».
  'в этом квартале ни выездов, ни сборов': 'тихий час', 'сосед уже отказал в этом ходу': 'был отказ',
  '«Смежник» принимает только за печать': 'нет печати', '«Смежник» принимает только законных': '«лишний»',
};
const short = (why: string): string => SHORT[why] ?? 'нельзя';

// Ход этого вида ещё возможен; вето и тихий час — отметка на карте, а не пустое место.
function open(g: Game, kind: 'force' | 'move' | 'send'): boolean {
  const turn = g.turn!, why = whyNotSpecial(g, turn, kind);
  return why === null || turn.actions > 0 && specialsLeft(g, turn) > 0 && !turn.specials.includes(kind);
}

const fitForMeeting = (g: Game, place: PlaceId): Case[] =>
  workplaces(g, ME)['zone' in place ? place.zone + 1 : 0]!.filter((c) => c.thickness <= g.rules.numbers.meetingMaxThickness);

// order — выбирают дело для этого приказа: светятся только они, прочих ходов на карте нет.
export function aims(party: Party, { place, case: id }: Chosen, picked: readonly number[] | null, does: AimDoes, order: Pointing | null = null): Aims {
  const g = party.game, mine = isMyTurn(g);
  const none: Aims = { ready: mine && legalMoves(g).some((m) => m.kind === 'sign'), owes: payable(g), sign: null, seats: new Map(), pointed: null, station: null, chips: [], gather: null, target: null };
  if (mine && order) return { ...none, ready: false, owes: null, target: { ids: order === 'certificate' ? certifiable(g) : askable(g, order), rivals: order === 'certificate' } };
  if (!mine || !place) return none;
  if (picked) return { ...none, owes: null, gather: { fit: fitForMeeting(g, place).map((c) => c.id), picked } };
  // Дело кредитора: с ним можно только одно.
  if (id !== null && 'seat' in place && place.seat === none.owes && district(g, place.seat).open.some((c) => c.id === id)) {
    return { ...none, sign: { id: `go-repay-${id}`, at: place, icon: 'sign', words: 'подпись по расписке', why: whyNot(g, { kind: 'repay', case: id }), run: () => does.repay(id) } };
  }
  const spot = id === null ? null : findCase(g, ME, id);
  if (spot) return { ...none, ...forCase(party, spot.case, place, spot.zone !== null, does) };
  return id === null ? { ...none, chips: forPlace(g, place, does) } : none;
}

function forCase(party: Party, c: Case, here: PlaceId, inZone: boolean, does: AimDoes): Partial<Aims> {
  const g = party.game, seats = new Map<number, Aim>();
  const last = signsToGo(c) <= 1, plan = planBonus(g, c);
  const worth = caseValue(g, c) + jubileeValue(g, c) + plan;
  const moves = open(g, 'move') ? moveOffers(party, c) : [], sends = inZone && open(g, 'send') ? sendOffers(g, c) : [];
  for (const to of neighbours(g, ME)) {
    // Где законен — поселить, где «лишний» — переслать: одно касание, одна возможность.
    const kind = !isLawful(district(g, to), c) && inZone ? 'send' : 'move';
    const offer = (kind === 'move' ? moves : sends).find((one) => one.to === to);
    if (!offer) continue;
    // Печати нет, а расписку или конфеты возьмут — жетон о них; можно и так и так — о них скажет лист.
    const { usual, note, candy } = offer, gain = signed(usual.gain);
    const ways = [...(note?.why === null ? [`под расписку ${signed(note.gain)}`] : []), ...(candy?.why === null ? [`с конфетами ${signed(candy.gain)}`] : [])];
    const only = usual.why !== null && ways.shift();
    seats.set(to, {
      id: `go-${kind}-${to}`, at: { seat: to }, icon: kind, why: offer.why, run: () => does.deal(kind, c.id, offer),
      note: [...offer.lines, ...ways.map((one) => `Или ${one}`)].join('. '),
      words: offer.why === alreadyHosted(g, to) ? hostedShort(g, to) : offer.why ? short(offer.why) : kind === 'send' ? usual.gain ? `переслать ${gain}` : 'переслать' : only ? only : offer.fee ? `за печать ${gain}` : `поселить ${gain}`,
    });
  }
  const noForce = vetoReason(g, whyNot(g, { kind: 'force', case: c.id }));
  return {
    sign: { id: `go-sign-${c.id}`, at: here, icon: 'sign', words: last ? `подпись ${signed(worth)}` : 'подпись', why: whyNot(g, { kind: 'sign', case: c.id }), run: () => does.sign(c.id) },
    seats,
    station: open(g, 'force') ? {
      id: 'go-force', at: { zone: STATION }, icon: 'force', why: noForce, run: () => does.force(c.id),
      words: noForce ? short(noForce) : `выезд ${percent(stakes(g, { for: 'force', case: c.id }).plain)}`,
    } : null,
  };
}

// Нельзя — жетона нет: причина стоит на листе под картой.
function forPlace(g: Game, at: PlaceId, does: AimDoes): Aim[] {
  const turn = g.turn!, out: Aim[] = [];
  const add = (id: string, icon: ActIcon, words: string, why: string | null, run: () => void) => {
    if (why === null) out.push({ id, at, icon, words, why, run });
  };
  if ('seat' in at && at.seat !== ME) {
    if (!isAutomat(at.seat, g.players)) add('go-complaint', 'complaint', 'кляуза', whyNotSpecial(g, turn, 'complaint'), () => does.complaint(at.seat));
    return out;
  }
  const fit = fitForMeeting(g, at);
  if ('zone' in at) add('go-raid', 'raid', 'самовывоз', whyNot(g, { kind: 'raid', zone: at.zone }), () => does.raid(at.zone));
  else add('go-folder', 'folder', 'приписать', whyNotSpecial(g, turn, 'folder'), does.folder);
  if (fit.length) add('go-meeting', 'meeting', 'собрание', whyNot(g, toMove({ for: 'meeting', cases: [fit[0]!.id] })), () => does.meeting(at, fit));
  return out;
}
