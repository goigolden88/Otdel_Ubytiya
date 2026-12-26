// Карта квартала словами: что она меняет и кого коснулась. Экрана здесь нет. Случившееся —
// из журнала, числа — из правил партии, поэтому слова не расходятся с состоянием.

import { EVENTS, FINAL_AUDIT } from '../data/events.ts';
import { HABITS } from '../data/habits.ts';
import { TABLES } from '../data/tables.ts';
import { ME } from '../party.ts';
import { isEvent, isLast, isThick } from '../rules/state.ts';
import type { Case, Game, LogEntry } from '../rules/types.ts';
import { casesOf, opening, sum, type Entry } from './log.ts';
import { caseText, chief, place, plural, points, signed } from './words.ts';

export interface QuarterCard {
  title: string;
  text: string;
  rule: string;                             // что меняется
  details: string[];                        // кого коснулось: участки, дела, исходы
}

export function quarterCard(g: Game, me = ME): QuarterCard | null {
  const card = g.event !== null ? EVENTS[g.event] : isLast(g) ? FINAL_AUDIT : undefined;
  if (!card) return null;
  const entries = opening(g);
  return { title: card.title, text: card.text, rule: rule(g, entries), details: details(g, entries, me) };
}

// ── Что меняется ──

function rule(g: Game, entries: readonly LogEntry[]): string {
  const n = g.rules.numbers, card = g.event === null ? undefined : g.rules.events[g.event];
  if (!card) return 'Проверка приписок у всех, как при ревизии. Новых приписок и кляуз в этом квартале нет, после ходов — подсчёт за год';
  if (card.kind === 'risk') return `Удастся: ${points(card.gain)}. Сорвётся: ${points(-card.loss)}. Отказ бесплатен`;
  switch (card.event) {
    case 'redaction': {
      const changed = entries.filter((e) => e.kind === 'redaction').length;
      return `Один запрет сменился на ${changed} ${plural(changed, 'участке', 'участках', 'участках')} из ${g.districts.length}. `
        + 'У кого запрещённая привычка — теперь «лишний», у кого её больше нет — законен. Подписи на делах остались';
    }
    case 'revision':
      return `Проверка приписок у всех: бросок и папки отчёта сверх первой. ${n.auditFrom} и больше — поймали: половина папок долой и ${points(-n.auditFee)}`;
    case 'seals':
      return `Каждому участку ещё ${signed(n.eventSeals)} печать. Больше ${n.maxSeals} не хранят`;
    case 'arrivals':
      return 'Каждому участку — по одному делу сверх обычных';
    case 'quiet':
      return 'До конца квартала никому нельзя: выезд без бумаг, собрание жильцов, самовывоз картотеки';
    case 'short':
      return `До конца квартала у каждого на ${n.eventFewerActions} действие меньше: ${n.actionsPerTurn - n.eventFewerActions} вместо ${n.actionsPerTurn}`;
    case 'amnesty':
      return 'Самая полная зона пустеет, баллов за это никому';
    case 'jubilee':
      return `До конца квартала каждое закрытое толстое дело — ещё ${points(n.jubileeGain)}. Переселение не в счёт`;
  }
}

// ── Кого коснулось ──

const beasts = (cases: ReadonlyMap<number, Case>, ids: readonly number[]): string =>
  ids.map((id) => { const c = cases.get(id); return c ? caseText(c).name : `дело № ${id}`; }).join(', ');

function redactionWords(e: Entry<'redaction'>, cases: ReadonlyMap<number, Case>): string {
  const { extra = [], lawful = [] } = e;
  return [
    `запрет «${HABITS[e.removed].short}» сменился на «${HABITS[e.added].short}»`,
    ...(extra.length ? [`теперь ${extra.length > 1 ? '«лишние»' : '«лишний»'} — ${beasts(cases, extra)}`] : []),
    ...(lawful.length ? [`теперь ${lawful.length > 1 ? 'законны' : 'законен'} — ${beasts(cases, lawful)}`] : []),
    ...(extra.length + lawful.length ? [] : ['дела и жильцы прежние']),
  ].join('; ');
}

const cameWords = (e: Entry<'drawn'>): string => `${caseText(e.case).name} — ${e.settled ? 'законен, поселился' : '«лишний»'}`;

