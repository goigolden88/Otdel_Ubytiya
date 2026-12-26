import { ME } from '../party.ts';
import type { DecidedBy, Game } from '../rules/types.ts';
import { button, el } from './dom.ts';
import { chief, count, place } from './words.ts';

// Чем решилось первое место, если не баллами.
const DECIDED: Readonly<Record<DecidedBy, string>> = {
  points: '',
  departed: 'Баллов поровну — решило число убывших.',
  seals: 'Поровну и баллов, и убывших — решили печати.',
  lot: 'Поровну всё — решил жребий. Жребий подшит.',
  instant: 'Путь пройден раньше срока.',
};

export function reportScreen(g: Game, onAgain: () => void, onTitle: () => void): HTMLElement {
  const { order, winner, by } = g.result!;
  const rows = el('ol', 'places', ...order.map((seat, i) => {
    const { points, departed } = g.districts[seat]!;
    return el('li', seat === ME ? 'own' : '',
      el('b', 'place', String(i + 1)),
      el('span', 'place-name', el('b', '', chief(seat, g.players)), ` — ${place(seat, g.players)}`),
      el('span', 'facts', el('span', 'fact', 'Баллы ', el('b', '', count(points))), el('span', 'fact', 'Убыло ', el('b', '', String(departed)))));
  }));
  rows.id = 'places';
  return el('section', 'screen',
    el('h1', 'heading', 'Годовой отчёт'),
    el('p', 'stamp', winner === ME ? 'Лучший отдел года — ваш' : `Лучший отдел года — ${chief(winner, g.players)}`),
    ...(DECIDED[by] ? [el('p', '', DECIDED[by])] : []),
    rows,
    el('p', 'small', 'Все убывшие доехали, с чемоданами и суточными. Отдел — на прежнем месте.'),
    el('div', 'actions',
      button('again', 'Ещё партия', 'main', onAgain),
      button('toTitle', 'На титул', 'plain', onTitle)));
}
