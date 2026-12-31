// Приписки, кляузы и проверки словами и числами: что будет — до нажатия, что вышло — после.
// Экрана здесь нет; шансы и числа — у правил, чужой сейф — только через safeView и журнал.

import { CHECK_TEXTS, type CheckResult } from '../data/folders.ts';
import { ME, myAuditAsk } from '../party.ts';
import { auditLoss, auditOdds, rollChance, rollFrom } from '../rules/game.ts';
import { ladderTotal, stepGain } from '../rules/ladder.ts';
import { extraFee, whyNot } from '../rules/moves.ts';
import { district } from '../rules/state.ts';
import type { Game, LogEntry } from '../rules/types.ts';
import { safeView } from '../rules/view.ts';
import type { Entry } from './log.ts';
import { feePaid } from './order-words.ts';
import { rollWords, type Term } from './outcome.ts';
import { firstCase, nextRecord, papers, pick } from './papers.ts';
import { chief, percent, plural, points, signed } from './words.ts';

const times = (n: number): string => `${n} ${plural(n, 'раз', 'раза', 'раз')}`;

// ── Приписать ──

export interface FolderOffers {
  adds: number;                             // сколько прибавит эта папка в годовом отчёте
  now: number;                              // сколько стоят все сейчас
  report: { record: string; odds: string; loss: string; why: string | null };
  safe: { record: string; loss: string; why: string | null };
  empty: { loss: string; why: string | null };
}

const from = (die: number): string => (die < 6 ? `с ${die}` : 'только на 6');

// Шанс поймать отчёт с таким числом папок; seals — печати хозяина.
export function oddsWords(g: Game, folders: number, seals: number): string {
  const odds = auditOdds(g, folders);
  if (odds.from === null) return 'ловить не на чем — 0 %';
  return `ловят ${from(odds.from)} — ${percent(odds.plain)}${seals && odds.sealed < odds.plain ? `, с отбоем печатью — ${percent(odds.sealed)}` : ''}`;
}

const safeLoss = (g: Game, folders: number): string => {
  const { safeFee, safeSorry } = g.rules.numbers;
  return folders ? `Вскроют: весь сейф — папок −${folders}, и ${points(-safeFee * folders)}, по −${safeFee} за каждую`
    : `Вскроют: терять нечего, а если по кляузе — вам ${points(safeSorry)}`;
};

export function folderOffers(g: Game): FolderOffers {
  const { folders, safe, seals } = district(g, ME), { ladders, numbers } = g.rules;
  const trail = papers(g);
  return {
    adds: stepGain(ladders.folders, folders + safe),
    now: ladderTotal(ladders.folders, folders + safe),
    report: {
      record: nextRecord(g, trail, ME, 'report'),
      odds: `Папок в отчёте станет ${folders + 1}: ${oddsWords(g, folders + 1, seals)}`,
      loss: `Поймают: половина стопки — папок −${auditLoss(folders + 1)}, и ${points(-numbers.auditFee)}`,
      why: whyNot(g, { kind: 'folder' }),
    },
    safe: {
      record: nextRecord(g, trail, ME, 'safe'),
      loss: safeLoss(g, Math.min(safe + 1, numbers.safeCapacity)), // полон — больше не станет
      why: whyNot(g, { kind: 'door', folder: true }),
    },
    empty: { loss: safeLoss(g, safe), why: whyNot(g, { kind: 'door', folder: false }) },
  };
}

// ── Кляуза ──

export interface ComplaintOffer {
  seat: number;
  folders: number;
  doors: number;
  report: { chance: string; words: string; why: string | null };
  safe: { chance: string; words: string; why: string | null };
}

