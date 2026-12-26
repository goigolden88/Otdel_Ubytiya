// Бот выбирает из legalMoves ход с лучшей оценкой, считая на один ход вперёд.
// Оценки — из tools/sim.py: поменял здесь — доли побед разойдутся с эталоном
// (npm run bots). Чужой план, колоду событий и число папок в чужом сейфе не смотрит.

import { BLUFF, BOTS, DOUBT, FEAR, FEE_FROM_CONTRACTS, type Bot, type BotStyle } from '../data/bots.ts';
import { ladderTotal, stepGain } from './ladder.ts';
import { legalMoves, raidCases } from './moves.ts';
import { below, next, type Random } from './random.ts';
import {
  caseValue, district, findCase, isEvent, isLast, isSmezhnik, isThick, isVetoed, moveValue, raidValue, workplaces,
} from './state.ts';
import type { Case, Game, Move } from './types.ts';
import { safeView } from './view.ts';

const SEAL_COST = 0.9;                      // во что бот ценит печать
const ACTION_COST = 1.3;                    // …и действие, отданное двери или стулу

export function botMove(game: Game, style: BotStyle): Move {
  const { ask } = game;
  if (!ask) throw new Error('Партия кончена: ходить некому');
  const bot = BOTS[style];
  const random = ownRandom(game);
  switch (ask.kind) {
    case 'rollSeal':
    case 'auditSeal':
      return { kind: 'seal', use: true };
    case 'risk': {
      const worth = bot.does.includes('risk') && rollWorth(game, ask.seat, game.rules.numbers.successFrom, 0, ask.gain, ask.loss) >= bot.margin * 0.7;
      return { kind: 'risk', take: next(random) < bot.slip ? next(random) < 0.5 : worth };
    }
    case 'consent': {
      const c = findCase(game, ask.from, ask.case)!.case;
      if (!asksFee(game, ask.from, ask.seat, c)) return { kind: 'consent', answer: 'accept' };
      return { kind: 'consent', answer: district(game, ask.from).seals > 0 ? 'fee' : 'refuse' };
    }
    case 'turn':
      return turnMove(game, ask.seat, bot, random);
  }
}

// Свой случай бота — от состояния партии и номера ответа: партийный кубик он не
// трогает, а та же партия даёт тот же ход.
function ownRandom(g: Game): Random {
  const random = { state: (g.random.state ^ Math.imul(g.answers + 1, 0x9e3779b1)) >>> 0 };
  next(random);
  return random;
}

// Попросит ли хозяин печать — бот или «Смежник». Экран показывает это до просьбы.
export function asksFee(g: Game, from: number, host: number, c: Case): boolean {
  return isSmezhnik(g, host) || isThick(g, c) || district(g, from).contracts >= FEE_FROM_CONTRACTS;
}

// Хозяин-человек просит печать. Бот платит, если она есть и переселение с ней всё ещё
// не хуже любого другого хода.
export function paysFee(game: Game, style: BotStyle): boolean {
  const { ask } = game;
  if (ask?.kind !== 'consent' || district(game, ask.from).seals < 1) return false;
  const { from, seat: to, case: id } = ask;
  const g: Game = { ...game, ask: { kind: 'turn', seat: from } };
  const score = scorer(g, from, BOTS[style]);
  const counted = asksFee(g, from, to, findCase(g, from, id)!.case); // печать уже в оценке
  const worth = score({ kind: 'move', case: id, to }) - (counted ? 0 : SEAL_COST);
  return worth > 0 && legalMoves(g).every((move) => move.kind === 'move' || score(move) <= worth);
}

// Сколько в среднем принесёт бросок: чистая 1 — провал, одну недостающую купит печать.
function rollWorth(g: Game, seat: number, from: number, bonus: number, win: number, lose: number): number {
  const { sealsPerRoll } = g.rules.numbers;
  const seals = Math.min(district(g, seat).seals, sealsPerRoll);
  let sum = 0;
  for (let die = 1; die <= 6; die++) {
    const lack = Math.max(0, from - bonus - die);
    sum += die === 1 || lack > seals ? -lose : win - lack * SEAL_COST;
  }
  return sum / 6;
}

// Папки в сейфе: свои — точно, чужие — догадка по числу закрытых дверей.
function safeGuess(g: Game, me: number, seat: number): number {
  const { doors, folders } = safeView(g, me, seat);
  return folders ?? Math.min(g.rules.numbers.safeCapacity, Math.floor(doors * (1 - DOUBT) + 0.5));
}

