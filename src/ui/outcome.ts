// Бросок словами и числами: что на кону — до него, что вышло — после. Экрана здесь нет;
// шансы и числа — у правил, случившееся — из журнала.

import { CASE_LOST, CONSEQUENCES, COURT, RAID, type ConsequenceKind } from '../data/court.ts';
import { EVENTS, type RiskCard } from '../data/events.ts';
import { RISK_TEXTS } from '../data/risk.ts';
import { ME, mySealAsk } from '../party.ts';
import { rollBonus, rollChance, rollFrom } from '../rules/game.ts';
import { extraFee, raidCases } from '../rules/moves.ts';
import { caseValue, district, findCase, jubileeValue, raidValue, signsNeeded } from '../rules/state.ts';
import type { Case, Game, LogEntry, Move, Numbers, PointsFor, Venture } from '../rules/types.ts';
import { THICKNESS } from './case.ts';
import { opening } from './log.ts';
import { feeLoss, feePaid, feeTerm } from './order-words.ts';
import { firstCase, pick } from './papers.ts';
import { details } from './quarter.ts';
import { caseText, chief, count, plural, points, until } from './words.ts';

// Слагаемое: beast — за убывшего зверя, plan — за личный план.
export interface Term { label: string; amount: number; beast?: boolean; plan?: boolean }

export const total = (terms: readonly Term[]): number => terms.reduce((sum, t) => sum + t.amount, 0);

const JUBILEE = 'Юбилей архива', RECORD = 'За рекордный срок';

export function toMove(bet: Venture): Move {
  switch (bet.for) {
    case 'risk':
      return { kind: 'risk', take: true };
    case 'force':
      return { kind: 'force', case: bet.case };
    case 'meeting':
      return { kind: 'meeting', cases: bet.cases };
    case 'raid':
      return { kind: 'raid', zone: bet.zone };
  }
}

// Карта квартала, если она рисковая: слова — из таблицы.
const riskCard = (g: Game): RiskCard => EVENTS[g.event!] as RiskCard;
export const betTitle = (g: Game, bet: Venture): string => (bet.for === 'risk' ? riskCard(g).title : RISK_TEXTS[bet.for].title);

// Дела, которые закроет бросок; рисковая карта дел не касается.
export function betCases(g: Game, bet: Venture): readonly Case[] {
  if (bet.for === 'risk') return [];
  return bet.for === 'raid' ? raidCases(g, ME, bet.zone)
    : (bet.for === 'force' ? [bet.case] : bet.cases).map((id) => findCase(g, ME, id)!.case);
}

const signsOn = (cases: readonly Case[]): number => cases.reduce((sum, c) => sum + c.signs, 0);
const worthOf = (g: Game, bet: Venture, c: Case): number => (bet.for === 'raid' ? raidValue(g, c) : caseValue(g, c));
const fewerActions = (n: number): string => `−${n} ${plural(n, 'действие', 'действия', 'действий')} в следующий ход`;

// ── До броска ──

export interface Stakes {
  cases: readonly { case: Case; amount: number }[];
  extra: Term[];                            // сверх цены дел
  total: number;
  losses: string[];
  from: number;                             // успех с этого числа — вместе с подписями
  signs: number;                            // подписей на делах
  bonus: number;                            // …и сколько из них в счёт
  plain: number;                            // шанс без печати, доля
  sealed: number | null;                    // с печатью; null — печати нет
}

const riskRule = (g: Game): { gain: number; loss: number } => {
  const card = g.rules.events[g.event!];
  return card?.kind === 'risk' ? card : { gain: 0, loss: 0 };
};

export function stakes(g: Game, bet: Venture): Stakes {
  const list = betCases(g, bet), me = district(g, ME);
  const cases = list.map((c) => ({ case: c, amount: worthOf(g, bet, c) }));
  const jubilee = list.reduce((sum, c) => sum + jubileeValue(g, c), 0);
  const extra: Term[] = [
    ...(bet.for === 'risk' ? [{ label: betTitle(g, bet), amount: riskRule(g).gain }] : []),
    ...(bet.for === 'force' ? [{ label: RECORD, amount: g.rules.numbers.forceBonus }] : []),
    ...(jubilee ? [{ label: JUBILEE, amount: jubilee }] : []),
    ...(bet.for === 'risk' ? [] : feeTerm(extraFee(g))),
  ];
  const bonus = rollBonus(g, ME, bet);
  return {
    cases, extra, bonus,
    total: cases.reduce((sum, c) => sum + c.amount, total(extra)),
    losses: [...losses(g, bet, list), ...(bet.for === 'risk' ? [] : feeLoss(extraFee(g)))],
    from: rollFrom(g, bet.for),
    signs: signsOn(list),
    plain: rollChance(g, bet.for, bonus, 0),
    sealed: me.seals > 0 ? rollChance(g, bet.for, bonus, me.seals) : null,
  };
}

