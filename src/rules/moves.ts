// Что можно ответить на текущий вопрос. whyNot — причина отказа словами,
// legalMoves — все ответы; оба стоят на одних и тех же проверках.

import { isFavour, isPaper, playMoves, takeMoves, whyNotPlay, whyNotTake, type FavourPlay } from './orders.ts';
import { fliesAnywhere, takesThick } from './places.ts';
import {
  district, findCase, isEvent, isLast, isLawful, isSmezhnik, isVetoed, neighbours, signsToGo, workplaces,
} from './state.ts';
import type { Case, Game, Move, Special, Turn } from './types.ts';

// ── Проверки, общие для вида хода ──

function whyNotSign(g: Game, turn: Turn): string | null {
  if (turn.actions < 1) return 'действия кончились';
  if (turn.signed >= 1 && isVetoed(g, turn.seat, 'sign')) return 'вето: не больше одной подписи за ход';
  return null;
}

// Во что обходится особое действие. Папка в отчёт — бесплатно.
export function specialCost(g: Game, kind: Special): number {
  const { raidActions, safeActions } = g.rules.numbers;
  return kind === 'folder' ? 0 : kind === 'raid' ? raidActions : kind === 'door' ? safeActions : 1;
}

// Сколько особых ещё впереди в этом ходу: «Задним числом» прибавляет одно.
export const specialsLeft = (g: Game, turn: Turn): number =>
  g.rules.options.specialsPerTurn + (turn.played === 'backdate' ? 1 : 0) - turn.specials.length;

// Цена «Задним числом» за особое, о котором речь: следующее, а если его бросок ждёт ответа о
// печати — за него самого. Берут её с того, что сверх обычного предела. Списывает её spend
// (game.ts), а экран вычитает из обещанного: число у них одно.
export function extraFee(g: Game): number {
  if (g.turn?.played !== 'backdate') return 0;
  const which = g.turn.specials.length + (g.ask?.kind === 'rollSeal' ? 0 : 1);
  return which > g.rules.options.specialsPerTurn ? g.rules.numbers.backdateFee : 0;
}

export const VETOED = 'вето суда';
const REFUSED = 'сосед уже отказал в этом ходу';

// Каждое особое действие — раз за ход, даже когда их число не ограничено (У-02):
// иначе приписка, которая ничего не стоит, не кончалась бы. Переселений — сколько
// примут соседи. «Задним числом» прибавляет ещё одно, и тогда не повторяют и переселение.
export function whyNotSpecial(g: Game, turn: Turn, kind: Special): string | null {
  const backdated = turn.played === 'backdate';
  if (backdated && isPaper(kind)) return 'после «Задним числом» в этом ходу ни приписки, ни двери';
  if (specialsLeft(g, turn) <= 0) return 'особое действие уже было';
  if ((kind !== 'move' || backdated) && turn.specials.includes(kind)) return 'такое действие в этом ходу уже было';
  const cost = specialCost(g, kind);
  if (turn.actions < cost) return turn.actions > 0 ? `стоит ${cost} действия, осталось ${turn.actions}` : 'действия кончились';
  switch (kind) {
    case 'force':
    case 'meeting':
    case 'raid':
      if (isEvent(g, 'quiet')) return 'в этом квартале ни выездов, ни сборов';
      // Самовывоз — тоже сбор: вето на собрания закрывает и его.
      return isVetoed(g, turn.seat, kind === 'raid' ? 'meeting' : kind) ? VETOED : null;
    case 'move':
      if (turn.refused) return REFUSED;
      return isVetoed(g, turn.seat, 'move') ? VETOED : null;
    case 'folder':
    case 'door':
    case 'complaint':
      return isLast(g) ? 'в последнем квартале приписок и кляуз нет' : null;
    case 'send':
      return null;
  }
}

// ── Проверки по делу и адресату ──

const isSafeFull = (g: Game, seat: number): boolean => district(g, seat).safe >= g.rules.numbers.safeCapacity;

// Дела, которые вынесут: все свои и все из зоны.
export function raidCases(g: Game, seat: number, zone: number): readonly Case[] {
  return [...district(g, seat).open, ...(g.zones[zone] ?? [])];
}