export const complaintRules = (g: Game): [string, string] => {
  const { complaintGain, complaintFee, auditSure, safeGain, safeSorry } = g.rules.numbers, extra = extraFee(g), miss = signed(-complaintFee - extra);
  return [
    `На отчёт: поймают — вам ${signed(complaintGain - extra)}, нет — ${miss}. Выпадет чистая ${auditSure} — вскроют и сейф.`,
    `На сейф: ${signed(safeGain)} за каждую найденную папку${extra ? ` и ${signed(-extra)} за приказ` : ''}, мимо — ${miss}. Сейф пуст — вам ${miss}, хозяину ${signed(safeSorry)}.`,
  ];
};

export function complaintOffers(g: Game): ComplaintOffer[] {
  const mine = district(g, ME).seals;
  const plain = rollChance(g, 'safe', 0, 0), sealed = rollChance(g, 'safe', 0, mine);
  return g.districts.slice(0, g.players).flatMap((d, seat) => {
    if (seat === ME) return [];
    const { doors } = safeView(g, ME, seat);
    return [{
      seat, folders: d.folders, doors,
      report: {
        chance: percent(auditOdds(g, d.folders).plain),
        words: `Отчёт, папок ${d.folders}: ${oddsWords(g, d.folders, d.seals)}`,
        why: whyNot(g, { kind: 'complaint', target: seat, safe: false }),
      },
      safe: {
        chance: percent(plain),
        words: doors ? `Сейф, дверь закрывали ${times(doors)}: успех с ${rollFrom(g, 'safe')} — ${percent(plain)}${mine ? `, с вашей печатью — ${percent(sealed)}` : ''}` : '',
        why: whyNot(g, { kind: 'complaint', target: seat, safe: true }),
      },
    }];
  });
}

// ── Карта проверки: чем кончилась моя кляуза ──

export interface Verdict {
  title: string;
  text: string;
  target: number;
  safe: boolean;                            // на сейф, а не на отчёт
  die: number;
  roll: string;
  found: string[];                          // что нашли и сколько изъято
  records: string[];                        // записи найденных папок
  terms: Term[];                            // баллы: мне и хозяину
  total: number;                            // …из них мне
}

const textOf = (g: Game, result: CheckResult, n: number) => {
  const { title, texts } = CHECK_TEXTS[result];
  return { title, text: pick(texts, firstCase(g) + n) };
};

// Отчёт на проверке: слагаемые броска.
export const auditRoll = (die: number, folders: number, catches: number): string =>
  (die === 1 ? 'Чистая 1 — не ловят никогда'
    : folders < 1 ? `Выпало ${die}, в отчёте папок нет`
    : `Выпало ${die}${folders > 1 ? `, папки сверх первой +${folders - 1} — всего ${die + folders - 1}` : ''}, ловят с ${catches}`);

const openedWords = (lost: number): string => (lost ? `Сейф вскрыт: папок изъято — ${lost}` : 'Сейф вскрыт, а он пуст');

