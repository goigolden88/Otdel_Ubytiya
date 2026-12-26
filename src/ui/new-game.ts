import { CHIEFS, DISTRICTS, SMEZHNIK, TABLES, type Players } from '../data/tables.ts';
import { button, el } from './dom.ts';

const BOTS = [1, 2, 3, 4, 5] as const;

// 1 бот, 2 бота, 5 ботов.
export function plural(n: number, one: string, few: string, many: string): string {
  const tail = n % 100;
  if (tail >= 11 && tail <= 14) return many;
  if (n % 10 === 1) return one;
  return n % 10 >= 2 && n % 10 <= 4 ? few : many;
}

export function tableSummary(players: Players): string {
  const { quarters, zones, minutes } = TABLES[players];
  return `${quarters} ${plural(quarters, 'квартал', 'квартала', 'кварталов')}, `
    + `${zones.length} ${plural(zones.length, 'нейтральная зона', 'нейтральные зоны', 'нейтральных зон')} `
    + `(${zones.join(', ')}), около ${minutes} ${plural(minutes, 'минуты', 'минут', 'минут')}`;
}

export function newGameScreen(onBack: () => void): HTMLElement {
  let bots: number = 3;
  const choices = el('div', 'choices');
  choices.setAttribute('role', 'group');
  choices.setAttribute('aria-labelledby', 'botsLabel');
  const summary = el('p', 'summary');
  summary.id = 'summary';
  const districts = el('ul', 'districts');
  districts.id = 'districts';
  const notice = el('p', 'notice');
  notice.id = 'notice';
  notice.setAttribute('role', 'status');

  const show = () => {
    const players = (bots + 1) as Players;
    for (const b of choices.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.id === `bots${bots}`));
    summary.textContent = tableSummary(players);
    const rows = Array.from({ length: players }, (_, i) =>
      el('li', i === 0 ? 'own' : '', el('b', '', CHIEFS[i]!), ` — участок «${DISTRICTS[i]!}»`));
    if (TABLES[players].smezhnik) {
      rows.push(el('li', '', el('b', '', SMEZHNIK), ' — автомат: принимает за печать, сам не ходит'));
    }
    districts.replaceChildren(...rows);
    notice.textContent = '';
  };

  for (const n of BOTS) {
    choices.append(button(`bots${n}`, String(n), 'choice', () => { bots = n; show(); }));
  }
  const label = el('h2', '', 'Сколько соседей-ботов');
  label.id = 'botsLabel';
  const screen = el('section', 'screen',
    el('h1', 'heading', 'Новая партия'),
    label, choices, summary, districts, notice,
    el('div', 'actions',
      button('start', 'Принять участок', 'main', () => {
        notice.textContent = 'Приёмная закрыта: правила на подписи. Откроется в одной из ближайших сборок.';
      }),
      button('back', 'Назад', 'plain', onBack)),
  );
  show();
  return screen;
}
