import { ME } from '../party.ts';
import { spelled } from '../room/address.ts';
import type { Game } from '../rules/types.ts';
import { button, el, fill } from './dom.ts';
import { count } from './words.ts';

export interface TitleDoes {
  resume(): void;
  newGame(): void;
  friends(): void;
  rules(): void;
  news(): void;
  ask(close: () => void): void;             // открылся вопрос; close — его закрыл «Назад»
  answered(): void;                         // вопрос закрыла своя кнопка
}

export const startedNote = (g: Game): string =>
  `Квартал ${g.quarter} из ${g.rules.quarters}, баллов ${count(g.districts[ME]!.points)}`;

// room — код комнаты, куда можно вернуться; started — начатая партия, если она есть; unread — в «Что нового» есть непрочитанное.
export function titleScreen(started: Game | null, unread: boolean, does: TitleDoes, room: string | null = null): HTMLElement {
  const version = `Сборка ${__APP_VERSION__}${__APP_BUILD__ ? `.${__APP_BUILD__}` : ''} · ${__APP_COMMIT__}`;
  const actions = el('div', 'actions');

  function choices(): void {
    const rules = button('rules', 'Правила', 'plain', does.rules);
    const news = button('news', 'Что нового', 'plain', does.news);
    if (unread) news.append(' ', el('span', 'button-note', 'есть непрочитанное'));
    const friends = button('friends', 'Играть с друзьями', 'plain', does.friends);
    if (room) friends.append(' ', el('span', 'button-note', `есть комната ${spelled(room)}`));
    if (!started) return fill(actions, button('newGame', 'Новая партия', 'main', does.newGame), friends, rules, news);
    const resume = button('resume', 'Продолжить', 'main', does.resume);
    resume.append(' ', el('span', 'button-note', startedNote(started)));
    fill(actions, resume, button('newGame', 'Новая партия', 'plain', question), friends, rules, news);
  }

  function question(): void {
    does.ask(choices);
    const text = el('p', 'question', 'Начатая партия закроется без отчёта');
    text.setAttribute('role', 'alert');
    const keep = button('keepParty', 'Оставить партию', 'main', () => { choices(); does.answered(); });
    fill(actions, text, keep, button('dropParty', 'Начать новую', 'plain', does.newGame));
    keep.focus({ preventScroll: true });
  }

  choices();
  return el('section', 'screen title-screen',
    el('p', 'form-number', 'Форма № 0. Заполняется до начала'),
    el('h1', 'title', 'Отдел убытия'),
    el('p', 'stamp', 'Убыл по собственному желанию отдела'),
    el('p', 'lead', 'Вы — начальник участка Службы убытия звериной страны. Наверху ждут лучший годовой отчёт. Кто здесь лишний, решает бумага: через дорогу тот же зверь в полном порядке.'),
    actions,
    el('p', 'small', version),
  );
}
