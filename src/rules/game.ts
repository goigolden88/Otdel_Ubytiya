// Партия: создать и сделать ход. Экран, боты, прогоны и будущий сервер пользуются
// только newGame, legalMoves и act. Порядок и числа — docs/Правила.md.

import { CONSEQUENCES, COURT } from '../data/court.ts';
import { EVENTS } from '../data/events.ts';
import { HABIT_IDS } from '../data/habits.ts';
import { LADDERS, NUMBERS } from '../data/numbers.ts';
import { OPTIONS, type Options } from '../data/options.ts';
import { ORDERS } from '../data/orders.ts';
import { PENALTIES } from '../data/penalty.ts';
import { TABLES, type Players } from '../data/tables.ts';
import { stepGain } from './ladder.ts';
import { extraFee, raidCases, specialCost, whyNot } from './moves.ts';
import { askOrder, burnHands, dealOrders, isFavour, playOrder, renewBoard, spendOrder, takeOrder, takesOrder } from './orders.ts';
import { enterPlace, giveGift, leavePlace, movedValue, placeForceBonus, plansAll, wakePlaces } from './places.ts';
import { below, createRandom, deck, DIE_FACES, next, rollDie, sample, shuffle } from './random.ts';
import {
  caseValue, changeSeals, copyGame, district, findCase, gain, isEvent, isLast, isSmezhnik,
  jubileeValue, note, putCase, raidValue, replaceCase, signsToGo, takeCase, withoutExtra, yearEnd,
} from './state.ts';
import type {
  Ask, Case, ClosedBy, ConsentAnswer, ConsequenceRule, CourtRule, DecidedBy, District, EventRule, Game,
  Favour, Ladders, Move, Numbers, OrderRule, PenaltyRule,RollFor, Rules, Special, Step,
} from './types.ts';

// ── Создание ──

export interface Setup {
  players: Players;
  seed: number;
  // Другие ответы развилок и чужие таблицы — для тестов и проб; чего нет — из src/data/.
  numbers?: Partial<Numbers>;
  ladders?: Partial<Ladders>;
  options?: Partial<Options>;
  events?: readonly EventRule[];
  court?: readonly CourtRule[];
  consequences?: readonly ConsequenceRule[];
  penalty?: readonly PenaltyRule[];
  orders?: readonly OrderRule[];            // вся колода приказов — и вдвоём тоже
}

function createRules(setup: Setup): Rules {
  const table = TABLES[setup.players];
  const options = { ...OPTIONS, ...setup.options };
  // Infinity («без предела», У-02) в JSON не живёт.
  options.specialsPerTurn = Math.min(options.specialsPerTurn, Number.MAX_SAFE_INTEGER);
  return {
    numbers: { ...NUMBERS, ...setup.numbers },
    ladders: { ...LADDERS, ...setup.ladders },
    options,
    quarters: table.quarters,
    zones: table.zones.length,
    smezhnik: table.smezhnik,
    // Тексты карт в партию не кладутся: их правка не должна её менять.
    events: (setup.events ?? EVENTS).map((c): EventRule => c.kind === 'calm'
      ? { kind: c.kind, event: c.event, count: c.count }
      : { kind: c.kind, gain: c.gain, loss: c.loss, count: c.count }),
    court: (setup.court ?? COURT).map(({ veto, count }) => ({ veto, count })),
    consequences: (setup.consequences ?? CONSEQUENCES).map(({ kind, count }) => ({ kind, count })),
    penalty: (setup.penalty ?? PENALTIES).map(({ kind, count }) => ({ kind, count })),
    orders: (setup.orders ?? ORDERS.filter(({ duel }) => duel || setup.players > 2)).map(({ kind, count }) => ({ kind, count })),
  };
}

function createDistrict(g: Game, player: boolean): District {
  const { numbers } = g.rules;
  const d: District = {
    bans: sample(g.random, HABIT_IDS, numbers.bansPerDistrict),
    open: [], residents: [], seals: player ? numbers.startSeals : 0, points: 0, departed: 0,
    plan: player ? newPlan(g) : null, planDone: 0, streak: 0, contracts: 0, folders: 0, safe: 0, doors: 0, forced: 0,
    veto: {}, fewerActions: 0, hosted: 0, owes: null, branded: false,
    hand: [],
  };
  // На старте раздают только дела «лишних»: законные возвращаются в колоду.
  while (player && d.open.length < numbers.startCases) putCase(d, newCase(g));
  d.residents = [];
  return d;
}