// Сколько хозяин папок ждёт потерять на проверках до конца партии.
function foldersAtRisk(g: Game, report: number, safe: number): number {
  const { ladders, numbers, quarters } = g.rules;
  const total = (k: number) => ladderTotal(ladders.folders, k);
  const all = total(report + safe), ahead = Math.max(0, quarters - g.quarter);
  const open = report ? all - total(report + safe - Math.max(1, Math.floor(report / 2))) + numbers.auditFee : 0;
  const hidden = safe ? (1 / 6 + 0.15 * ahead) * (all - total(report) + numbers.safeFee * safe) : 0;
  return FEAR * (Math.min(5, report) / 6 * (1 + 0.35 * ahead) * open + hidden);
}

function turnMove(g: Game, seat: number, bot: Bot, random: Random): Move {
  const score = scorer(g, seat, bot);
  const good: Move[] = [];
  let best: Move[] = [], top = 0;
  for (const move of legalMoves(g)) {
    const value = score(move);
    if (value <= 0) continue;               // ход себе в убыток не делает и новичок
    good.push(move);
    if (value > top) [best, top] = [[move], value];
    else if (value === top) best.push(move);
  }
  if (!good.length) return { kind: 'end' };
  const from = next(random) < bot.slip ? good : best;
  const move = from[below(random, from.length)]!;
  // Дверь закрыл — а папку кладёт не всегда: соперник пусть гадает.
  return move.kind === 'door' ? { kind: 'door', folder: next(random) >= BLUFF } : move;
}