// Последняя моя кляуза — по журналу: её итог тот же и после закрытия игры.
export function verdict(g: Game): Verdict {
  let at = g.log.length - 1;
  for (let e = g.log[at]; e && !(e.kind === 'complaint' && e.seat === ME); ) e = g.log[--at];
  const entries = g.log.slice(at);
  const find = <K extends LogEntry['kind']>(kind: K) => entries.find((e): e is Entry<K> => e.kind === kind);
  const { target, safe } = find('complaint')!;
  const trail = papers(g), n = g.log.filter((e) => e.kind === 'complaint').length;
  const sum = (seat: number) => entries.reduce((all, e) => (e.kind === 'points' && e.seat === seat ? all + e.amount : all), 0);
  // Второе особое: цена приказа списана перед самой кляузой, и обещано было уже с ней.
  const fee = feePaid(g.log, at), mine = sum(ME) - fee;
  const terms = [
    { label: fee ? `Вам, из них ${signed(-fee)} за приказ` : 'Вам', amount: mine },
    ...(sum(target) ? [{ label: chief(target, g), amount: sum(target) }] : []),
  ];
  const base = { target, safe, terms, total: mine };

  if (safe) {
    const { die } = find('roll')!, opened = find('safeOpened');
    const paid = entries.reduce((all, e) => (e.kind === 'seals' && e.seat === ME && e.why === 'roll' ? all - e.amount : all), 0);
    return {
      ...base, ...textOf(g, !opened ? 'locked' : opened.lost ? 'found' : 'empty', n),
      die, roll: rollWords(die, 0, paid, rollFrom(g, 'safe')),
      found: [opened ? openedWords(opened.lost) : 'Что за дверью, осталось тайной'],
      records: opened ? trail.piles[target]!.opened?.found ?? [] : [],
    };
  }
  const check = trail.checks.find((c) => entries.includes(c.entry))!;
  const { die, folders } = check.entry, { opened } = check;
  return {
    // Отчёт чист, а сейф с папками нашли — удача, и заголовок о ней.
    ...base, ...textOf(g, check.result !== 'caught' && opened?.entry.lost ? 'found' : check.result, n),
    die, roll: auditRoll(die, folders, g.rules.numbers.auditFrom),
    found: [
      check.result === 'caught' ? `Из отчёта изъято папок — ${check.lost}, осталось — ${folders - check.lost}`
        : check.result === 'sealed' ? 'Хозяин отдал печать, папки целы' : check.result === 'clean' ? 'В отчёте папок нет' : `Папки в отчёте целы — ${folders}`,
      ...(opened ? [openedWords(opened.entry.lost)] : []),
    ],
    records: [...check.seized, ...(opened?.found ?? [])],
  };
}

// ── Ревизия и годовая сверка: по одному участку ──

export interface CheckRow { seat: number; die: number; roll: string; result: string; left: string; amount: number }

// Проверка по жалобе — не сюда.
export function checkRows(g: Game, entries: readonly LogEntry[], me = ME): CheckRow[] {
  return papers(g, me).checks.filter((c) => c.entry.by === null && entries.includes(c.entry)).map((c) => {
    const { seat, die, folders } = c.entry, { opened, doors } = c;
    const at = entries.indexOf(c.entry), next = entries.findIndex((e, i) => i > at && e.kind === 'audit');
    const amount = entries.slice(at, next < 0 ? undefined : next)
      .reduce((all, e) => (e.kind === 'points' && e.seat === seat && (e.why === 'audit' || e.why === 'safe') ? all + e.amount : all), 0);
    const safe = opened ? `сейф вскрыт, было папок — ${opened.entry.lost}`
      : c.hidden !== null && doors ? `в сейфе — ${c.hidden}`
      : doors ? `сейф не вскрыт, дверь закрывали — ${doors}` : 'сейф пуст';
    return {
      seat, die, amount,
      roll: auditRoll(die, folders, g.rules.numbers.auditFrom),
      result: c.result === 'caught' ? `Поймали: папок −${c.lost}` : CHECK_TEXTS[c.result].title,
      left: `Осталось: в отчёте — ${folders - c.lost}, ${safe}`,
    };
  });
}

// ── Проверяют меня ──

export interface Defence { die: number; by: number | null; roll: string; kept: string; loss: string; records: string[] }

export function defence(g: Game): Defence {
  const { die, by } = myAuditAsk(g)!, { folders } = district(g, ME);
  const { auditFrom, auditFee, complaintGain, complaintFee } = g.rules.numbers;
  const lost = auditLoss(folders), theirs = (amount: number) => (by === null ? '' : `, ${chief(by, g)} — ${points(amount)}`);
  return {
    die, by, roll: auditRoll(die, folders, auditFrom),
    kept: `Отобьётесь: −1 печать, папки целы${theirs(-complaintFee)}`,
    loss: `Нет: половина стопки — папок −${lost}, и ${points(-auditFee)}${theirs(complaintGain)}`,
    records: papers(g).piles[ME]!.report.slice(-lost).map((f) => f.text),
  };
}