export function newGame(setup: Setup): Game {
  const rules = createRules(setup);
  const g: Game = {
    seed: setup.seed, random: createRandom(setup.seed), rules, players: setup.players,
    quarter: 0, event: null, deck: [], inbox: [], board: [], discard: [], districts: [], zones: [], nextCase: 0,
    queue: [], turn: null, ask: null, answers: 0, log: [], result: null,
  };
  // Номера дел — подряд с четырёхзначного: у двух партий они разные.
  g.nextCase = 1000 + below(g.random, 8000);
  g.deck = shuffle(g.random, deck(rules.events.map((card, index) => ({ index, count: card.count })))).map((c) => c.index);
  for (let i = 0; i < setup.players; i++) g.districts.push(createDistrict(g, true));
  if (rules.smezhnik) g.districts.push(createDistrict(g, false));
  for (let z = 0; z < rules.zones; z++) g.zones.push([enterPlace(g, z, newCase(g))]);
  dealOrders(g);                            // после всей раздачи: дела и запреты с приказами те же
  g.districts.forEach((d, seat) => d.open.forEach((c) => note(g, { kind: 'dealt', case: c, seat, zone: null })));
  g.zones.forEach((list, zone) => list.forEach((c) => note(g, { kind: 'dealt', case: c, seat: null, zone })));
  advance(g);
  return g;
}

// ── Ход ──

// Новое состояние; прежнее не меняется. Недопустимый ход — ошибка с причиной.
export function act(game: Game, move: Move): Game {
  const why = whyNot(game, move);
  if (why) throw new Error(`Ход «${move.kind}» недопустим: ${why}`);
  const g = copyGame(game);
  const ask = g.ask!;
  g.ask = null;
  g.answers++;
  if (ask.kind === 'turn') takeTurn(g, ask.seat, move);
  else if (ask.kind === 'take' && move.kind === 'take') {
    takeOrder(g, ask.seat, move.place);
    openCases(g, ask.seat);
  } else if (ask.kind === 'risk' && move.kind === 'risk') {
    note(g, { kind: 'riskAnswer', seat: ask.seat, take: move.take });
    if (move.take) roll(g, ask.seat, { for: 'risk' });
  } else if (ask.kind === 'rollSeal' && move.kind === 'seal') {
    if (move.use) changeSeals(g, ask.seat, -ask.cost, 'roll');
    finishRoll(g, ask.seat, ask.roll, ask.die, move.use);
  } else if (ask.kind === 'auditSeal' && move.kind === 'seal') {
    if (move.use) changeSeals(g, ask.seat, -1, 'audit');
    finishAudit(g, ask.seat, ask.by, !move.use);
  } else if (ask.kind === 'consent' && move.kind === 'consent') {
    answerNeighbour(g, ask, move.answer);
  }
  advance(g);
  return g;
}

// Ведёт партию до следующего вопроса или до конца.
function advance(g: Game): void {
  for (;;) {
    if (g.result || g.ask) return;
    if (checkInstantWin(g)) return;
    if (g.turn) {
      g.ask = { kind: 'turn', seat: g.turn.seat };
      return;
    }
    const step = g.queue.shift();
    if (step) runStep(g, step);
    else if (isLast(g)) finish(g);
    else startQuarter(g);
  }
}

function runStep(g: Game, step: Step): void {
  switch (step.do) {
    case 'audit': {
      const d = district(g, step.seat);
      if (d.folders + d.doors > 0) audit(g, step.seat, null);
      return;
    }
    case 'risk': {
      const card = g.event === null ? undefined : g.rules.events[g.event];
      if (card?.kind === 'risk') g.ask = { kind: 'risk', seat: step.seat, gain: card.gain, loss: card.loss };
      return;
    }
    case 'turn':
      startTurn(g, step.seat);
  }
}

// ── Квартал и событие ──

function startQuarter(g: Game): void {
  g.quarter++;
  const first = (g.quarter - 1) % g.players;
  const seats = Array.from({ length: g.players }, (_, i) => (first + i) % g.players);
  note(g, { kind: 'quarter', quarter: g.quarter, first });
  renewBoard(g);
  for (const d of g.districts) d.hosted = 0;
  wakePlaces(g, () => newCase(g));
  for (const seat of seats) changeSeals(g, seat, g.rules.numbers.sealsPerQuarter, 'quarter');
  if (isLast(g)) {
    g.event = null;
    note(g, { kind: 'finalAudit' });
    for (const seat of seats) g.queue.push({ do: 'audit', seat });
  } else {
    openEvent(g, seats);
  }
  for (const seat of seats) g.queue.push({ do: 'turn', seat });
}

