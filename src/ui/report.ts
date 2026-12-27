import { ARTICLES } from '../data/report.ts';
import { ME } from '../party.ts';
import type { Game } from '../rules/types.ts';
import { safeView } from '../rules/view.ts';
import { account, myLine, ORDER, pathOf, ties, type Account } from './accounts.ts';
import { button, el } from './dom.ts';
import { oddities } from './oddities.ts';
import { chief, count, place, signed } from './words.ts';

// watched — в каких кварталах за меня ходил советчик: победа по советам так и называется.
export function reportScreen(g: Game, onAgain: () => void, onTitle: () => void, watched: readonly number[] = []): HTMLElement {
  const { order, winner } = g.result!;
  const accounts = g.districts.slice(0, g.players).map((_, seat) => account(g, seat));
  const path = pathOf(accounts[winner]!), way = ARTICLES[path];

  const how = el('div', 'verdict',
    el('h2', '', `${winner === ME ? 'Ваш путь' : 'Путь победителя'}: «${way.path}»`),
    el('p', '', `${path === 'cases' ? 'Все баллы — за дела' : `Самая большая статья после дел — «${way.label}», ${way.what}`}: `,
      el('b', 'gain', signed(accounts[winner]![path]))),
    el('p', 'card-text', way.text));
  how.id = 'path';
  const mine = el('p', '', myLine(g));
  mine.id = 'myLine';

  const rows = el('ol', 'places', ...order.map((seat, i) => {
    const { points, departed } = g.districts[seat]!;
    return el('li', seat === ME ? 'own' : '',
      el('b', 'place', String(i + 1)),
      el('span', 'place-name', el('b', '', chief(seat, g)), ` — ${place(seat, g)}`),
      el('span', 'facts', el('span', 'fact', 'Баллы ', el('b', '', count(points))), el('span', 'fact', 'Убыло ', el('b', '', String(departed)))),
      articles(accounts[seat]!), el('p', 'small safe-open', safeWords(g, seat)));
  }));
  rows.id = 'places';

  const odd = el('ul', 'news', ...oddities(g).map((o) =>
    el('li', 'entry', el('p', '', el('span', 'small', `Квартал ${o.quarter}. `), o.text))));
  odd.id = 'oddities';
  const equal = ties(g).map((line) => el('p', 'tie', line));

  return el('section', 'screen',
    el('h1', 'heading', 'Годовой отчёт'),
    el('p', 'stamp', winner === ME ? `Лучший отдел года — ваш${watched.length ? ', по советам' : ''}` : `Лучший отдел года — ${chief(winner, g)}`),
    how, mine, ...(watched.length ? [watchedLine(watched.length, g.rules.quarters)] : []), ...equal,
    rows,
    el('h2', '', 'Протокол нелепых дел'), odd,
    el('p', 'small', 'Все убывшие доехали, с чемоданами и суточными. Отдел — на прежнем месте.'),
    el('div', 'actions',
      button('again', 'Ещё партия', 'main', onAgain),
      button('toTitle', 'На титул', 'plain', onTitle)));
}

function watchedLine(n: number, all: number): HTMLElement {
  const node = el('p', 'small', n >= all ? 'За вас всю партию ходил советчик: вы смотрели.' : `Кварталов, где за вас ходил советчик, — ${n} из ${all}.`);
  node.id = 'watchedLine';
  return node;
}

// Из чего сложился счёт: статьи у всех одни и в одном порядке — столбцы сравнимы.
const articles = (a: Account): HTMLElement =>
  el('ul', 'articles', ...ORDER.map((x) => {
    const row = el('li', a[x] ? '' : 'nothing', el('span', '', ARTICLES[x].label), ' ', el('b', '', signed(a[x])));
    row.title = ARTICLES[x].what;
    return row;
  }));

// Год сдан — сейфы открывают все.
function safeWords(g: Game, seat: number): string {
  const { doors, folders } = safeView(g, ME, seat), { folders: open } = g.districts[seat]!;
  return `Папок в отчёте — ${open}. ${doors ? `Сейф открыли: папок в нём — ${folders}, дверь закрывали — ${doors}` : 'Сейф открыли: пуст'}`;
}
