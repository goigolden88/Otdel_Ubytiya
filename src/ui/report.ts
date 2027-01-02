import { ARTICLES } from '../data/report.ts';
import { ME, type Decisions } from '../party.ts';
import { ladderTotal } from '../rules/ladder.ts';
import type { Game } from '../rules/types.ts';
import { safeView } from '../rules/view.ts';
import { account, myLine, ORDER, pathOf, ties, type Account } from './accounts.ts';
import { button, el } from './dom.ts';
import { oddities } from './oddities.ts';
import { papers } from './papers.ts';
import { chief, count, place, signed } from './words.ts';

// decisions — кто решал за меня: советчик — больше половины, значит, и победа — по советам.
// Отчёт комнаты: «Ещё партия» — у хозяина, остальным сказано, кого ждать.
export interface ReportRoom { again: boolean; wait: string; hall(): void }
export function reportScreen(g: Game, onAgain: () => void, onTitle: () => void, { own, adviser, partial = false }: Decisions = { own: 0, adviser: 0 }, room: ReportRoom | null = null): HTMLElement {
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
  const legend = el('p', 'small', LEGEND);
  legend.id = 'legend';

  const odd = el('ul', 'news', ...oddities(g).map((o) =>
    el('li', 'entry', el('p', '', el('span', 'small', `Квартал ${o.quarter}. `), o.text))));
  odd.id = 'oddities';
  const equal = ties(g).map((line) => el('p', 'tie', line));

  return el('section', 'screen',
    el('h1', 'heading', 'Годовой отчёт'),
    el('p', 'stamp', winner === ME ? `Лучший отдел года — ваш${!partial && adviser > own ? ', по советам' : ''}` : `Лучший отдел года — ${chief(winner, g)}`),
    how, mine, ...(adviser ? [watchedLine(own, adviser, partial)] : []), ...equal,
    legend, rows,
    el('h2', '', 'Протокол нелепых дел'), odd,
    el('p', 'small', 'Все убывшие доехали, с чемоданами и суточными. Отдел — на прежнем месте.'),
    el('div', 'actions',
      ...(room?.wait ? [el('p', 'small', room.wait)] : []),
      ...(!room || room.again ? [button('again', 'Ещё партия', 'main', onAgain)] : []),
      ...(room ? [button('toHall', 'В зал', room.again ? 'plain' : 'main', room.hall)] : []),
      button('toTitle', 'На титул', 'plain', onTitle)));
}

function watchedLine(own: number, adviser: number, partial: boolean): HTMLElement {
  const node = el('p', 'small', partial ? 'Часть решений за вас принимал советчик: вы смотрели.'
    : own ? `Решений за год: советчик, пока вы смотрели, — ${adviser}, вы сами — ${own}.` : 'За вас всю партию ходил советчик: вы смотрели.');
  node.id = 'watchedLine';
  return node;
}

// Слова, которых из названия статьи не понять.
const LEGEND = 'Рекорды — прибавка за удачные выезды и самовывоз. Вымпелы — за ходы, когда только подписывали или жаловались, а открытых дел почти не осталось. '
  + 'Прочее — приём чужих зверей, карты риска, кляузы, неприятности и оставшиеся печати. '
  + `Провалы — всё, что отняли: ${ARTICLES.failures.what}.`;

// Из чего сложился счёт: статьи у всех одни и в одном порядке — столбцы сравнимы.
const articles = (a: Account): HTMLElement =>
  el('ul', 'articles', ...ORDER.map((x) => {
    const row = el('li', a[x] ? '' : 'nothing', el('span', '', ARTICLES[x].label), ' ', el('b', '', signed(a[x])));
    row.title = ARTICLES[x].what;
    return row;
  }));

// Год сдан — сейфы открывают все. Что нашли раньше, в приписки не вошло: иначе не сойдётся
// ни с протоколом, ни с тем, что папка обещала, когда её клали.
function safeWords(g: Game, seat: number): string {
  const { doors, folders } = safeView(g, ME, seat), { folders: open } = g.districts[seat]!;
  const fates = papers(g).folders.flatMap((f) => (f.seat === seat ? [f.fate] : []));
  const seized = fates.filter((fate) => fate === 'seized').length, found = fates.filter((fate) => fate === 'found').length;
  const taken = [...(seized ? [`из отчёта — ${seized}`] : []), ...(found ? [`из сейфа — ${found}`] : [])].join(', ');
  return `Папок в отчёте — ${open}. ${doors ? `Сейф открыли: папок в нём — ${folders}, дверь закрывали — ${doors}` : 'Сейф к концу года пуст'}`
    + (taken ? `. За год нашли и забрали: ${taken}. С ними приписки дали бы ${signed(ladderTotal(g.rules.ladders.folders, open + folders! + seized + found))}` : '');
}