function openEvent(g: Game, seats: readonly number[]): void {
  g.event = g.deck[g.quarter - 1] ?? null;
  const card = g.event === null ? undefined : g.rules.events[g.event];
  if (g.event === null || !card) return;
  note(g, { kind: 'event', card: g.event });
  if (card.kind === 'risk') {
    for (const seat of seats) g.queue.push({ do: 'risk', seat });
    return;
  }
  switch (card.event) {
    case 'redaction':
      redaction(g);
      return;
    case 'revision':
      for (const seat of seats) g.queue.push({ do: 'audit', seat });
      return;
    case 'seals':
      for (const seat of seats) changeSeals(g, seat, g.rules.numbers.eventSeals, 'event');
      return;
    case 'arrivals':
      for (const seat of seats) drawToDistrict(g, seat, newCase(g), null);
      return;
    case 'amnesty': {
      // Поровну — первая по порядку, как в расчёте.
      const zone = g.zones.reduce((best, z, i) => (z.length > g.zones[best]!.length ? i : best), 0);
      note(g, { kind: 'amnesty', zone, cases: g.zones[zone]!.map((c) => c.id) });
      g.zones[zone] = [];
      return;
    }
    case 'quiet':
    case 'short':
    case 'jubilee':
      return;                               // действуют весь квартал: смотрит тот, кого касается
  }
}

// Новая редакция: у половины участков, считая «Смежника», меняется один запрет.
function redaction(g: Game): void {
  const seats = g.districts.map((_, seat) => seat);
  for (const seat of sample(g.random, seats, Math.max(1, Math.floor(seats.length / 2)))) {
    const d = district(g, seat);
    const at = below(g.random, d.bans.length);
    const free = HABIT_IDS.filter((h) => !d.bans.includes(h));
    const removed = d.bans[at]!;
    const added = free[below(g.random, free.length)]!;
    d.bans[at] = added;
    const { open, residents } = d;
    d.open = [];
    d.residents = [];
    for (const c of [...open, ...residents]) putCase(d, c);
    // По номерам: на новом месте дело бывает уже без «Справки», то есть другой записью.
    const moved = (from: readonly Case[], to: readonly Case[]) => from.map((c) => c.id).filter((id) => to.some((c) => c.id === id));
    note(g, { kind: 'redaction', seat, removed, added, extra: moved(residents, d.open), lawful: moved(open, d.residents) });
  }
}

// ── Дела ──

function newPlan(g: Game) {
  return HABIT_IDS[below(g.random, HABIT_IDS.length)]!;
}

function newCase(g: Game): Case {
  const [a, b] = sample(g.random, HABIT_IDS, 2);
  const { thicknessDraw } = g.rules.numbers;
  const thickness = thicknessDraw[below(g.random, thicknessDraw.length)]!;
  return { id: g.nextCase++, habits: [a!, b!], thickness, signs: 0 };
}

function drawToDistrict(g: Game, seat: number, c: Case, crowded: number | null): void {
  const settled = putCase(district(g, seat), c);
  note(g, { kind: 'drawn', seat, case: c, zone: null, crowded, settled });
}

function drawCard(g: Game, seat: number): void {
  const c = newCase(g);
  if (next(g.random) >= g.rules.numbers.zoneShare) return drawToDistrict(g, seat, c, null);
  const zone = below(g.random, g.zones.length);
  const list = g.zones[zone]!;
  if (list.length >= g.rules.numbers.zoneCapacity) return drawToDistrict(g, seat, c, zone);
  list.push(enterPlace(g, zone, c));
  note(g, { kind: 'drawn', seat, case: c, zone, crowded: null, settled: false });
}

// Зверь убыл — любым способом: баллы, счёт убывших, личный план. Всё — участку seat, а ходит
// не всегда он: подпись по расписке закрывает дело кредитора. terms — на каких условиях переселён.
type Terms = 'free' | 'fee' | 'note' | 'candy';
// zone — место, откуда зверь убыл; null — с участка.
function close(g: Game, seat: number, c: Case, by: ClosedBy, zone: number | null, terms: Terms = 'free'): void {
  const { numbers } = g.rules;
  const d = district(g, seat);
  note(g, { kind: 'closed', seat, case: c, by });
  const moved = () => movedValue(g, c, zone, terms === 'candy' || terms === 'note' ? terms : 'plain');
  gain(g, seat, by === 'move' ? moved() : by === 'raid' ? raidValue(g, c) : caseValue(g, c), by);
  // Переселённое дело не закрыто, а передано соседу: юбилей архива его не считает.
  if (by !== 'move') gain(g, seat, jubileeValue(g, c), 'jubilee');
  if (by !== 'move') giveGift(g, seat, zone, c);
  d.departed++;
  if (d.plan && (c.habits.includes(d.plan) || (by !== 'move' && plansAll(g, zone))) && ++d.planDone >= numbers.planCases) {
    note(g, { kind: 'planDone', seat });
    gain(g, seat, numbers.planGain, 'plan');
    d.planDone = 0;
    d.plan = newPlan(g);
  }
}