function scorer(g: Game, seat: number, bot: Bot): (move: Move) => number {
  const me = district(g, seat), turn = g.turn!, last = isLast(g);
  const { numbers, ladders } = g.rules;
  const { actions } = turn;
  const duel = g.players === 2;

  const planWorth = (c: Case) => (me.plan && c.habits.includes(me.plan) ? numbers.planGain / numbers.planCases : 0);
  const jubilee = isEvent(g, 'jubilee');
  const worth = (c: Case, own: boolean) =>
    caseValue(g, c) + planWorth(c) + (jubilee && isThick(g, c) ? numbers.jubileeGain : 0) + (own ? 0.5 : 0);
  // Следующая ступень лестницы; пока партия не кончается — вместе с видом на ещё одну.
  const climb = (ladder: readonly number[], step: number) =>
    last ? stepGain(ladder, step) : (stepGain(ladder, step) + stepGain(ladder, step + 1)) / 2;

  // Лидер по тому, что видно на столе.
  let leader = 0, most = -Infinity;
  for (let i = 0; i < g.players; i++) {
    const d = district(g, i);
    const shown = d.points + ladderTotal(ladders.folders, d.folders + safeGuess(g, seat, i)) + ladderTotal(ladders.contracts, d.contracts);
    if (shown > most) [leader, most] = [i, shown];
  }

  // Сколько подписей до вымпела и во что обойдётся его потерять.
  const left = me.open.map((c) => c.thickness - c.signs).sort((a, b) => a - b);
  const need = left.slice(0, Math.max(0, left.length - numbers.openCasesForPennant)).reduce((a, b) => a + b, 0);
  let pennant = 0;
  if (turn.clean && need <= actions && !isVetoed(g, seat, 'sign')) {
    pennant = stepGain(ladders.pennants, me.streak);
    if (pennant && !last) pennant += 0.7 * (stepGain(ladders.pennants, me.streak + 1) - stepGain(ladders.pennants, 0));
  }

  // Собрание бот проводит только по самым ценным делам места.
  const agendas = new Set(bot.does.includes('meeting') ? workplaces(g, seat).map((list) => agenda(list
    .filter((c) => c.thickness <= numbers.meetingMaxThickness)
    .sort((a, b) => caseValue(g, b) + planWorth(b) - caseValue(g, a) - planWorth(a))
    .slice(0, numbers.meetingCases).map((c) => c.id))) : []);

  const harmTo = (target: number, harm: number) => harm / (duel ? 1 : target === leader ? 2 : g.players);

  const score = (move: Move): number => {
    switch (move.kind) {
      case 'sign': {
        const { case: c, zone } = findCase(g, seat, move.case)!;
        const own = zone === null, rest = c.thickness - c.signs;
        const chance = rest <= actions ? 1 : last ? 0 : own ? 0.8 : 0.3;
        const step = own ? (need ? pennant / need : 0) : need + 1 > actions ? -pennant : 0;
        return worth(c, own) / rest * chance + step;
      }
      case 'force': {
        const { case: c, zone } = findCase(g, seat, move.case)!;
        if (c.thickness - c.signs < 2) return -Infinity; // последнюю подпись проще поставить
        return rollWorth(g, seat, numbers.successFrom, c.signs, worth(c, zone === null) + numbers.forceBonus, 1.2 + c.signs * 1.5 + numbers.courtFee)
          - bot.margin - pennant;
      }
      case 'meeting': {
        if (!agendas.has(agenda(move.cases))) return -Infinity;
        let win = 0, signs = 0;
        for (const id of move.cases) {
          const { case: c } = findCase(g, seat, id)!;
          win += caseValue(g, c) + planWorth(c);
          signs += c.signs;
        }
        return rollWorth(g, seat, numbers.meetingFrom, signs, win, 1.2) - bot.margin - pennant;
      }
      case 'raid': {
        // Свои дела впереди: за каждое в конце ещё и штраф.
        let win = 0.5 * me.open.length, signs = 0;
        for (const c of raidCases(g, seat, move.zone)) {
          win += raidValue(g, c) + planWorth(c) + (jubilee && isThick(g, c) ? numbers.jubileeGain : 0);
          signs += c.signs;
        }
        const safe = ladderTotal(ladders.folders, me.folders + me.safe) - ladderTotal(ladders.folders, me.folders) + numbers.safeFee * me.safe;
        const lose = numbers.raidFee + ACTION_COST + SEAL_COST * me.seals + 1.5 * signs + safe;
        return rollWorth(g, seat, numbers.raidFrom, Math.min(numbers.raidSigns, signs), win, lose) - bot.margin - pennant;
      }
      case 'move': {
        const { case: c, zone } = findCase(g, seat, move.case)!;
        const fee = asksFee(g, seat, move.to, c);
        if (fee && !me.seals) return -Infinity; // нет печати — нет сделки
        return moveValue(g, c) + planWorth(c) + (zone === null ? 0.5 : 0)
          - (fee ? SEAL_COST : 0) + climb(ladders.contracts, me.contracts) - pennant;
      }
      case 'folder':
      case 'door': {
        const door = move.kind === 'door';
        if (door && !move.folder) return -Infinity; // пустую дверь решает жребий в turnMove
        const risk = foldersAtRisk(g, me.folders + (door ? 0 : 1), me.safe + (door ? 1 : 0)) - foldersAtRisk(g, me.folders, me.safe);
        return climb(ladders.folders, me.folders + me.safe) - pennant - risk - (door ? ACTION_COST * numbers.safeActions : 0);
      }
      case 'complaint': {
        const rival = district(g, move.target);
        const report = rival.folders, safe = safeGuess(g, seat, move.target);
        const all = ladderTotal(ladders.folders, report + safe);
        if (move.safe) {
          const harm = harmTo(move.target, all - ladderTotal(ladders.folders, report) + numbers.safeFee * safe);
          const empty = DOUBT ** safeView(g, seat, move.target).doors;
          const win = (1 - empty) * (numbers.safeGain * Math.max(1, safe) + harm) - empty * (numbers.complaintFee + numbers.safeSorry);
          return rollWorth(g, seat, numbers.safeFrom, 0, win, numbers.complaintFee);
        }
        if (report < 2) return -Infinity;
        const chance = Math.min(5, Math.max(1, 6 + report - numbers.auditFrom)) / 6 - (rival.seals ? 1 / 6 : 0);
        const harm = harmTo(move.target, all - ladderTotal(ladders.folders, report + safe - Math.floor(report / 2)) + numbers.auditFee);
        return chance * (numbers.complaintGain + harm) - (1 - chance) * numbers.complaintFee;
      }
      case 'send': {
        const rival = district(g, move.to);
        if (rival.streak < 2 || !(duel || move.to === leader) || rival.open.length > numbers.openCasesForPennant) return -Infinity;
        return findCase(g, seat, move.case)!.case.thickness * 0.6 / (duel ? 1 : 1.5) - pennant;
      }
      default:
        return -Infinity;
    }
  };
  return (move) => {
    if (move.kind === 'end' || move.kind === 'seal' || move.kind === 'consent') return -Infinity;
    const kind = move.kind === 'door' ? 'folder' : move.kind; // приписчику всё равно, в отчёт или в сейф
    return bot.does.includes(kind) ? score(move) + (bot.love[kind] ?? 0) : -Infinity;
  };
}

const agenda = (ids: readonly number[]): string => ids.slice().sort((a, b) => a - b).join(' ');
