import { button, el } from './dom.ts';

export function titleScreen(onNewGame: () => void): HTMLElement {
  const version = `Сборка ${__APP_VERSION__}${__APP_BUILD__ ? `.${__APP_BUILD__}` : ''} · ${__APP_COMMIT__}`;
  return el('section', 'screen title-screen',
    el('p', 'form-number', 'Форма № 0. Заполняется до начала'),
    el('h1', 'title', 'Отдел убытия'),
    el('p', 'stamp', 'Убыл по собственному желанию отдела'),
    el('p', 'lead', 'Вы — начальник участка Службы убытия звериной страны. Наверху ждут лучший годовой отчёт. Кто здесь лишний, решает бумага: через дорогу тот же зверь в полном порядке.'),
    el('div', 'actions', button('newGame', 'Новая партия', 'main', onNewGame)),
    el('p', 'small', version),
  );
}