function closeBy(g: Game, seat: number, id: number, by: ClosedBy): void {
  const { case: c, zone } = findCase(g, seat, id)!;
  takeCase(g, seat, id);
  close(g, seat, c, by, zone);
}

// ── Ход участка ──

// Приказ берут до новых дел, но уже в свой ход: g.turn стоит раньше вопроса, иначе за бота
// ответили бы вместе с картой квартала (openQuarter в party.ts). Тогда и запись о ходе — раньше
// дел, а без вопроса дела, как всегда, раньше неё.
function startTurn(g: Game, seat: number): void {
  const d = district(g, seat), first = takesOrder(g, seat);
  if (!first) openCases(g, seat);
  const { actionsPerTurn, eventFewerActions } = g.rules.numbers;
  const actions = Math.max(0, actionsPerTurn - d.fewerActions - (isEvent(g, 'short') ? eventFewerActions : 0));
  d.fewerActions = 0;
  g.turn = { seat, actions, signed: 0, specials: [], clean: true, refused: false, played: null };
  note(g, { kind: 'turn', seat, actions });
  if (first) askOrder(g, seat);
}

function openCases(g: Game, seat: number): void {
  for (let i = 0; i < g.rules.numbers.casesPerTurn; i++) drawCard(g, seat);
}

function endTurn(g: Game, seat: number): void {
  const d = district(g, seat);
  if (g.turn!.clean && d.open.length <= g.rules.numbers.openCasesForPennant) {
    const amount = stepGain(g.rules.ladders.pennants, d.streak);
    d.streak++;
    note(g, { kind: 'pennant', seat, streak: d.streak });
    gain(g, seat, amount, 'pennant');
  } else if (d.streak > 0) {
    note(g, { kind: 'streakLost', seat, streak: d.streak });
    d.streak = 0;
  }
  settleNote(g, seat);                      // после вымпела: долг ему не мешает
  g.turn = null;
}

function spend(g: Game, kind: Special): void {
  const turn = g.turn!, fee = extraFee(g);
  turn.specials.push(kind);
  turn.actions -= specialCost(g, kind);
  if (kind !== 'complaint') turn.clean = false;
  // «Задним числом» платят здесь, а не когда играют приказ: второго особого может и не быть.
  if (fee) gain(g, turn.seat, -fee, 'order');
}

function takeTurn(g: Game, seat: number, move: Move): void {
  switch (move.kind) {
    case 'end':
      return endTurn(g, seat);
    case 'sign': {
      const turn = g.turn!;
      turn.actions--;
      turn.signed++;
      const { case: c } = findCase(g, seat, move.case)!;
      return putSigns(g, seat, { ...c, signs: c.signs + 1 });
    }
    case 'force':
      spend(g, 'force');
      return roll(g, seat, { for: 'force', case: move.case });
    case 'meeting':
      spend(g, 'meeting');
      return roll(g, seat, { for: 'meeting', cases: [...move.cases] });
    case 'raid':
      spend(g, 'raid');
      return roll(g, seat, { for: 'raid', zone: move.zone });
    case 'move':
      return askNeighbour(g, seat, move.to, move.case, move.note ? { note: true } : {});
    case 'repay':
      return repay(g, seat, move.case);
    case 'folder': {
      spend(g, 'folder');
      const folders = ++district(g, seat).folders;
      return note(g, { kind: 'folder', seat, folders });
    }
    case 'door': {
      const d = district(g, seat);
      spend(g, 'door');
      d.doors++;
      if (move.folder) d.safe++;
      note(g, { kind: 'door', seat });
      return note(g, { kind: 'safe', seat, folder: move.folder, folders: d.safe });
    }
    case 'complaint':
      spend(g, 'complaint');
      note(g, { kind: 'complaint', seat, target: move.target, safe: move.safe });
      return move.safe ? roll(g, seat, { for: 'safe', target: move.target }) : audit(g, move.target, seat);
    case 'send': {
      spend(g, 'send');
      const c = leavePlace(takeCase(g, seat, move.case));
      district(g, move.to).open.push(c);
      return note(g, { kind: 'sent', seat, to: move.to, case: c.id });
    }
    case 'play': {
      // Приказ с просьбой пока на руке: сыграет его согласие.
      if (isFavour(move)) return askNeighbour(g, seat, move.to, move.case, { order: move.order });
      // Сняли лишнюю подпись, а остальные собраны — дело закрыто тут же.
      const ready = playOrder(g, seat, move);
      if (ready) close(g, seat, ready, 'sign', null);
      return;
    }
  }
}