// gift — с «Конфетами»: печати не нужно и «Смежнику».
function whyNotHost(g: Game, seat: number, to: number, gift = false, zone: number | null = null): string | null {
  if (!neighbours(g, seat).includes(to) && (to === seat || !fliesAnywhere(g, zone))) return 'это не сосед';
  if (district(g, to).hosted >= g.rules.numbers.hostPerQuarter) return 'сосед в этом квартале уже принимал';
  if (!gift && isSmezhnik(g, to) && district(g, seat).seals < 1) return '«Смежник» принимает только за печать';
  return null;
}

// Почему расписки нет; экран говорит о том же короче (src/ui/offers.ts).
export const NO_NOTE = {
  off: 'в этой партии расписок нет',
  last: 'в последнем квартале расписок не берут',
  branded: 'клеймо: расписок с вас не берут до конца года',
  owes: 'прежняя расписка не погашена',
  automat: '«Смежник» расписок не берёт',
  idle: 'у соседа нет открытых дел: подписывать нечего',
} as const;

// Почему нельзя под расписку там, где обычное переселение возможно (У-21).
function whyNotNote(g: Game, seat: number, to: number): string | null {
  const { owes, branded } = district(g, seat);
  if (!g.rules.options.notes) return NO_NOTE.off;
  if (isLast(g)) return NO_NOTE.last;
  if (branded) return NO_NOTE.branded;
  if (owes) return NO_NOTE.owes;
  if (isSmezhnik(g, to)) return NO_NOTE.automat;
  return district(g, to).open.length ? null : NO_NOTE.idle;
}

// «Командировка» — не особое и не переселение: ни вето, ни действий, ни приёма за квартал. Но за
// подпись дают расписку, и условия у неё те же.
function whyNotTrip(g: Game, turn: Turn, to: number): string | null {
  if (turn.refused) return REFUSED;
  if (!neighbours(g, turn.seat).includes(to)) return 'это не сосед';
  if (isSmezhnik(g, to)) return NO_NOTE.automat;
  if (g.players === 2) return 'вдвоём командировок нет: подписал бы единственный соперник';
  return whyNotNote(g, turn.seat, to);
}

// Приказ, о котором просят соседа. Есть ли он на руке, уже проверил whyNotPlay.
function whyNotFavour(g: Game, turn: Turn, { order, case: id, to }: FavourPlay): string | null {
  const { seat } = turn, candy = order === 'candy';
  const spot = findCase(g, seat, id);
  const why = candy ? whyNotSpecial(g, turn, 'move') ?? whyNotHost(g, seat, to, true, spot?.zone ?? null) : whyNotTrip(g, turn, to);
  if (why) return why;
  if (!spot) return 'такого дела нет ни на участке, ни в зонах';
  if (candy) return isLawful(district(g, to), spot.case) ? null : 'у соседа зверь тоже «лишний»';
  return signsToGo(spot.case) ? null : 'подписи на этом деле уже собраны';
}

function favourMoves(g: Game, turn: Turn): Move[] {
  const { seat } = turn, { hand } = district(g, seat), out: Move[] = [];
  for (const order of ['trip', 'candy'] as const) {
    if (!hand.some((held) => held.order === order)) continue;
    const hosts = g.zones.some((_, zone) => fliesAnywhere(g, zone)) ? g.districts.map((_, to) => to) : neighbours(g, seat);
    for (const to of hosts) for (const list of workplaces(g, seat)) for (const c of list) {
      const move: FavourPlay = { kind: 'play', order, case: c.id, to };
      if (!whyNotPlay(g, turn, move) && !whyNotFavour(g, turn, move)) out.push(move);
    }
  }
  return out;
}

// Подпись по расписке: ни вето, ни особые действия её не касаются.
function whyNotRepay(g: Game, turn: Turn, id: number): string | null {
  const { owes } = district(g, turn.seat);
  if (!owes) return 'долга нет: подпись никому не обещана';
  if (turn.actions < 1) return 'действия кончились';
  return district(g, owes.to).open.some((c) => c.id === id) ? null : 'такого дела у того, кому вы должны, нет';
}

function whyNotSendTo(g: Game, seat: number, to: number): string | null {
  if (!neighbours(g, seat).includes(to)) return 'это не сосед';
  return isSmezhnik(g, to) ? '«Смежник» принимает только законных' : null;
}

