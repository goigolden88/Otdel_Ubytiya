// Протокол: журнал партии словами, по одной-двум строкам на ход. Берёт только то,
// что игроку видно (visibleLog): что соперник положил за дверью, сюда не попадает.
// Начальники — и «он», и «она», поэтому фразы без глаголов прошедшего времени о них; род есть
// только у взятого приказа (orders.ts).

import { CONSEQUENCES, COURT } from '../data/court.ts';
import { EVENTS, FINAL_AUDIT } from '../data/events.ts';
import { PENALTIES } from '../data/penalty.ts';
import { TABLES } from '../data/tables.ts';
import { ME } from '../party.ts';
import type { Case, Game, LogEntry } from '../rules/types.ts';
import { visibleLog } from '../rules/view.ts';
import { button, el } from './dom.ts';
import { casesOf, parts, sum, type Entry, type Part } from './log.ts';
import { closedByOrder, named } from './order-words.ts';
import { orderLines, withPictures } from './orders.ts';
import { details } from './quarter.ts';
import { caseText, chief, count, place, signed } from './words.ts';

export interface Block {
  kind: Part['kind'];
  quarter: number;
  seat: number | null;                      // чей ход
  title: string;
  lines: string[];
  total: number;                            // баллы хозяина хода
}

// ── Слова ──