// ── Просьба к соседу ──

function askNeighbour(g: Game, seat: number, to: number, id: number, terms: { note?: true; order?: Favour }): void {
  note(g, { kind: 'asked', seat, to, case: id, ...terms });
  if (isSmezhnik(g, to)) return relocate(g, seat, to, id, terms.order === 'candy' ? 'candy' : 'fee');
  g.ask = { kind: 'consent', seat: to, from: seat, case: id, ...terms };
}

function answerNeighbour(g: Game, ask: Extract<Ask, { kind: 'consent' }>, answer: ConsentAnswer): void {
  const { seat: to, from: seat, case: id, order } = ask;
  note(g, { kind: 'consent', seat: to, from: seat, case: id, answer, ...(order ? { order } : {}) });
  if (answer === 'refuse' || answer === 'noDeal') g.turn!.refused = true;
  else if (order === 'trip') signByTrip(g, seat, to, id);
  // «За печать» на просьбу под расписку — печать вместо неё, и сделка обычная.
  else relocate(g, seat, to, id, order ?? (answer === 'fee' ? 'fee' : ask.note ? 'note' : 'free'));
}

// «Командировка»: сосед подписал дело участка seat, а тот ему должен — как под расписку.
function signByTrip(g: Game, seat: number, to: number, id: number): void {
  spendOrder(g, seat, 'trip');
  note(g, { kind: 'played', seat, order: 'trip', to, case: id });
  giveNote(g, seat, to);
  const { case: c } = findCase(g, seat, id)!;
  putSigns(g, seat, { ...c, signs: c.signs + g.rules.numbers.tripSigns });
}

// Подпись легла на дело участка seat; последняя — дело закрыто.
function putSigns(g: Game, seat: number, signed: Case): void {
  note(g, { kind: 'signed', seat, case: signed.id, signs: signed.signs });
  if (signsToGo(signed)) return replaceCase(g, seat, signed);
  const { zone } = findCase(g, seat, signed.id)!;
  takeCase(g, seat, signed.id);
  close(g, seat, signed, 'sign', zone);
}

function giveNote(g: Game, seat: number, to: number): void {
  district(g, seat).owes = { to, quarter: g.quarter + 1 }; // следующий ход — в следующем квартале
}

function relocate(g: Game, seat: number, to: number, id: number, terms: Terms): void {
  if (terms === 'candy') {
    spendOrder(g, seat, 'candy');
    note(g, { kind: 'played', seat, order: 'candy', to, case: id });
  }
  spend(g, 'move');
  const me = district(g, seat), host = district(g, to), fee = terms === 'fee', noted = terms === 'note', { zone } = findCase(g, seat, id)!;
  const c = takeCase(g, seat, id);
  note(g, { kind: 'moved', seat, to, case: id, fee, ...(noted ? { note: true } : {}) });
  if (fee) changeSeals(g, seat, -1, 'fee');
  host.hosted++;
  host.residents.push({ ...withoutExtra(leavePlace(c)), signs: 0 }); // на новом месте дело заводят с чистого листа
  me.contracts++;
  if (noted) giveNote(g, seat, to);
  close(g, seat, c, 'move', zone, terms);
  if (isSmezhnik(g, to)) return;            // автомат: ни баллов, ни печатей
  gain(g, to, g.rules.numbers.hostGain, 'host');
  if (fee) changeSeals(g, to, 1, 'fee');
  if (terms === 'candy') changeSeals(g, to, g.rules.numbers.candySeals, 'order');
}

// ── Расписка ──

// Обещанная подпись: дело — кредитора, баллы за него — тоже ему.
function repay(g: Game, seat: number, id: number): void {
  const me = district(g, seat), { to } = me.owes!, c = findCase(g, to, id)!.case;
  g.turn!.actions--;
  me.owes = null;
  const signed: Case = { ...c, signs: c.signs + 1 };
  note(g, { kind: 'repaid', seat, to, case: id, signs: signed.signs });
  if (signsToGo(signed)) return replaceCase(g, to, signed);
  takeCase(g, to, id);
  close(g, to, signed, 'sign', null);
}

