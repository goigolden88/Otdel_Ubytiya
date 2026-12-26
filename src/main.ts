// Запуск и переходы между экранами. Экран — запись в истории браузера: «Назад»
// телефона, браузера и кнопка на экране делают одно и то же.
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import type { Players } from './data/tables.ts';
import { createParty, type Party } from './party.ts';
import { fill } from './ui/dom.ts';
import { gameScreen } from './ui/game.ts';
import { newGameScreen } from './ui/new-game.ts';
import { protocolScreen } from './ui/protocol.ts';
import { reportScreen } from './ui/report.ts';
import { titleScreen } from './ui/title.ts';

type Screen = 'title' | 'new-game' | 'game' | 'protocol' | 'report';

const root = document.querySelector<HTMLElement>('#app')!;

let party: Party | null = null;             // живёт до закрытия страницы
let fieldScroll = 0;                        // где стояло поле, когда открыли протокол

// Прогон и разбор ошибок задают зерно в адресе: ?seed=7, следующая партия — 8.
const givenSeed = new URLSearchParams(location.search).get('seed');
let nextSeed = givenSeed && /^\d+$/.test(givenSeed) ? Number(givenSeed) >>> 0 : null;

function takeSeed(): number {
  return nextSeed === null ? Math.floor(Math.random() * 2 ** 32) : nextSeed++;
}

function start(players: Players, replace: boolean): void {
  party = createParty(players, takeSeed());
  fieldScroll = 0;
  open('game', replace);
}

function build(screen: Screen): HTMLElement {
  const back = () => history.back();
  if (screen === 'new-game') return newGameScreen((players) => start(players, false), back);
  if (screen === 'title' || !party) return titleScreen(() => open('new-game'));
  const { game } = party;
  if (screen === 'protocol') return protocolScreen(game, back);
  if (screen === 'report' && game.result) return reportScreen(game, () => start(game.players, true), () => history.go(-depth()));
  return gameScreen(party, () => { fieldScroll = window.scrollY; open('protocol'); }, () => open('report', true));
}

function draw(screen: Screen, scroll = 0): void {
  fill(root, build(screen));
  window.scrollTo(0, scroll);
}

const depth = (): number => history.state?.depth ?? 0;   // сколько записей до титула

function open(screen: Screen, replace = false): void {
  if (replace) history.replaceState({ screen, depth: depth() }, '');
  else history.pushState({ screen, depth: depth() + 1 }, '');
  draw(screen);
}

// Партии в памяти нет (страницу перезагрузили) — остаётся титул.
function current(): Screen {
  const screen: Screen = history.state?.screen ?? 'title';
  return party || screen === 'new-game' ? screen : 'title';
}

history.scrollRestoration = 'manual';
window.addEventListener('popstate', () => {
  const screen = current();
  draw(screen, screen === 'game' ? fieldScroll : 0);
});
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