function whyNotTurnMove(g: Game, turn: Turn, move: Move): string | null {
  const { seat } = turn;
  switch (move.kind) {
    case 'end':
      return null;
    case 'sign':
      return whyNotSign(g, turn) ?? (findCase(g, seat, move.case) ? null : 'такого дела нет ни на участке, ни в зонах');
    case 'force':
      return whyNotSpecial(g, turn, 'force') ?? (findCase(g, seat, move.case) ? null : 'такого дела нет ни на участке, ни в зонах');
    case 'meeting': {
      const why = whyNotSpecial(g, turn, 'meeting');
      if (why) return why;
      const { meetingCases, meetingMaxThickness } = g.rules.numbers;
      if (!Array.isArray(move.cases) || move.cases.length < 1) return 'собранию нужно дело';
      if (move.cases.length > meetingCases) return `собрание берёт не больше ${meetingCases} дел`;
      if (new Set(move.cases).size !== move.cases.length) return 'одно дело названо дважды';
      const spots = move.cases.map((id) => findCase(g, seat, id));
      if (spots.some((s) => !s)) return 'такого дела нет ни на участке, ни в зонах';
      if (spots.some((s) => s!.zone !== spots[0]!.zone)) return 'дела лежат в разных местах';
      if (!takesThick(g, spots[0]!.zone) && spots.some((s) => s!.case.thickness > meetingMaxThickness)) return 'толстое дело собранию не по силам';
      return null;
    }
    case 'move': {
      const spot = findCase(g, seat, move.case);
      const why = whyNotSpecial(g, turn, 'move') ?? whyNotHost(g, seat, move.to, false, spot?.zone ?? null);
      if (why) return why;
      if (!spot) return 'такого дела нет ни на участке, ни в зонах';
      if (!isLawful(district(g, move.to), spot.case)) return 'у соседа зверь тоже «лишний»';
      if (move.note === undefined) return null;
      return move.note === true ? whyNotNote(g, seat, move.to) : 'расписка либо есть, либо её нет';
    }
    case 'repay':
      return whyNotRepay(g, turn, move.case);
    case 'raid': {
      const why = whyNotSpecial(g, turn, 'raid');
      if (why) return why;
      if (!Number.isInteger(move.zone) || !g.zones[move.zone]) return 'такой зоны нет';
      return raidCases(g, seat, move.zone).length ? null : 'выносить нечего';
    }
    case 'folder':
      return whyNotSpecial(g, turn, 'folder');
    case 'door': {
      const why = whyNotSpecial(g, turn, 'door');
      if (why) return why;
      if (typeof move.folder !== 'boolean') return 'за дверью — папка или ничего';
      return move.folder && isSafeFull(g, seat) ? 'сейф полон' : null;
    }
    case 'complaint': {
      const why = whyNotSpecial(g, turn, 'complaint');
      if (why) return why;
      const rival = Number.isInteger(move.target) && move.target >= 0 && move.target < g.players && move.target !== seat;
      if (!rival) return 'жаловаться можно на другого начальника';
      if (typeof move.safe !== 'boolean') return 'жалуются на отчёт или на сейф';
      // Закрытую дверь видели все, что за ней — только хозяин.
      return move.safe && district(g, move.target).doors === 0 ? 'дверь не закрывали: сейф пуст' : null;
    }
    case 'send': {
      const why = whyNotSpecial(g, turn, 'send') ?? whyNotSendTo(g, seat, move.to);
      if (why) return why;
      const spot = findCase(g, seat, move.case);
      if (!spot || spot.zone === null) return 'пересылают только дело из зоны';
      return isLawful(district(g, move.to), spot.case) ? 'у соседа этот зверь законен' : null;
    }
    case 'play':
      return whyNotPlay(g, turn, move) ?? (isFavour(move) ? whyNotFavour(g, turn, move) : null);
    default:
      return 'сейчас ход, а не ответ на вопрос';
  }
}

export function whyNot(g: Game, move: Move): string | null {
  const { ask } = g;
  if (!ask) return 'партия кончена';
  switch (ask.kind) {
    case 'turn':
      return g.turn ? whyNotTurnMove(g, g.turn, move) : 'хода нет';
    case 'take':
      return whyNotTake(g, move);
    case 'risk':
      return move.kind === 'risk' && typeof move.take === 'boolean' ? null : 'сначала ответ о риске события';
    case 'rollSeal':
    case 'auditSeal':
      return move.kind === 'seal' && typeof move.use === 'boolean' ? null : 'сначала ответ о печати';
    case 'consent':
      if (move.kind !== 'consent' || !['accept', 'fee', 'refuse', 'noDeal'].includes(move.answer)) return 'сначала ответ соседу';
      if (ask.order) return move.answer === 'accept' || move.answer === 'refuse' ? null : 'на просьбу с приказом отвечают «да» или «нет»: печатью не торгуют';
      return move.answer === 'fee' && district(g, ask.from).seals < 1 ? 'у соседа нет печати' : null;
  }
}