// Сколько действий досталось на этот ход: в turn — уже остаток, начальное число — в журнале.
export function actionsGiven(g: Game): number {
  for (let i = g.log.length - 1; i >= 0; i--) {
    const e = g.log[i]!;
    if (e.kind === 'turn') return e.actions;
  }
  return 0;
}

// Конец хода должника: срок вышел — расписка гаснет, ждёт ещё ход или кончается иском.
function settleNote(g: Game, seat: number): void {
  const d = district(g, seat), { owes } = d;
  if (!owes || owes.quarter > g.quarter) return;
  const idle = actionsGiven(g) === 0;
  if (idle && !isLast(g) && district(g, owes.to).open.length) {
    d.owes = { to: owes.to, quarter: g.quarter + 1 };
    return;
  }
  d.owes = null;
  if (idle || !district(g, owes.to).open.length) return note(g, { kind: 'noteVoid', seat, to: owes.to });
  sue(g, seat, owes.to);
}

function sue(g: Game, seat: number, to: number): void {
  const { suitFee, suitGain, suitLastFee, penaltyFee, penaltyGain, penaltyVetoQuarters } = g.rules.numbers;
  const d = district(g, seat), card = isLast(g) ? null : openCard(g, g.rules.penalty);
  d.branded = true;
  note(g, { kind: 'sued', seat, to, card });
  gain(g, seat, -suitFee, 'suit');
  gain(g, to, suitGain, 'suit');
  if (card === null) return gain(g, seat, -suitLastFee, 'suit');
  switch (g.rules.penalty[card]!.kind) {
    case 'seal':
      return d.seals > 0 ? changeSeals(g, seat, -1, 'suit') : gain(g, seat, -penaltyFee, 'suit');
    case 'freeze':
      for (const kind of ['force', 'meeting'] as const) d.veto[kind] = Math.max(d.veto[kind] ?? 0, g.quarter + penaltyVetoQuarters);
      return;
    case 'bonus':
      gain(g, seat, -penaltyFee, 'suit');
      return gain(g, to, penaltyGain, 'suit');
  }
}

// ── Кубик ──

const signsOn = (cases: readonly Case[]): number => cases.reduce((sum, c) => sum + c.signs, 0);

export function rollFrom(g: Game, what: RollFor['for']): number {
  const { successFrom, meetingFrom, raidFrom, safeFrom } = g.rules.numbers;
  return what === 'meeting' ? meetingFrom : what === 'raid' ? raidFrom : what === 'safe' ? safeFrom : successFrom;
}

// Прибавка до броска: подписи на делах, которые закрывают.
export function rollBonus(g: Game, seat: number, what: RollFor): number {
  switch (what.for) {
    case 'force': {
      const { case: c, zone } = findCase(g, seat, what.case)!;
      return c.signs + placeForceBonus(g, zone);
    }
    case 'meeting':
      return signsOn(what.cases.map((id) => findCase(g, seat, id)!.case));
    case 'raid':
      return Math.min(g.rules.numbers.raidSigns, signsOn(raidCases(g, seat, what.zone)));
    case 'risk':
    case 'safe':
      return 0;
  }
}

// Сколько печатей не хватает до успеха: 0 — успех, Infinity — чистая 1, печать не спасёт.
const sealsShort = (g: Game, what: RollFor['for'], bonus: number, die: number): number =>
  (die === 1 ? Infinity : Math.max(0, rollFrom(g, what) - bonus - die));

// Доля граней, на которых бросок удастся, если доплатить не больше seals печатей.
export function rollChance(g: Game, what: RollFor['for'], bonus: number, seals: number): number {
  const spare = Math.min(g.rules.numbers.sealsPerRoll, seals);
  let good = 0;
  for (let die = 1; die <= DIE_FACES; die++) if (sealsShort(g, what, bonus, die) <= spare) good++;
  return good / DIE_FACES;
}

function roll(g: Game, seat: number, what: RollFor): void {
  const bonus = rollBonus(g, seat, what);
  const die = rollDie(g.random);
  note(g, { kind: 'roll', seat, what: what.for, die, bonus });
  const cost = sealsShort(g, what.for, bonus, die);
  if (cost > 0 && cost <= Math.min(g.rules.numbers.sealsPerRoll, district(g, seat).seals)) {
    g.ask = { kind: 'rollSeal', seat, die, bonus, cost, roll: what };
    return;
  }
  finishRoll(g, seat, what, die, cost === 0);
}

