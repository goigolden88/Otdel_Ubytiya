import { CHIEFS, DISTRICTS, SMEZHNIK, TABLES, type Players } from '../data/tables.ts';
import { chiefPicture } from './beasts.ts';
import { button, el, fill } from './dom.ts';
import { seatPicture } from './map/pictures.ts';
import { plural } from './words.ts';

const BOTS = [1, 2, 3, 4, 5] as const;

export function tableSummary(players: Players): string {
  const { quarters, zones, minutes } = TABLES[players];
  return `${quarters} ${plural(quarters, 'квартал', 'квартала', 'кварталов')}, `
    + `${zones.length} ${plural(zones.length, 'нейтральная зона', 'нейтральные зоны', 'нейтральных зон')} `
    + `(${zones.join(', ')}), около ${minutes} ${plural(minutes, 'минуты', 'минут', 'минут')}`;
}

// adviser — предложить ли советчика сразу.
export function newGameScreen(onStart: (players: Players, adviser: boolean) => void, onBack: () => void, adviser = false): HTMLElement {
  let bots: number = 3;
  const choices = el('div', 'choices');
  choices.setAttribute('role', 'group');
  choices.setAttribute('aria-labelledby', 'botsLabel');
  const summary = el('p', 'summary');
  summary.id = 'summary';
  const districts = el('ul', 'districts');
  districts.id = 'districts';

  const show = () => {
    const players = (bots + 1) as Players;
    for (const b of choices.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.id === `bots${bots}`));
    summary.textContent = tableSummary(players);
    const rows = Array.from({ length: players }, (_, i) =>
      el('li', i === 0 ? 'chief own' : 'chief', chiefPicture(CHIEFS[i]!) ?? seatPicture(i, false),
        el('span', '', el('b', '', CHIEFS[i]!), ` — участок «${DISTRICTS[i]!}»`)));
    if (TABLES[players].smezhnik) {
      rows.push(el('li', 'chief', seatPicture(players, true),
        el('span', '', el('b', '', SMEZHNIK), ' — автомат: принимает за печать, сам не ходит')));
    }
    fill(districts, ...rows);
  };

  for (const n of BOTS) {
    choices.append(button(`bots${n}`, String(n), 'choice', () => { bots = n; show(); }));
  }
  const label = el('h2', '', 'Сколько соседей-ботов');
  label.id = 'botsLabel';
  const wants = el('input', '');
  wants.type = 'checkbox';
  wants.id = 'adviser';
  wants.checked = adviser;
  const helper = el('label', 'adviser-choice', wants, el('span', '', el('b', '', 'С советчиком'),
    el('span', 'small', 'На каждом ходу подскажет, что сделать, и объяснит почему. Решаете вы.')));
  const screen = el('section', 'screen new-game',
    el('h1', 'heading', 'Новая партия'),
    label, choices, summary, helper, districts,
    el('div', 'actions',
      button('start', 'Принять участок', 'main', () => onStart((bots + 1) as Players, wants.checked)),
      button('back', 'Назад', 'plain', onBack)),
  );
  show();
  return screen;
}
