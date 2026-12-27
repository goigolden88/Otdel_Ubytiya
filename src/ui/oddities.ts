// «Протокол нелепых дел»: несколько записей сданной партии. Только о том, что в ней было:
// каждая строка собрана из записи журнала (from). Строки выбирает номер первого дела.

import { CONSEQUENCES, COURT } from '../data/court.ts';
import { ME } from '../party.ts';
import type { Case, Game, LogEntry } from '../rules/types.ts';
import { casesOf, type Entry } from './log.ts';
import { firstCase, papers, pick } from './papers.ts';
import { caseText, departure, place } from './words.ts';

export const MOST = 5;
const LEAST = 3;
const MANY = 3;                             // столько дел за один самовывоз — уже для протокола

export interface Oddity {
  kind: 'folder' | 'lost' | 'raidFailed' | 'emptySafe' | 'raid' | 'court' | 'meeting' | 'sent' | 'case';
  seat: number;
  quarter: number;
  text: string;
  from: LogEntry | null;                    // null — приписка: её записи в журнале нет
}

const FATES = { handed: 'Дошла до годового отчёта', seized: 'Изъята проверкой', found: 'Найдена в сейфе' } as const;

function candidates(g: Game): Oddity[][] {
  const at = (seat: number) => place(seat, g.players);
  const own = (seat: number) => `${at(seat)}${seat === ME ? ' (вы)' : ''}`;
  const cases = casesOf(g.log);
  const lists: Record<Oddity['kind'], Oddity[]> = {
    folder: [], lost: [], raidFailed: [], emptySafe: [], raid: [], court: [], meeting: [], sent: [], case: [],
  };
  const beast = (c: Case) => `${caseText(g, c).name}, дело № ${c.id}`;
  let quarter = 0;
  const add = (kind: Oddity['kind'], seat: number, from: LogEntry | null, text: string, when = quarter) =>
    lists[kind].push({ kind, seat, quarter: when, from, text: `${own(seat)}. ${text}` });

  for (const f of papers(g).folders) add('folder', f.seat, null, `Приписка: ${f.text} ${FATES[f.fate]}.`, f.quarter);

  g.log.forEach((e, i) => {
    switch (e.kind) {
      case 'quarter':
        quarter = e.quarter;
        break;
      case 'court': {
        const c = cases.get(e.case);
        if (!c) break;
        if (e.lost) add('lost', e.seat, e, `${beast(c)}: выиграл и остаётся. Просит отдел не шуметь.`);
        else add('court', e.seat, e, `${beast(c)}: выезд кончился судом. «${COURT[e.card]!.text}»`);
        break;
      }
      case 'raidFailed':
        add('raidFailed', e.seat, e, `Добровольцы вынесли сам отдел${e.seals ? `, печатей — ${e.seals}` : ''}. Картотека на месте.`);
        break;
      case 'safeOpened':
        if (!e.lost) add('emptySafe', e.seat, e, 'Сейф вскрыли: пусто. Опись пустоты приложена.');
        break;
      case 'rollResult': {
        if (e.what !== 'raid' || !e.success) break;
        let n = 0;
        for (let j = i + 1; j < g.log.length && g.log[j]!.kind !== 'turn'; j++) {
          const x = g.log[j]!;
          if (x.kind === 'closed' && x.by === 'raid') n++;
        }
        if (n >= MANY) add('raid', e.seat, e, `Самовывоз картотеки, дел за раз — ${n}. Описи нет: описывать нечего.`);
        break;
      }
      case 'consequence': {
        const { title, text } = CONSEQUENCES[e.card]!;
        add('meeting', e.seat, e, `Собрание жильцов, итог — «${title}». ${text}`);
        break;
      }
      case 'sent': {
        const c = cases.get(e.case);
        if (c) add('sent', e.seat, e, `${beast(c)}: переслано на участок ${at(e.to)}. Зверь никуда не ездил.`);
        break;
      }
      case 'closed':
        if (e.by !== 'move') add('case', e.seat, e, `${beast(e.case)}: ${caseText(g, e.case).text}${ENDING}${farewell(g, e)}`);
        break;
      default:
        break;
    }
  });
  const { case: closed, folder, ...rest } = lists;
  const n = firstCase(g), others = Object.values(rest).filter((list) => list.length);
  const turn = others.length ? n % others.length : 0;
  // Приписка — всегда, если была; остальные виды — по кругу, у каждой партии со своего.
  return [folder, ...others.slice(turn), ...others.slice(0, turn), closed].filter((list) => list.length);
}

// Чем кончилось обычное дело: у отъезда по бумаге — своя строка.
const ENDING = ' В итоге ';
const farewell = (g: Game, e: Entry<'closed'>): string => (e.by === 'sign' ? departure(g, e.case.id) : 'убыл с чемоданом и суточными.');

export function oddities(g: Game): Oddity[] {
  const lists = candidates(g), n = firstCase(g);
  const out = lists.slice(0, MOST).map((list) => pick(list, n));
  const closed = lists[lists.length - 1] ?? [];
  for (let i = 1; out.length < LEAST && i < closed.length; i++) {
    const next = pick(closed, n + i), ending = next.text.split(ENDING)[1];
    // Две одинаковые шутки подряд — хуже, чем одно пропущенное дело.
    if (!out.some((o) => o.text.endsWith(`${ENDING}${ending}`)) || closed.length - i <= LEAST - out.length) out.push(next);
  }
  return out.sort((a, b) => a.quarter - b.quarter);
}