function finishRoll(g: Game, seat: number, what: RollFor, die: number, success: boolean): void {
  note(g, { kind: 'rollResult', seat, what: what.for, success });
  switch (what.for) {
    case 'risk': {
      const card = g.rules.events[g.event!];
      if (card?.kind === 'risk') gain(g, seat, success ? card.gain : -card.loss, 'risk');
      return;
    }
    case 'force':
      if (!success) return court(g, seat, what.case, die === 1);
      closeBy(g, seat, what.case, 'force');
      gain(g, seat, g.rules.numbers.forceBonus, 'record');
      district(g, seat).forced++;
      return;
    case 'meeting':
      if (!success) return consequence(g, seat, what.cases);
      for (const id of what.cases) closeBy(g, seat, id, 'meeting');
      return;
    case 'raid':
      if (!success) return raidFailed(g, seat, what.zone);
      for (const { id } of raidCases(g, seat, what.zone)) closeBy(g, seat, id, 'raid');
      return;
    case 'safe': {
      const { safeGain, safeSorry } = g.rules.numbers;
      const lost = success ? openSafe(g, what.target, seat) : 0;
      if (lost) return gain(g, seat, safeGain * lost, 'complaint');
      if (success) gain(g, what.target, safeSorry, 'complaint');
      return settleComplaint(g, seat, false);
    }
  }
}

// Карта открывается и возвращается в колоду: колода не кончается.
function openCard(g: Game, cards: readonly { count: number }[]): number {
  let at = below(g.random, cards.reduce((sum, c) => sum + c.count, 0));
  return cards.findIndex((c) => (at -= c.count) < 0);
}

function court(g: Game, seat: number, id: number, lost: boolean): void {
  const d = district(g, seat);
  const card = openCard(g, g.rules.court);
  const { veto } = g.rules.court[card]!;
  const until = Math.max(d.veto[veto] ?? 0, g.quarter + (lost ? g.rules.numbers.vetoQuartersLost : g.rules.numbers.vetoQuarters));
  d.veto[veto] = until;
  note(g, { kind: 'court', seat, card, until, case: id, lost });
  gain(g, seat, -g.rules.numbers.courtFee, 'court');
  if (lost) takeCase(g, seat, id);          // зверь выиграл дело и остаётся
  else replaceCase(g, seat, { ...findCase(g, seat, id)!.case, signs: 0 });
}

function consequence(g: Game, seat: number, cases: readonly number[]): void {
  const d = district(g, seat);
  const card = openCard(g, g.rules.consequences);
  const { kind } = g.rules.consequences[card]!;
  const { consequenceFee: fee, consequenceBigFee, consequenceActions, maxThickness } = g.rules.numbers;
  const best = cases.map((id) => findCase(g, seat, id)!.case).reduce((a, b) => (caseValue(g, b) > caseValue(g, a) ? b : a));
  note(g, { kind: 'consequence', seat, card, case: kind === 'thicker' ? best.id : null });
  switch (kind) {
    case 'fee1':
      return gain(g, seat, -fee, 'consequence');
    case 'fee2':
      return gain(g, seat, -consequenceBigFee, 'consequence');
    case 'seal':
      return d.seals > 0 ? changeSeals(g, seat, -1, 'consequence') : gain(g, seat, -fee, 'consequence');
    case 'thicker':
      return replaceCase(g, seat, { ...best, thickness: Math.min(maxThickness, best.thickness + 1) });
    case 'action':
      d.fewerActions += consequenceActions;
      return;
    case 'neighbour':
      gain(g, seat, -fee, 'consequence');
      return gain(g, (seat + 1) % g.players, fee, 'consequence');
    case 'nothing':
      return;
  }
}

// Вынесли сам отдел: баллы, печати, стул начальника, сейф. Подписи на делах стёрты.
function raidFailed(g: Game, seat: number, zone: number): void {
  const { raidFee, raidFewerActions } = g.rules.numbers;
  const d = district(g, seat);
  note(g, { kind: 'raidFailed', seat, zone, seals: d.seals });
  gain(g, seat, -raidFee, 'raidFailed');
  changeSeals(g, seat, -d.seals, 'raidFailed');
  d.fewerActions += raidFewerActions;
  for (const c of raidCases(g, seat, zone)) if (c.signs) replaceCase(g, seat, { ...c, signs: 0 });
  if (d.doors > 0) openSafe(g, seat, null);
}

// ── Проверка приписок ──

// Сейф вскрыт: пропадает всё, и штраф за каждую папку. Ответ — сколько их было.
function openSafe(g: Game, seat: number, by: number | null): number {
  const d = district(g, seat);
  const lost = d.safe;
  d.safe = 0;
  d.doors = 0;
  note(g, { kind: 'safeOpened', seat, by, lost });
  gain(g, seat, -g.rules.numbers.safeFee * lost, 'safe');
  return lost;
}

