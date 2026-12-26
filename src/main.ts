// Запуск и переходы между экранами. Экран — запись в истории браузера: «Назад»
// телефона, браузера и кнопка на экране делают одно и то же.
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { newGameScreen } from './ui/new-game.ts';
import { titleScreen } from './ui/title.ts';

type Screen = 'title' | 'new-game';

const root = document.querySelector<HTMLElement>('#app')!;

function draw(screen: Screen): void {
  root.replaceChildren(screen === 'new-game'
    ? newGameScreen(() => history.back())
    : titleScreen(() => open('new-game')));
  window.scrollTo(0, 0);
}

function open(screen: Screen): void {
  history.pushState({ screen }, '');
  draw(screen);
}

const current = (): Screen => (history.state?.screen === 'new-game' ? 'new-game' : 'title');

window.addEventListener('popstate', () => draw(current()));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !e.repeat && current() !== 'title') history.back();
});
// Титул — корень: «назад» уводит приложение в фон.
if (Capacitor.isNativePlatform()) {
  void App.addListener('backButton', () => {
    if (current() === 'title') void App.minimizeApp();
    else history.back();
  });
}

draw(current());
