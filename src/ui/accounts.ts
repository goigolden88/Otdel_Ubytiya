// Годовой отчёт числами: из чего сложился счёт каждого, чем взял победитель и почему при
// равенстве выше тот, а не этот. Экрана здесь нет; всё — из журнала и состояния партии.

import { ARTICLES, type Article } from '../data/report.ts';
import { ME } from '../party.ts';
import { district } from '../rules/state.ts';
import type { Game, PointsFor } from '../rules/types.ts';
import { chief, count, plural } from './words.ts';

// Отнятое — всегда «провалы», за что бы ни отняли; здесь — статья прибавленного.
const ARTICLE_OF: Readonly<Record<PointsFor, Article>> = {
  sign: 'cases', force: 'cases', meeting: 'cases', move: 'cases', jubilee: 'cases',
  // Лестница пути рекордов: +3 за выезд, а самовывоз — всё сразу.
  record: 'records', raid: 'records',
  pennant: 'pennants', contracts: 'contracts', folders: 'folders', plan: 'plan',
  host: 'other', risk: 'other', seals: 'other', complaint: 'other', consequence: 'other', suit: 'other', place: 'other',
  // Эти только отнимают.
  court: 'failures', raidFailed: 'failures', safe: 'failures', audit: 'failures', openCases: 'failures', order: 'failures',
};

export type Account = Record<Article, number>;
export const ORDER = Object.keys(ARTICLES) as Article[];

export function account(g: Game, seat: number): Account {
  const out = Object.fromEntries(ORDER.map((a) => [a, 0])) as Account;
  for (const e of g.log) {
    if (e.kind === 'points' && e.seat === seat) out[e.amount < 0 ? 'failures' : ARTICLE_OF[e.why]] += e.amount;
  }
  return out;
}

// Самая большая статья после дел; нет ни одной — взяли одними делами.
export function pathOf(a: Account): Article {
  return ORDER.filter((x) => x !== 'cases' && x !== 'failures')
    .reduce<Article>((best, x) => (a[x] > (best === 'cases' ? 0 : a[best]) ? x : best), 'cases');
}

// Мне: чего не хватило до первого места, а победителю — чем взято.
export function myLine(g: Game): string {
  const { order, winner, by } = g.result!;
  const mine = account(g, ME), rival = winner === ME ? order[1]! : winner, theirs = account(g, rival);
  const gap = district(g, winner).points - district(g, winner === ME ? rival : ME).points;
  const who = chief(rival, g);
  if (by === 'instant') return winner === ME ? 'Путь пройден — год закрыт досрочно.' : `Не хватило времени: ${who} — путь пройден досрочно.`;
  if (gap === 0) return winner === ME ? `Баллов поровну со вторым местом: ${who}.` : `По баллам вы наравне с первым местом: ${who}.`;
  const ahead = winner === ME;
  // Статья, где разница больше всего.
  const lead = (x: Article) => (ahead ? mine[x] - theirs[x] : theirs[x] - mine[x]);
  const most = ORDER.reduce((best, x) => (lead(x) > lead(best) ? x : best));
  const where = `в статье «${ARTICLES[most].label}»: у вас ${count(mine[most])}, ${who} — ${count(theirs[most])}`;
  const lack = `${gap} ${plural(gap, 'балл', 'балла', 'баллов')}`;
  return ahead ? `Отрыв от второго места — ${lack}. Больше всего разницы — ${where}.`
    : `До первого места не хватило: ${lack}. Больше всего отстали ${where}.`;
}

// Равный счёт соседних мест: чем решилось.
export function ties(g: Game): string[] {
  const { order, by } = g.result!;
  return order.slice(1).flatMap((low, i) => {
    const high = order[i]!, [a, b] = [district(g, high), district(g, low)];
    if (a.points !== b.points || (i === 0 && by === 'instant')) return [];
    const who = `${chief(high, g)} и ${chief(low, g)}, места ${i + 1} и ${i + 2}: баллов поровну`;
    if (a.departed !== b.departed) return [`${who}. Выше тот, у кого больше убывших: ${a.departed} против ${b.departed}.`];
    if (a.seals !== b.seals) return [`${who}, убывших тоже. Выше тот, у кого больше печатей: ${a.seals} против ${b.seals}.`];
    return [`${who}, убывших и печатей тоже. Решил жребий. Жребий подшит.`];
  });
}