function settleComplaint(g: Game, by: number, success: boolean): void {
  const { complaintGain, complaintFee } = g.rules.numbers;
  gain(g, by, success ? complaintGain : -complaintFee, 'complaint');
}

// Что скажет проверка отчёта на этой грани; close — ещё можно отбиться печатью.
function auditSays(g: Game, folders: number, die: number): 'clean' | 'close' | 'caught' {
  const { auditFrom, auditSure } = g.rules.numbers, sum = die + folders - 1;
  if (die === 1 || sum < auditFrom || folders < 1) return 'clean';
  return sum === auditFrom && die < auditSure ? 'close' : 'caught';
}

export interface AuditOdds {
  from: number | null;                      // с какого числа ловят; null — ловить не на чем
  plain: number;                            // доля граней
  sealed: number;                           // …если хозяин отобьётся печатью
}

export function auditOdds(g: Game, folders: number): AuditOdds {
  const says = Array.from({ length: DIE_FACES }, (_, i) => auditSays(g, folders, i + 1));
  const first = says.findIndex((word) => word !== 'clean');
  return {
    from: first < 0 ? null : first + 1,
    plain: says.filter((word) => word !== 'clean').length / DIE_FACES,
    sealed: says.filter((word) => word === 'caught').length / DIE_FACES,
  };
}

// Сколько папок изымут из отчёта, если поймают.
export const auditLoss = (folders: number): number => Math.max(1, Math.floor(folders / 2));

// by — кто нажаловался; null — ревизия или годовая сверка.
function audit(g: Game, seat: number, by: number | null): void {
  const d = district(g, seat);
  const die = rollDie(g.random);
  note(g, { kind: 'audit', seat, by, die, folders: d.folders });
  const says = auditSays(g, d.folders, die);
  // Нашли сейф с папками — жалоба подтвердилась, даже если отчёт чист.
  const found = die >= g.rules.numbers.auditSure && d.doors > 0 && openSafe(g, seat, by) > 0;
  if (says === 'clean') return finishAudit(g, seat, by, false, found);
  if (says === 'close' && d.seals > 0) {
    g.ask = { kind: 'auditSeal', seat, die, by };
    return;
  }
  finishAudit(g, seat, by, true);
}

function finishAudit(g: Game, seat: number, by: number | null, caught: boolean, found = false): void {
  const { numbers } = g.rules;
  const d = district(g, seat);
  const lost = caught ? auditLoss(d.folders) : 0;
  d.folders -= lost;
  note(g, { kind: 'auditResult', seat, caught, lost });
  if (caught) gain(g, seat, -numbers.auditFee, 'audit');
  if (by !== null) settleComplaint(g, by, caught || found);
}

// ── Конец партии ──

function finish(g: Game): void {
  for (let seat = 0; seat < g.players; seat++) for (const [why, amount] of yearEnd(g, seat)) gain(g, seat, amount, why);
  settle(g, null);
}

// Сумма, затем убывшие, затем печати, затем жребий.
function settle(g: Game, instant: number | null): void {
  burnHands(g);
  const rows = g.districts.slice(0, g.players)
    .map((d, seat) => ({ seat, points: d.points, departed: d.departed, seals: d.seals, lot: next(g.random) }));
  const keys = ['points', 'departed', 'seals', 'lot'] as const;
  rows.sort((a, b) => Number(b.seat === instant) - Number(a.seat === instant)
    || b.points - a.points || b.departed - a.departed || b.seals - a.seals || b.lot - a.lot);
  const [first, second] = [rows[0]!, rows[1]!];
  const by: DecidedBy = instant === null ? keys.find((k) => first[k] !== second[k]) ?? 'lot' : 'instant';
  g.result = { winner: first.seat, order: rows.map((r) => r.seat), by };
  g.queue = [];
  g.turn = null;
  g.ask = null;
  note(g, { kind: 'finish', winner: first.seat, by });
}

// У-01, другой ответ: путь пройден — партия кончена сразу, без годового отчёта.
function checkInstantWin(g: Game): boolean {
  const win = g.rules.options.instantWin;
  if (!win) return false;
  const reached = (d: District) =>
    d.contracts >= (win.contracts ?? Infinity) || d.streak >= (win.pennants ?? Infinity)
    || d.folders + d.safe >= (win.folders ?? Infinity) || d.forced >= (win.forced ?? Infinity);
  const seat = g.districts.findIndex((d, i) => i < g.players && reached(d));
  if (seat < 0) return false;
  settle(g, seat);
  return true;
}