function losses(g: Game, bet: Venture, cases: readonly Case[]): string[] {
  const n = g.rules.numbers, me = district(g, ME), signs = signsOn(cases);
  const veto = (quarters: number) => until(g.quarter + quarters, g.rules.quarters);
  switch (bet.for) {
    case 'risk':
      return [points(-riskRule(g).loss)];
    case 'force':
      return [
        points(-n.courtFee),
        ...(signs ? [`Подписи на деле сгорят — ${signs}`] : []),
        `Суд, что-то одно: ${COURT.map((c) => c.title.toLowerCase()).join(', ')} — ${veto(n.vetoQuarters)}`,
        // Кубик уже остановился, и на нём не 1.
        ...(mySealAsk(g) ? [] : [`Выпадет 1 — зверь выиграл дело: баллов за него нет, вето — ${veto(n.vetoQuartersLost)}`]),
      ];
    case 'meeting':
      return [`Карта последствия, одна из ${CONSEQUENCES.reduce((sum, c) => sum + c.count, 0)}: `
        + `${CONSEQUENCES.map((c) => consequenceWords(c.kind, n)).join('; ')}`];
    case 'raid':
      return [
        points(-n.raidFee),
        ...(me.seals ? [`Все печати — ${me.seals}`] : []),
        ...(signs ? [`Подписи на этих делах — ${signs}`] : []),
        fewerActions(n.raidFewerActions),
        ...(me.safe ? [`Папки из вашего сейфа — ${me.safe}, и ещё ${points(-n.safeFee * me.safe)}`] : []),
      ];
  }
}

function consequenceWords(kind: ConsequenceKind, n: Numbers): string {
  switch (kind) {
    case 'fee1':
      return points(-n.consequenceFee);
    case 'fee2':
      return points(-n.consequenceBigFee);
    case 'seal':
      return `−1 печать, а нет её — ${points(-n.consequenceFee)}`;
    case 'thicker':
      return 'самое ценное дело толще на подпись';
    case 'action':
      return fewerActions(n.consequenceActions);
    case 'neighbour':
      return `${points(-n.consequenceFee)}, соседу ${points(n.consequenceFee)}`;
    case 'nothing':
      return 'обошлось';
  }
}

// ── После броска ──

export interface Outcome {
  bet: Venture;
  success: boolean;
  lost: boolean;                            // зверь выиграл дело
  die: number;
  roll: string;                             // как сложился бросок
  title: string;
  lines: string[];
  card: { title: string; text: string } | null; // карта суда или последствия
  terms: Term[];                            // за что баллы
  changes: string[];                        // что потеряно
  gone: Map<number, number>;                // закрытые дела и что дало каждое
}

// Где в журнале последний бросок человека.
function lastRoll(log: readonly LogEntry[]): number {
  let from = log.length - 1;
  for (let e = log[from]; e && !(e.kind === 'roll' && e.seat === ME); ) e = log[--from];
  return Math.max(0, from);
}

export function rollWords(die: number, bonus: number, seals: number, from: number): string {
  if (die === 1) return 'Чистая 1 — всегда провал';
  return [`Выпало ${die}`, ...(bonus ? [`подписи +${bonus}`] : []), ...(seals ? [`печать +${seals}`] : []), `успех с ${from}`].join(', ');
}