// entries — начало любого квартала: протокол рассказывает и о прошлых.
export function details(g: Game, entries: readonly LogEntry[], me = ME): string[] {
  const cases = casesOf(g.log);
  const who = (seat: number) => chief(seat, g.players);
  const where = (seat: number) => `${place(seat, g.players)}${seat === me ? ' (вы)' : ''}`;
  const zone = (z: number) => `«${TABLES[g.players].zones[z]!}»`;
  const all = <K extends LogEntry['kind']>(kind: K) => entries.filter((e): e is Entry<K> => e.kind === kind);

  const out: string[] = [];
  const card = all('event').map((e) => EVENTS[e.card])[0];
  const event = card?.kind === 'calm' ? card.event : null;

  for (const e of all('redaction').sort((a, b) => Number(b.seat === me) - Number(a.seat === me) || a.seat - b.seat)) {
    out.push(`${where(e.seat)}: ${redactionWords(e, cases)}`);
  }
  for (const e of all('amnesty')) {
    out.push(e.cases.length ? `Опустела зона ${zone(e.zone)}: ${e.cases.length > 1 ? 'уехали' : 'уехал'} ${beasts(cases, e.cases)}` : 'Зоны и так пусты');
  }
  for (const e of all('drawn')) out.push(`${e.seat === me ? 'Вам' : who(e.seat)}: ${cameWords(e)}`);
  if (event === 'seals') {
    const given = all('seals').filter((e) => e.why === 'event').map((e) => e.seat);
    const full = Array.from({ length: g.players }, (_, seat) => seat).filter((seat) => !given.includes(seat));
    if (full.length) out.push(`Хранить некуда, печать пропала: ${full.map(who).join(', ')}`);
  }
  if (card?.kind === 'risk') {
    const answers = all('riskAnswer'), took = answers.filter((e) => e.take), refused = answers.filter((e) => !e.take);
    if (took.length) out.push(`Рискуют: ${took.map((e) => `${who(e.seat)} ${signed(sum(entries, e.seat))}`).join(', ')}`);
    if (refused.length) out.push(`Отказ: ${refused.map((e) => who(e.seat)).join(', ')}`);
  }
  if (event === 'revision' || all('finalAudit').length) {
    const audited = all('auditResult').map((e) => {
      const opened = all('safeOpened').find((x) => x.seat === e.seat);
      const sealed = all('seals').some((x) => x.why === 'audit' && x.seat === e.seat);
      const empty = all('audit').some((x) => x.seat === e.seat && !x.folders);
      const amount = sum(entries, e.seat);
      return `${who(e.seat)} — ${[
        e.caught ? `поймали, папок −${e.lost}`
          : sealed ? `отбой печатью${e.seat === me ? ', решено за вас' : ''}` : empty ? 'отчёт чист' : 'не поймали',
        ...(opened ? [`сейф вскрыт, папок — ${opened.lost}`] : []),
      ].join(', ')}${amount ? `, ${signed(amount)}` : ''}`;
    });
    out.push(audited.length ? `Проверка: ${audited.join('; ')}` : 'Проверять нечего: приписок нет');
  }
  return out;
}

// ── Следы карты на поле ──

export interface Traces {
  // Участок: какой запрет новый, сколько печатей прибавила карта и что случилось — словами.
  district(seat: number): { added: string | null; seals: number; lines: string[] };
  zone(z: number): string | null;           // карта опустошила зону
  marks(c: Case): string[];                 // пометки на деле
  fewerActions: number;
}

export function traces(g: Game): Traces {
  const entries = opening(g), cases = casesOf(g.log);
  const all = <K extends LogEntry['kind']>(kind: K) => entries.filter((e): e is Entry<K> => e.kind === kind);
  const redactions = all('redaction'), came = all('drawn'), emptied = all('amnesty')[0];
  const { jubileeGain, eventFewerActions } = g.rules.numbers;
  return {
    district(seat) {
      const change = redactions.find((e) => e.seat === seat);
      return {
        added: change?.added ?? null,
        seals: all('seals').reduce((n, e) => (e.why === 'event' && e.seat === seat ? n + e.amount : n), 0),
        lines: [
          ...(change ? [`Новая редакция: ${redactionWords(change, cases)}`] : []),
          ...came.filter((e) => e.seat === seat).map((e) => `Прислали дело: ${cameWords(e)}`),
        ],
      };
    },
    zone: (z) => (emptied?.zone === z && emptied.cases.length
      ? `Зона опустела: ${emptied.cases.length > 1 ? 'уехали' : 'уехал'} ${beasts(cases, emptied.cases)}` : null),
    marks: (c) => [
      ...(redactions.some((e) => e.extra?.includes(c.id)) ? ['теперь «лишний»'] : []),
      ...(came.some((e) => e.case.id === c.id) ? ['по событию'] : []),
      ...(isThick(g, c) && isEvent(g, 'jubilee') ? [`толстое ${signed(jubileeGain)}`] : []),
    ],
    fewerActions: isEvent(g, 'short') ? eventFewerActions : 0,
  };
}
