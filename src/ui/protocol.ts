// Протокол: журнал партии словами, по одной-двум строкам на ход. Берёт только то,
// что игроку видно (visibleLog): что соперник положил за дверью, сюда не попадает.
// Начальники — и «он», и «она», поэтому фразы без глаголов прошедшего времени о них.

import { CASE_LOST, CONSEQUENCES, COURT } from '../data/court.ts';
import { EVENTS } from '../data/events.ts';
import { HABITS } from '../data/habits.ts';
import { TABLES } from '../data/tables.ts';
import { ME } from '../party.ts';
import type { Case, Game, LogEntry, PointsFor } from '../rules/types.ts';
import { visibleLog } from '../rules/view.ts';
import { button, el } from './dom.ts';
import { caseText, chief, count, place, signed } from './words.ts';

export interface Block {
  kind: 'quarter' | 'turn' | 'final';
  quarter: number;
  seat: number | null;                      // чей ход
  title: string;
  lines: string[];
  total: number;                            // баллы хозяина хода
}

type Entry<K extends LogEntry['kind']> = Extract<LogEntry, { kind: K }>;

// ── Журнал — на части: начало квартала, ходы, подсчёт ──

interface Part { kind: Block['kind']; quarter: number; seat: number | null; entries: LogEntry[] }

const AT_THE_END: readonly PointsFor[] = ['openCases', 'seals', 'folders', 'contracts'];

function parts(log: readonly LogEntry[]): Part[] {
  const out: Part[] = [];
  let now: Part = { kind: 'quarter', quarter: 0, seat: null, entries: [] };
  const start = (kind: Part['kind'], seat: number | null, entries: LogEntry[] = []) => {
    now = { kind, quarter: now.quarter, seat, entries };
    out.push(now);
  };
  let drawn = 0;                            // сколько последних записей — карты начатого хода
  for (const e of log) {
    if (e.kind === 'dealt') continue;
    if (e.kind === 'quarter') {
      start('quarter', null);
      now.quarter = e.quarter;
    } else if (e.kind === 'turn') {
      // Дела хода открываются до записи о самом ходе.
      start('turn', e.seat, drawn ? now.entries.splice(-drawn) : []);
    } else if (now.kind !== 'final' && (e.kind === 'finish' || (e.kind === 'points' && AT_THE_END.includes(e.why)))) {
      start('final', null);
    }
    now.entries.push(e);
    const last = now.entries[now.entries.length - 2];
    drawn = e.kind !== 'drawn' ? 0 : last?.kind === 'drawn' && last.seat === e.seat ? drawn + 1 : 1;
  }
  return out;
}

// ── Слова ──