export function protocol(g: Game, me = ME): Block[] {
  const log = visibleLog(g, me);
  const cases = casesOf(log);

  const who = (seat: number) => chief(seat, g);
  const where = (seat: number) => `${place(seat, g)}${seat === me ? ' (вы)' : ''}`;
  const zone = (z: number) => `«${TABLES[g.players].zones[z]!}»`;
  const name = (id: number) => {
    const c = cases.get(id);
    return c ? caseText(g, c).name : `дело № ${id}`;
  };
  const names = (list: readonly Case[]) => list.map((c) => caseText(g, c).name).join(', ');
  const left = (list: readonly Case[]) => `${list.length === 1 ? 'убыл' : 'убыли'} ${names(list)}`;

  function turnBlock({ entries, quarter }: Part, seat: number): Block {
    const all = <K extends LogEntry['kind']>(kind: K) => entries.filter((e): e is Entry<K> => e.kind === kind);
    // Дело, закрытое подписью по расписке, — отъезд его хозяина, а не того, кто ходит.
    const closed = (by: Entry<'closed'>['by']) => all('closed').filter((e) => e.by === by && e.seat === seat).map((e) => e.case);
    const done: string[] = orderLines(g, entries, seat, me, { name, where }), aside: string[] = []; // приказ берут первым делом

    for (const e of all('drawn')) if (e.zone !== null) done.push(`в зону ${zone(e.zone)} — ${caseText(g, e.case).name}`);
    // Дело, которое закрыл приказ, уже названо вместе с ним.
    // Подпись соседа по «Командировке» — в строке приказа, а не среди своих.
    const orders = all('played'), lent = orders.filter((e) => e.order === 'trip').length, ordered = closedByOrder(entries)?.case;
    const signs = all('signed').length - lent, byHand = closed('sign').filter((c) => c !== ordered);
    if (signs) done.push([`подписей — ${signs}`, ...(byHand.length ? [left(byHand)] : [])].join(', '));

    // За каждым броском в журнале — его итог.
    const rolls = all('roll');
    all('rollResult').forEach((e, i) => {
      const paid = all('seals').some((s) => s.why === 'roll' && s.seat === seat);
      const die = `(выпало ${rolls[i]!.die}${paid ? ', доплата печатью' : ''})`;
      if (e.what === 'force') {
        const court = all('court')[0];
        done.push(e.success ? `выезд без бумаг удался ${die}, ${left(closed('force'))}`
          : `выезд без бумаг не удался ${die}, суд: «${COURT[court?.card ?? 0]!.title}»${court ? `, ${name(court.case)} ${court.lost ? 'выиграл дело и остаётся' : 'на месте'}` : ''}`);
      } else if (e.what === 'meeting') {
        done.push(e.success ? `собрание жильцов удалось ${die}, ${left(closed('meeting'))}`
          : `собрание жильцов не удалось ${die}: «${CONSEQUENCES[all('consequence')[0]?.card ?? 0]!.title}»`);
      } else if (e.what === 'raid') {
        const opened = all('safeOpened')[0];
        done.push(e.success ? `самовывоз картотеки удался ${die}, дел закрыто — ${closed('raid').length}${closed('raid').length ? ` (${names(closed('raid'))})` : ''}`
          : `самовывоз картотеки не удался ${die}: вынесли сам отдел${opened ? `, сейф вскрыт, папок — ${opened.lost}` : ''}`);
      }
    });
    for (const e of all('repaid')) {
      const ends = all('closed').some((c) => c.seat === e.to) ? `, убыл${all('planDone').some((p) => p.seat === e.to) ? ', личный план там выполнен' : ''}` : '';
      done.push(`подпись по расписке — дело соседа: ${name(e.case)}, участок ${where(e.to)}${ends}`);
    }
    // Переселение «Конфетами» сказано строкой приказа.
    const gifts = orders.flatMap((e) => (e.order === 'candy' ? [e.case] : []));
    for (const e of all('moved')) if (!gifts.includes(e.case)) done.push(`переселение${e.note ? ' под расписку' : e.fee ? ' за печать' : ''}: ${name(e.case)} — участок ${where(e.to)}`);
    for (const e of all('consent')) {
      // Просили приказом — назван он; у «Командировки» никто никуда и не ехал.
      const what = `${e.order ? `приказ ${named(e.order)}` : 'переселение'}: ${name(e.case)}`, kept = e.order === 'trip' ? ', дело осталось на месте' : '';
      if (e.answer === 'refuse') done.push(`${what}, отказ — ${who(e.seat)}${kept}`);
      if (e.answer === 'noDeal') done.push(`${what}, участок ${where(e.seat)} просит печать — отказ, сделки нет${kept}`);
    }
    for (const e of all('sent')) done.push(`дело из зоны переслано: ${name(e.case)} — участок ${where(e.to)}`);
    for (const e of all('folder')) done.push(`папка в отчёт, всего — ${e.folders}`);
    const behind = all('safe')[0];
    for (const _ of all('door')) done.push(`закрытая дверь${behind ? behind.folder ? ', в сейф легла папка' : ', за ней пусто' : ''}`);

    for (const e of all('complaint')) {
      const caught = all('auditResult')[0], opened = all('safeOpened')[0];
      const die = e.safe ? rolls.find((r) => r.what === 'safe')?.die : all('audit')[0]?.die;
      // Жалобу на сейф, как и любой бросок, можно дотянуть печатью; отчёт отбивают иначе.
      const paid = e.safe && all('seals').some((s) => s.why === 'roll' && s.seat === seat);
      const found: string[] = [];
      if (caught?.caught) found.push(`поймали, папок −${caught.lost}`);
      if (opened) found.push(opened.lost ? `сейф вскрыт, папок — ${opened.lost}` : 'сейф вскрыт, а он пуст');
      done.push(`кляуза на ${e.safe ? 'сейф' : 'отчёт'}${die ? ` (выпало ${die}${paid ? ', доплата печатью' : ''})` : ''}: ${who(e.target)} — ${found.join('; ') || 'мимо'}`);
    }
    for (const e of all('seals')) {
      if (e.why === 'audit') aside.push(e.seat === me ? 'Вы отбились печатью' : `${who(e.seat)}: проверка отбита печатью`);
    }
    if (all('planDone').some((e) => e.seat === seat)) done.push('личный план выполнен');
    for (const e of all('pennant')) done.push(e.streak > 1 ? `вымпел, подряд — ${e.streak}` : 'вымпел');
    if (all('streakLost').length) done.push('серия вымпелов прервана');
    if (all('noteVoid').length) done.push(`расписка погашена: ${all('turn')[0]?.actions === 0 ? 'действий на неё не досталось' : 'подписывать нечего'}`);
    const suit = (of: number) => sum(all('points').filter((e) => e.why === 'suit'), of);
    for (const e of all('sued')) {
      // Числа — вместе с картой: она открыта тут же.
      const took = [seat, e.to].map((one) => `${one === me ? 'вам' : who(one)} ${signed(suit(one))}`).join(', ');
      done.push(`иск: подписи нет — ${took}${e.card === null ? '' : `, взыскание «${PENALTIES[e.card]!.title}»`}`);
    }

    // Чужой ход мог принести или отнять баллы и у других; об иске уже сказано.
    for (let other = 0; other < g.players; other++) {
      const amount = other === seat ? 0 : sum(entries, other) - suit(other);
      if (amount) aside.push(`${other === me ? 'Вам' : who(other)} ${signed(amount)}`);
    }
    return {
      kind: 'turn', quarter, seat, title: who(seat), total: sum(entries, seat),
      lines: [done.join('; ') || 'ни одной подписи', ...(aside.length ? [aside.join('. ')] : [])],
    };
  }

  function quarterBlock({ entries, quarter }: Part): Block {
    const event = entries.find((e): e is Entry<'event'> => e.kind === 'event');
    const card = event ? EVENTS[event.card] : entries.some((e) => e.kind === 'finalAudit') ? FINAL_AUDIT : undefined;
    const lines = [...(card ? [`«${card.title}». ${card.text}`] : []), ...details(g, entries, me)];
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
      row.append(el('p', '', el('b', '', title), ...withPictures(`: ${first}`), ...(total ? [' ', el('b', 'gain', signed(total))] : [])),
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
