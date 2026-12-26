// Что можно ответить на текущий вопрос. whyNot — причина отказа словами,
// legalMoves — все ответы; оба стоят на одних и тех же проверках.

import {
  district, findCase, isEvent, isLast, isLawful, isSmezhnik, isVetoed, neighbours, workplaces,
} from './state.ts';
import type { Case, Game, Move, Special, Turn } from './types.ts';

// ── Проверки, общие для вида хода ──

function whyNotSign(g: Game, turn: Turn): string | null {
  if (turn.actions < 1) return 'действия кончились';
  if (turn.signed >= 1 && isVetoed(g, turn.seat, 'sign')) return 'вето: не больше одной подписи за ход';
  return null;
}

// Каждое особое действие — раз за ход, даже когда их число не ограничено (У-02):
// иначе приписка, которая ничего не стоит, не кончалась бы. Переселений — сколько
// примут соседи.
export function whyNotSpecial(g: Game, turn: Turn, kind: Special): string | null {
  if (kind !== 'folder' && turn.actions < 1) return 'действия кончились';
  if (turn.specials.length >= g.rules.options.specialsPerTurn) return 'особое действие в этом ходу уже было';
  if (kind !== 'move' && turn.specials.includes(kind)) return 'такое действие в этом ходу уже было';
  switch (kind) {
    case 'force':
    case 'meeting':
      if (isEvent(g, 'quiet')) return 'в этом квартале ни выездов, ни собраний';
      return isVetoed(g, turn.seat, kind) ? 'вето суда' : null;
    case 'move':
      if (turn.refused) return 'сосед уже отказал в этом ходу';
      return isVetoed(g, turn.seat, 'move') ? 'вето суда' : null;
    case 'folder':
    case 'complaint':
      return isLast(g) ? 'в последнем квартале приписок и кляуз нет' : null;
    case 'send':
      return null;
  }
}

// ── Проверки по делу и адресату ──

function whyNotHost(g: Game, seat: number, to: number): string | null {
  if (!neighbours(g, seat).includes(to)) return 'это не сосед';
  if (district(g, to).hosted >= g.rules.numbers.hostPerQuarter) return 'сосед в этом квартале уже принимал';
  if (isSmezhnik(g, to) && district(g, seat).seals < 1) return '«Смежник» принимает только за печать';
  return null;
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
      if (spots.some((s) => s!.case.thickness > meetingMaxThickness)) return 'толстое дело собранию не по силам';
      return null;
    }
    case 'move': {
      const why = whyNotSpecial(g, turn, 'move') ?? whyNotHost(g, seat, move.to);
      if (why) return why;
      const spot = findCase(g, seat, move.case);
      if (!spot) return 'такого дела нет ни на участке, ни в зонах';
      return isLawful(district(g, move.to), spot.case) ? null : 'у соседа зверь тоже «лишний»';
    }
    case 'folder':
      return whyNotSpecial(g, turn, 'folder');
    case 'complaint': {
      // Папок у соперника может и не быть: иначе при скрытой стопке (У-03) сам
      // список ходов выдавал бы, есть ли они.
      const why = whyNotSpecial(g, turn, 'complaint');
      if (why) return why;
      const rival = Number.isInteger(move.target) && move.target >= 0 && move.target < g.players && move.target !== seat;
      return rival ? null : 'жаловаться можно на другого начальника';
    }
    case 'send': {
      const why = whyNotSpecial(g, turn, 'send') ?? whyNotSendTo(g, seat, move.to);
      if (why) return why;
      const spot = findCase(g, seat, move.case);
      if (!spot || spot.zone === null) return 'пересылают только дело из зоны';
      return isLawful(district(g, move.to), spot.case) ? 'у соседа этот зверь законен' : null;
    }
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
    case 'risk':
      return move.kind === 'risk' && typeof move.take === 'boolean' ? null : 'сначала ответ о риске события';
    case 'rollSeal':
    case 'auditSeal':
      return move.kind === 'seal' && typeof move.use === 'boolean' ? null : 'сначала ответ о печати';
    case 'consent':
      if (move.kind !== 'consent' || !['accept', 'fee', 'refuse'].includes(move.answer)) return 'сначала ответ соседу';
      return move.answer === 'fee' && district(g, ask.from).seals < 1 ? 'у соседа нет печати' : null;
  }
}

// ── Все ответы ──

function meetings(g: Game, list: readonly Case[], out: Move[]): void {
  const { meetingCases, meetingMaxThickness } = g.rules.numbers;
  const fit = list.filter((c) => c.thickness <= meetingMaxThickness);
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
    if (can('force')) for (const list of places) for (const c of list) out.push({ kind: 'force', case: c.id });
    if (can('meeting')) for (const list of places) meetings(g, list, out);
    if (can('move')) {
      for (const to of neighbours(g, seat)) {
        if (whyNotHost(g, seat, to)) continue;
        const host = district(g, to);
        for (const list of places) for (const c of list) if (isLawful(host, c)) out.push({ kind: 'move', case: c.id, to });
      }
    }
    if (can('complaint')) {
      for (let target = 0; target < g.players; target++) if (target !== seat) out.push({ kind: 'complaint', target });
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
  out.push({ kind: 'end' });
  return out;
}

export function legalMoves(g: Game): Move[] {
  const { ask } = g;
  if (!ask) return [];
  switch (ask.kind) {
    case 'turn':
      return g.turn ? turnMoves(g, g.turn) : [];
    case 'risk':
      return [{ kind: 'risk', take: true }, { kind: 'risk', take: false }];
    case 'rollSeal':
    case 'auditSeal':
      return [{ kind: 'seal', use: true }, { kind: 'seal', use: false }];
    case 'consent': {
      const out: Move[] = [{ kind: 'consent', answer: 'accept' }];
      if (district(g, ask.from).seals > 0) out.push({ kind: 'consent', answer: 'fee' });
      out.push({ kind: 'consent', answer: 'refuse' });
      return out;
    }
  }
}