export function protocol(g: Game, me = ME): Block[] {
  const log = visibleLog(g, me);
  const cases = new Map<number, Case>();
  for (const e of log) if (e.kind === 'dealt' || e.kind === 'drawn' || e.kind === 'closed') cases.set(e.case.id, e.case);

  const who = (seat: number) => chief(seat, g.players);
  const where = (seat: number) => `${place(seat, g.players)}${seat === me ? ' (вы)' : ''}`;
  const zone = (z: number) => `«${TABLES[g.players].zones[z]!}»`;
  const name = (id: number) => {
    const c = cases.get(id);
    return c ? caseText(c).name : `дело № ${id}`;
  };
  const left = (list: readonly Case[]) => `${list.length === 1 ? 'убыл' : 'убыли'} ${list.map((c) => caseText(c).name).join(', ')}`;

  const sum = (entries: readonly LogEntry[], seat: number) =>
    entries.reduce((total, e) => (e.kind === 'points' && e.seat === seat ? total + e.amount : total), 0);

  function turnBlock({ entries, quarter }: Part, seat: number): Block {
    const all = <K extends LogEntry['kind']>(kind: K) => entries.filter((e): e is Entry<K> => e.kind === kind);
    const closed = (by: Entry<'closed'>['by']) => all('closed').filter((e) => e.by === by).map((e) => e.case);
    const done: string[] = [], aside: string[] = [];

    for (const e of all('drawn')) if (e.zone !== null) done.push(`в зону ${zone(e.zone)} — ${caseText(e.case).name}`);
    const signs = all('signed').length;
    if (signs) done.push([`подписей — ${signs}`, ...(closed('sign').length ? [left(closed('sign'))] : [])].join(', '));

    // За каждым броском в журнале — его итог.
    const rolls = all('roll');
    all('rollResult').forEach((e, i) => {
      const paid = all('seals').some((s) => s.why === 'roll' && s.seat === seat);
      const die = `(выпало ${rolls[i]!.die}${paid ? ', доплата печатью' : ''})`;
      if (e.what === 'force') {
        const court = all('court')[0];
        done.push(e.success ? `выезд без бумаг удался ${die}, ${left(closed('force'))}`
          : `выезд без бумаг не удался ${die}, суд: «${COURT[court?.card ?? 0]!.title}»${court?.lost ? `, ${CASE_LOST.title.toLowerCase()}` : ''}`);
      } else if (e.what === 'meeting') {
        done.push(e.success ? `собрание жильцов удалось ${die}, ${left(closed('meeting'))}`
          : `собрание жильцов не удалось ${die}: «${CONSEQUENCES[all('consequence')[0]?.card ?? 0]!.title}»`);
      } else if (e.what === 'raid') {
        const opened = all('safeOpened')[0];
        done.push(e.success ? `самовывоз картотеки удался ${die}, дел закрыто — ${closed('raid').length}`
          : `самовывоз картотеки не удался ${die}: вынесли сам отдел${opened ? `, сейф вскрыт, папок — ${opened.lost}` : ''}`);
      }
    });
    for (const e of all('moved')) done.push(`переселение${e.fee ? ' за печать' : ''}: ${name(e.case)} — участок ${where(e.to)}`);
    for (const e of all('consent')) {
      if (e.answer === 'refuse') done.push(`переселение: ${name(e.case)}, отказ — ${who(e.seat)}`);
      if (e.answer === 'noDeal') done.push(`переселение: ${name(e.case)}, участок ${where(e.seat)} просит печать — отказ, сделки нет`);
    }
    for (const e of all('sent')) done.push(`дело из зоны переслано: ${name(e.case)} — участок ${where(e.to)}`);
    for (const e of all('folder')) done.push(`папка в отчёт, всего — ${e.folders}`);
    const behind = all('safe')[0];
    for (const _ of all('door')) done.push(`закрытая дверь${behind ? behind.folder ? ', в сейф легла папка' : ', за ней пусто' : ''}`);

    for (const e of all('complaint')) {
      const caught = all('auditResult')[0], opened = all('safeOpened')[0];
      const found: string[] = [];
      if (caught?.caught) found.push(`поймали, папок −${caught.lost}`);
      if (opened) found.push(opened.lost ? `сейф вскрыт, папок — ${opened.lost}` : 'сейф вскрыт, а он пуст');
      done.push(`кляуза на ${e.safe ? 'сейф' : 'отчёт'}: ${who(e.target)} — ${found.join('; ') || 'мимо'}`);
    }
    for (const e of all('seals')) {
      if (e.why === 'audit') aside.push(e.seat === me ? 'Вы отбились печатью: решено за вас' : `${who(e.seat)}: проверка отбита печатью`);
    }
    if (all('planDone').length) done.push('личный план выполнен');
    for (const e of all('pennant')) done.push(e.streak > 1 ? `вымпел, подряд — ${e.streak}` : 'вымпел');
    if (all('streakLost').length) done.push('серия вымпелов прервана');

    // Чужой ход мог принести или отнять баллы и у других.
    for (let other = 0; other < g.players; other++) {
      const amount = other === seat ? 0 : sum(entries, other);
      if (amount) aside.push(`${other === me ? 'Вам' : who(other)} ${signed(amount)}`);
    }
    return {
      kind: 'turn', quarter, seat, title: who(seat), total: sum(entries, seat),
      lines: [done.join('; ') || 'ни одной подписи', ...(aside.length ? [aside.join('. ')] : [])],
    };
  }

  function quarterBlock({ entries, quarter }: Part): Block {
    const lines: string[] = [];
    const risky: string[] = [], redacted: string[] = [], audited: string[] = [];
    let audits = false, declined = false;
    for (const e of entries) {
      switch (e.kind) {
        case 'event': {
          const card = EVENTS[e.card]!;
          lines.push(`«${card.title}». ${card.text}`);
          audits = card.kind === 'calm' && card.event === 'revision';
          break;
        }
        case 'finalAudit':
          lines.push('Годовая сверка. Новых приписок и кляуз больше нет');
          audits = true;
          break;
        case 'riskAnswer':
          if (e.take) risky.push(`${who(e.seat)} ${signed(sum(entries, e.seat))}`);
          else if (e.seat === me) declined = true;
          break;
        case 'redaction':
          redacted.push(`${where(e.seat)}: вместо «${HABITS[e.removed].short}» — «${HABITS[e.added].short}»`);
          break;
        case 'amnesty':
          lines.push(`Опустела зона ${zone(e.zone)}`);
          break;
        case 'drawn':
          if (e.seat === me) lines.push(`Вам — ${caseText(e.case).name}: ${e.settled ? 'поселился' : '«лишний»'}`);
          break;
        case 'auditResult': {
          const opened = entries.find((x) => x.kind === 'safeOpened' && x.seat === e.seat);
          const sealed = entries.some((x) => x.kind === 'seals' && x.why === 'audit' && x.seat === e.seat);
          const empty = entries.some((x) => x.kind === 'audit' && x.seat === e.seat && !x.folders);
          const points = sum(entries, e.seat);
          audited.push(`${who(e.seat)} — ${[
            e.caught ? `поймали, папок −${e.lost}`
              : sealed ? `отбой печатью${e.seat === me ? ', решено за вас' : ''}` : empty ? 'отчёт чист' : 'не поймали',
            ...(opened?.kind === 'safeOpened' ? [`сейф вскрыт, папок — ${opened.lost}`] : []),
          ].join(', ')}${points ? `, ${signed(points)}` : ''}`);
          break;
        }
        default:
      }
    }
    if (risky.length) lines.push(`Рискуют: ${risky.join(', ')}`);
    if (declined) lines.push('Вы в риск не ввязались: решено за вас');
    if (redacted.length) lines.push(`Запреты. ${redacted.join('; ')}`);
    if (audits) lines.push(audited.length ? `Проверка: ${audited.join('; ')}` : 'Проверять нечего: приписок нет');
    return { kind: 'quarter', quarter, seat: null, title: `Квартал ${quarter} из ${g.rules.quarters}`, lines, total: 0 };
  }

  function finalBlock({ entries, quarter }: Part): Block {
    const words = { openCases: 'открытые дела', seals: 'печати', folders: 'приписки', contracts: 'договоры' } as const;
    const lines: string[] = [];
    for (let seat = 0; seat < g.players; seat++) {
      const items = entries.flatMap((e) => (e.kind === 'points' && e.seat === seat && e.why in words
        ? [`${words[e.why as keyof typeof words]} ${signed(e.amount)}`] : []));
      if (items.length) lines.push(`${who(seat)}: ${items.join(', ')}`);
    }
    return { kind: 'final', quarter, seat: null, title: 'Подсчёт за год', lines, total: 0 };
  }

  const list = parts(log);
  if (g.turn) list.pop();                   // ход ещё идёт — в протокол он ляжет целиком
  return list.map((part) => (part.kind === 'final' ? finalBlock(part)
    : part.seat === null ? quarterBlock(part) : turnBlock(part, part.seat)));
}

