import { CHIEFS, DISTRICTS, SMEZHNIK, TABLES, type Players } from '../data/tables.ts';
import type { TipsMemory } from '../tips.ts';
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

export interface Start {
  players: Players;
  own: number | null;                       // какой участок взяли сами; null — какой выпадет
  adviser: boolean;
  watch: boolean;                           // за игрока ходит советчик
}

// Кнопка участка: знак — тот же, что на карте; начальник — кем там быть.
export function landButton(face: number, onClick: () => void): HTMLButtonElement {
  const node = button(`own${face}`, '', 'choice land', onClick);
  node.append(el('span', 'land-faces', chiefPicture(CHIEFS[face]!)!, seatPicture(face, false)), el('b', '', DISTRICTS[face]!), el('span', 'small', CHIEFS[face]!));
  return node;
}

// Галочка с пояснением.
export function wish(id: string, title: string, note: string, on: boolean): { node: HTMLElement; box: HTMLInputElement } {
  const box = el('input', '');
  box.type = 'checkbox';
  box.id = id;
  box.checked = on;
  return { box, node: el('label', 'adviser-choice', box, el('span', '', el('b', '', title), el('span', 'small', note))) };
}

// adviser — предложить ли советчика сразу. tips — подсказки под мышью: помнятся сразу, и без партии.
export function newGameScreen(onStart: (start: Start) => void, onBack: () => void, adviser = false, tips: TipsMemory | null = null): HTMLElement {
  let bots: number = 3, own: number | null = null;
  const group = (label: string, className: string): HTMLElement => {
    const node = el('div', className);
    node.setAttribute('role', 'group');
    node.setAttribute('aria-labelledby', label);
    return node;
  };
  const choices = group('botsLabel', 'choices'), lands = group('ownLabel', 'lands');
  const summary = el('p', 'summary'), fate = el('p', 'small');
  summary.id = 'summary';
  fate.id = 'fate';

  const pressed = (node: HTMLElement, on: boolean): void => node.setAttribute('aria-pressed', String(on));
  const show = () => {
    const players = (bots + 1) as Players;
    for (const b of choices.children) pressed(b as HTMLElement, b.id === `bots${bots}`);
    for (const b of lands.children) pressed(b as HTMLElement, b.id === (own === null ? 'ownAny' : `own${own}`));
    fill(summary, tableSummary(players));
    fill(fate, `Соседи — с остальных участков, по жребию.${TABLES[players].smezhnik ? ` Третий сосед — ${SMEZHNIK}, автомат: принимает за печать, сам не ходит.` : ''}`);
  };

  for (const n of BOTS) {
    choices.append(button(`bots${n}`, String(n), 'choice', () => { bots = n; show(); }));
  }
  lands.append(button('ownAny', 'Случайный', 'choice', () => { own = null; show(); }));
  DISTRICTS.forEach((_, face) => lands.append(landButton(face, () => { own = face; show(); })));
  const label = el('h2', '', 'Сколько соседей-ботов'), ownLabel = el('h2', '', 'Ваш участок');
  label.id = 'botsLabel';
  ownLabel.id = 'ownLabel';
  const advised = wish('adviser', 'С советчиком', 'На каждом ходу подскажет, что сделать, и объяснит почему. Решаете вы.', adviser);
  const watched = wish('watch', 'Смотреть, как играют', 'Советчик сам ходит за вас. Забрать у него ход можно в любой миг.', false);
  const named = tips && wish('tips', 'Подсказки на карте', 'Наведите мышь на любой предмет — игра скажет, что это и что с ним делают.', tips.on());
  named?.node.classList.add('for-mouse');
  named?.box.addEventListener('change', () => tips!.choose(named.box.checked));
  const screen = el('section', 'screen new-game',
    el('h1', 'heading', 'Новая партия'),
    label, choices, summary, advised.node, watched.node, ...(named ? [named.node] : []), ownLabel, lands, fate,
    el('div', 'actions',
      button('start', 'Принять участок', 'main', () => onStart({ players: (bots + 1) as Players, own, adviser: advised.box.checked, watch: watched.box.checked })),
      button('back', 'Назад', 'plain', onBack)),
  );
  show();
  return screen;
}