// ── Все ответы ──

function meetings(g: Game, list: readonly Case[], out: Move[], zone: number | null): void {
  const { meetingCases, meetingMaxThickness } = g.rules.numbers;
  const fit = list.filter((c) => c.thickness <= meetingMaxThickness || takesThick(g, zone));
  const extend = (from: number, picked: number[]) => {
    for (let i = from; i < fit.length; i++) {
      const cases = [...picked, fit[i]!.id];
      out.push({ kind: 'meeting', cases });
      if (cases.length < meetingCases) extend(i + 1, cases);
    }
  };
  extend(0, []);
}

function turnMoves(g: Game, turn: Turn): Move[] {
  const { seat } = turn;
  const out: Move[] = [];
  const can = (kind: Special) => whyNotSpecial(g, turn, kind) === null;
  if (turn.actions > 0) {
    const places = workplaces(g, seat);
    if (!whyNotSign(g, turn)) for (const list of places) for (const c of list) out.push({ kind: 'sign', case: c.id });
    const zoneOf = (place: number) => (place ? place - 1 : null); // первым в places — свой участок
    if (can('force')) for (const list of places) for (const c of list) out.push({ kind: 'force', case: c.id });
    if (can('meeting')) places.forEach((list, at) => meetings(g, list, out, zoneOf(at)));
    if (can('raid')) for (let zone = 0; zone < g.zones.length; zone++) if (raidCases(g, seat, zone).length) out.push({ kind: 'raid', zone });
    if (can('move')) {
      const near = neighbours(g, seat), far = g.zones.some((_, zone) => fliesAnywhere(g, zone)) ? g.districts.map((_, to) => to).filter((to) => to !== seat && !near.includes(to)) : [];
      for (const to of [...near, ...far]) {
        const host = district(g, to), noted = !whyNotNote(g, seat, to);
        for (const [at, list] of places.entries()) for (const c of whyNotHost(g, seat, to, false, zoneOf(at)) ? [] : list) {
          if (!isLawful(host, c)) continue;
          out.push({ kind: 'move', case: c.id, to });
          if (noted) out.push({ kind: 'move', case: c.id, to, note: true });
        }
      }
    }
    const { owes } = district(g, seat);
    if (owes) for (const c of district(g, owes.to).open) out.push({ kind: 'repay', case: c.id });
    if (can('complaint')) {
      for (let target = 0; target < g.players; target++) {
        if (target === seat) continue;
        out.push({ kind: 'complaint', target, safe: false });
        if (district(g, target).doors > 0) out.push({ kind: 'complaint', target, safe: true });
      }
    }
    if (can('send')) {
      for (const to of neighbours(g, seat)) {
        if (whyNotSendTo(g, seat, to)) continue;
        const host = district(g, to);
        for (const list of g.zones) for (const c of list) if (!isLawful(host, c)) out.push({ kind: 'send', case: c.id, to });
      }
    }
  }
  if (can('folder')) out.push({ kind: 'folder' });
  if (can('door')) {
    if (!isSafeFull(g, seat)) out.push({ kind: 'door', folder: true });
    out.push({ kind: 'door', folder: false });
  }
  out.push(...playMoves(g, turn), ...favourMoves(g, turn), { kind: 'end' });
  return out;
}

export function legalMoves(g: Game): Move[] {
  const { ask } = g;
  if (!ask) return [];
  switch (ask.kind) {
    case 'turn':
      return g.turn ? turnMoves(g, g.turn) : [];
    case 'take':
      return takeMoves(g);
    case 'risk':
      return [{ kind: 'risk', take: true }, { kind: 'risk', take: false }];
    case 'rollSeal':
    case 'auditSeal':
      return [{ kind: 'seal', use: true }, { kind: 'seal', use: false }];
    case 'consent': {
      if (ask.order) return [{ kind: 'consent', answer: 'accept' }, { kind: 'consent', answer: 'refuse' }];
      const out: Move[] = [{ kind: 'consent', answer: 'accept' }];
      if (district(g, ask.from).seals > 0) out.push({ kind: 'consent', answer: 'fee' });
      out.push({ kind: 'consent', answer: 'refuse' }, { kind: 'consent', answer: 'noDeal' });
      return out;
    }
  }
}