// before — партия до ответа, который решил бросок; after — после.
export function outcome(before: Game, after: Game, bet: Venture): Outcome {
  const from = lastRoll(after.log), entries = after.log.slice(from), fee = feePaid(after.log, from);
  const find = <K extends LogEntry['kind']>(kind: K) =>
    entries.find((e): e is Extract<LogEntry, { kind: K }> => e.kind === kind);
  const cases = betCases(before, bet);
  const { die, bonus } = find('roll')!, { success } = find('rollResult')!;
  const paid = entries.reduce((sum, e) => (e.kind === 'seals' && e.seat === ME && e.why === 'roll' ? sum - e.amount : sum), 0);
  const mine = (why: PointsFor) => entries.reduce((sum, e) => (e.kind === 'points' && e.seat === ME && e.why === why ? sum + e.amount : sum), 0);
  const out: Outcome = {
    bet, success, die, lost: false,
    roll: rollWords(die, bonus, paid, rollFrom(after, bet.for)),
    title: '', lines: [],
    card: null, terms: [], changes: [], gone: new Map(),
  };
  if (bet.for === 'risk') {
    out.title = success ? 'Удалось' : 'Сорвалось';
    // Соседи отвечают на ту же карту: их исход — тут же.
    out.lines.push(riskCard(before)[success ? 'done' : 'failed'], ...details(after, opening(after)));
    if (success) out.terms.push({ label: betTitle(before, bet), amount: mine('risk') });
    else out.changes.push(points(mine('risk')));
    return out;
  }
  out.lines.push(storyLine(after, bet.for, success));
  if (success) {
    out.title = bet.for === 'force' ? 'Дело закрыто' : bet.for === 'meeting' ? 'Собрание удалось' : RAID.done.title;
    if (bet.for === 'raid') out.lines.unshift(RAID.done.text);
    collect(after, entries, out);
    out.terms.push(...feeTerm(fee));
    return out;
  }

  const signs = signsOn(cases);
  const fewer = district(after, ME).fewerActions - district(before, ME).fewerActions;
  if (bet.for === 'force') {
    const { card, lost, until: quarter } = find('court')!;
    const { title, text } = COURT[card]!;
    out.lost = lost;
    out.title = lost ? CASE_LOST.title : 'Суд';
    if (lost) out.lines.push(CASE_LOST.text);
    out.card = { title, text };
    out.changes.push(points(mine('court')),
      ...(lost ? ['Дело закрыто без баллов'] : signs ? [`Подписи на деле сгорели — ${signs}`] : []),
      `${title} — ${until(quarter, after.rules.quarters)}`);
  } else if (bet.for === 'meeting') {
    const { card, case: id } = find('consequence')!;
    out.title = 'Собрание не удалось';
    out.card = CONSEQUENCES[card]!;
    const fee = mine('consequence');
    if (fee) out.changes.push(points(fee));
    for (const e of entries) {
      if (e.kind === 'seals' && e.why === 'consequence') out.changes.push(`Печатей ${count(e.amount)}`);
      if (e.kind === 'points' && e.seat !== ME) out.changes.push(`${chief(e.seat, after)}: ${points(e.amount)}`);
    }
    const thicker = id === null ? null : findCase(after, ME, id);
    if (thicker) out.changes.push(`${caseText(after, thicker.case).name}: дело теперь ${THICKNESS[thicker.case.thickness]}, подписей нужно ${signsNeeded(thicker.case)}`);
    if (fewer) out.changes.push(fewerActions(fewer));
    if (!out.changes.length) out.changes.push('Ничего не изменилось');
  } else {
    const { seals } = find('raidFailed')!, opened = find('safeOpened');
    out.title = RAID.failed.title;
    out.lines.push(RAID.failed.text);
    out.changes.push(points(mine('raidFailed')),
      ...(seals ? [`Печатей унесли — ${seals}`] : []),
      ...(signs ? [`Подписей стёрто — ${signs}`] : []),
      `Стул начальника: ${fewerActions(fewer)}`,
      ...(opened ? [opened.lost ? `Сейф вскрыт: папок пропало — ${opened.lost}, ${points(mine('safe'))}` : 'Сейф вскрыт, а он пуст'] : []),
      'Дела остались на месте, без подписей');
  }
  out.changes.push(...feeLoss(fee));
  return out;
}

// Рассказ о последнем моём броске: такие же исходы за партию берут строки по кругу.
function storyLine(g: Game, what: keyof typeof RISK_TEXTS, success: boolean): string {
  const same = g.log.filter((e) => e.kind === 'rollResult' && e.seat === ME && e.what === what && e.success === success).length;
  return pick(RISK_TEXTS[what][success ? 'done' : 'failed'], firstCase(g) + same);
}

// Баллы идут сразу за делом, которое их дало.
function collect(g: Game, entries: readonly LogEntry[], out: Outcome): void {
  let now: Case | null = null;
  for (const e of entries) {
    if (e.kind === 'closed') {
      now = e.case;
      out.gone.set(now.id, 0);
    } else if (e.kind === 'points' && e.seat === ME && now) {
      out.gone.set(now.id, out.gone.get(now.id)! + e.amount);
      const extra = e.why === 'jubilee' ? JUBILEE : e.why === 'plan' ? 'Личный план' : e.why === 'record' ? RECORD : null;
      out.terms.push({
        label: extra ?? `${caseText(g, now).name}, ${THICKNESS[now.thickness]}`,
        amount: e.amount, beast: extra === null, plan: e.why === 'plan',
      });
    }
  }
}
