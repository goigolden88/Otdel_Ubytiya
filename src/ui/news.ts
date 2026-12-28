// Экран «Что нового»: записи из data/news.ts, непрочитанные помечены.
import { NEWS } from '../data/news.ts';
import { button, el } from './dom.ts';

export function newsScreen(fresh: readonly string[], onBack: () => void): HTMLElement {
  return el('section', 'screen rules',
    el('h1', 'heading', 'Что нового'),
    ...NEWS.map(({ day, items }) => el('section', 'rules-part news',
      el('h2', '', day, ...(fresh.includes(day) ? [el('span', 'news-mark', ' · новое')] : [])),
      el('ul', '', ...items.map((line) => el('li', '', line))))),
    el('div', 'bar', el('div', 'bar-buttons', button('back', 'Назад', 'main', onBack))),
  );
}