// Что случилось с прошлого хода игрока, вместе с ним самим.
export function recent(blocks: readonly Block[], me = ME): Block[] {
  let from = blocks.length - 1;
  while (from > 0 && blocks[from]!.seat !== me) from--;
  return blocks.slice(Math.max(0, from));
}

// Дела, открытые в начале идущего хода.
export function arrivals(g: Game): Entry<'drawn'>[] {
  const list = parts(g.log);
  const now = g.turn ? list[list.length - 1] : undefined;
  return (now?.entries ?? []).filter((e): e is Entry<'drawn'> => e.kind === 'drawn');
}

// ── На экране ──

export function blockRows(blocks: readonly Block[]): HTMLElement[] {
  return blocks.map(({ kind, seat, title, lines, total }) => {
    const [first = '', ...rest] = lines;
    const row = el('li', `entry ${kind}${seat === ME ? ' own' : ''}`);
    if (kind === 'turn') {
      row.append(el('p', '', el('b', '', title), `: ${first}`, ...(total ? [' ', el('b', 'gain', signed(total))] : [])),
        ...rest.map((line) => el('p', '', line)));
    } else {
      row.append(el('p', '', el('b', '', title)), ...lines.map((line) => el('p', '', line)));
    }
    return row;
  });
}

export function protocolScreen(g: Game, onBack: () => void): HTMLElement {
  const blocks = protocol(g);
  const quarters = Array.from({ length: g.quarter }, (_, i) => g.quarter - i);
  return el('section', 'screen',
    el('h1', 'heading', 'Протокол'),
    el('p', 'small', `Свежий квартал — сверху. Ваш счёт: ${count(g.districts[ME]!.points)}`),
    ...quarters.map((q) => el('ul', 'news', ...blockRows(blocks.filter((b) => b.quarter === q)))),
    el('div', 'bar', el('div', 'bar-buttons', button('back', 'К участку', 'main', onBack))),
  );
}
