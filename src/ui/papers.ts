// Приписки по журналу: какая папка с какой записью, что с ней стало, как прошла каждая
// проверка. Журнал — глазами игрока (visibleLog): о чужом сейфе до вскрытия здесь ничего
// нет, поэтому не покажет и экран.

import { RECORDS } from '../data/folders.ts';
import { ME } from '../party.ts';
import type { Game, LogEntry } from '../rules/types.ts';
import { visibleLog } from '../rules/view.ts';
import type { Entry } from './log.ts';

export interface Folder { seat: number; quarter: number; text: string; fate: 'handed' | 'seized' | 'found' }

// Проверка отчёта: кляуза, ревизия или годовая сверка.
export interface Check {
  entry: Entry<'audit'>;
  result: 'caught' | 'sealed' | 'missed' | 'clean';
  lost: number;
  seized: string[];                         // записи изъятых папок
  opened: Opening | null;                   // чистая 6 нашла и сейф
  doors: number;                            // сколько раз дверь закрывали к проверке
  hidden: number | null;                    // папок в сейфе после неё; null — чужая тайна
}

export interface Opening { entry: Entry<'safeOpened'>; quarter: number; found: string[] }

interface Pile {
  report: Folder[];                         // снизу вверх; изымают сверху
  safe: Folder[];                           // у соперника до конца партии пусто
  doors: number;
  opened: Opening | null;                   // последнее вскрытие, пока дверь не закрыли снова
  inReport: number;                         // номера следующих записей
  inSafe: number;
}

export interface Papers {
  piles: readonly Pile[];
  folders: readonly Folder[];               // все, о ком игрок знает, по порядку
  checks: readonly Check[];
}

// Номер первого дела партии: от него — все выборы текстов.
export function firstCase(g: Game): number {
  const first = g.log.find((e): e is Entry<'dealt'> => e.kind === 'dealt');
  return first ? first.case.id : 0;
}

export const pick = <T>(list: readonly T[], n: number): T => list[((n % list.length) + list.length) % list.length]!;

// Отчёт листает записи вперёд, сейф — назад: по номеру в отчёте не угадать, сколько в сейфе.
const SEATS_APART = 5;
const recordAt = (g: Game, seat: number, place: 'report' | 'safe', n: number): string =>
  pick(RECORDS, firstCase(g) + seat * SEATS_APART + (place === 'report' ? n : -1 - n));

export function nextRecord(g: Game, p: Papers, seat: number, place: 'report' | 'safe'): string {
  const { inReport, inSafe } = p.piles[seat]!;
  return recordAt(g, seat, place, place === 'report' ? inReport : inSafe);
}

export function papers(g: Game, me = ME): Papers {
  const log: readonly LogEntry[] = visibleLog(g, me);
  const piles = Array.from({ length: g.players }, (): Pile =>
    ({ report: [], safe: [], doors: 0, opened: null, inReport: 0, inSafe: 0 }));
  const folders: Folder[] = [], checks: Check[] = [];
  let quarter = 0, check: Check | null = null;

  const write = (seat: number, place: 'report' | 'safe'): void => {
    const pile = piles[seat]!;
    const n = place === 'report' ? pile.inReport++ : pile.inSafe++;
    const folder: Folder = { seat, quarter, text: recordAt(g, seat, place, n), fate: 'handed' };
    pile[place].push(folder);
    folders.push(folder);
  };

  for (const e of log) {
    switch (e.kind) {
      case 'quarter':
        quarter = e.quarter;
        break;
      case 'folder':
        write(e.seat, 'report');
        break;
      case 'door':
        piles[e.seat]!.doors++;
        piles[e.seat]!.opened = null;
        break;
      case 'safe':
        if (e.folder) write(e.seat, 'safe');
        break;
      case 'safeOpened': {
        const pile = piles[e.seat]!;
        // Что было в чужом сейфе, стало видно только сейчас.
        while (pile.safe.length < e.lost) write(e.seat, 'safe');
        const found = pile.safe.splice(0);
        for (const f of found) f.fate = 'found';
        pile.doors = 0;
        pile.opened = { entry: e, quarter, found: found.map((f) => f.text) };
        if (check) check.opened = pile.opened;
        break;
      }
      case 'audit':
        check = { entry: e, result: 'missed', lost: 0, seized: [], opened: null, doors: piles[e.seat]!.doors, hidden: null };
        break;
      case 'seals':
        if (e.why === 'audit' && check) check.result = 'sealed';
        break;
      case 'auditResult': {
        if (!check) break;
        const pile = piles[e.seat]!;
        check.lost = e.lost;
        if (e.caught) {
          check.result = 'caught';
          const seized = pile.report.splice(Math.max(0, pile.report.length - e.lost));
          for (const f of seized) f.fate = 'seized';
          check.seized = seized.map((f) => f.text);
        } else if (check.result === 'missed' && !check.entry.folders) check.result = 'clean';
        check.hidden = e.seat === me || g.result ? pile.safe.length : null;
        checks.push(check);
        check = null;
        break;
      }
      default:
        break;
    }
  }
  return { piles, folders, checks };
}
