// Запуск и переходы между экранами. Экран — запись в истории браузера: «Назад»
// телефона, браузера и кнопка на экране делают одно и то же. Открытый вопрос — тоже
// запись, поэтому «Назад» закрывает его первым.
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { adviceMemory } from './advice.ts';
import { hintMemory, type Hints } from './hints.ts';
import { markNews, seenNews, unseen } from './news.ts';
import { NEWS } from './data/news.ts';
import { createParty, restoreParty, type Party } from './party.ts';
import { erase, load, save } from './save.ts';
import { tipsMemory } from './tips.ts';
import { fill } from './ui/dom.ts';
import { gameScreen, newView } from './ui/game.ts';
import { newGameScreen, type Start } from './ui/new-game.ts';
import { newsScreen } from './ui/news.ts';
import { partyWithOrders } from './ui/orders.ts';
import { protocolScreen } from './ui/protocol.ts';
import { reportScreen } from './ui/report.ts';
import { rulesScreen } from './ui/rules.ts';
import { titleScreen } from './ui/title.ts';

type Screen = 'title' | 'new-game' | 'game' | 'protocol' | 'rules' | 'news' | 'report';

const root = document.querySelector<HTMLElement>('#app')!;
const hints = hintMemory();
const advice = adviceMemory();
const tips = tipsMemory();
// Советчик говорит о том же и подробнее: при нём подсказки первой партии молчат.
const quiet: Hints = { ...hints, wants: (id) => !advice.on() && !party?.watch && hints.wants(id) };

let party: Party | null = restoreParty(load()); // начатая: до годового отчёта
let report: Party | null = null;            // последняя сданная в этом запуске
let drawn: Screen = 'title';                // что на экране: от истории отстаёт на миг
let closeQuestion: (() => void) | null = null;
const view = newView();                     // каким оставили поле
let section: string | null = null;          // раздел «Правил», который открыл советчик

// Прогон и разбор ошибок задают зерно в адресе: ?seed=7, следующая партия — 8.
const address = new URLSearchParams(location.search), givenSeed = address.get('seed');
let nextSeed = givenSeed && /^\d+$/.test(givenSeed) ? Number(givenSeed) >>> 0 : null;
// Новые партии этого запуска — с приказами (У-27): ?karty=1.
const create = address.get('karty') === '1' ? partyWithOrders : createParty;

function takeSeed(): number {
  return nextSeed === null ? Math.floor(Math.random() * 2 ** 32) : nextSeed++;
}

// ── Партия ──

// Поле встаёт на место «Новой партии» или отчёта: «Назад» с него — титул.
function start({ players, own, adviser, watch }: Start): void {
  advice.choose(adviser);
  hints.newParty();
  party = { ...create(players, takeSeed(), own), ...(watch ? { watch } : {}) };
  Object.assign(view, { paused: false, pace: 0, fresh: true });
  save(party);
  open('game', true);
}

function finish(): void {
  report = party;
  party = null;
  erase();
  open('report', true);
}

// ── Экраны ──

const back = (): void => history.back();
const toTitle = (): void => history.go(-depth());

// Закрытый вопрос уходит из истории не сразу. Открылся следующий — его запись ждёт этого.
let leaving = false;
const pushQuestion = (): void => history.pushState({ screen: drawn, depth: depth() + 1, question: true }, '');

const question = {
  ask(close: () => void): void {
    closeQuestion = close;
    if (!leaving) pushQuestion();
  },
  answered(): void {
    closeQuestion = null;
    if (leaving) return;                    // записи этого вопроса ещё нет
    leaving = true;
    history.back();
  },
};

function build(screen: Screen): HTMLElement {
  if (screen === 'new-game') return newGameScreen(start, back, advice.chosen() ? advice.on() : !hints.restorable() && !party, tips);
  if (screen === 'report' && report) {
    const { game, watch = false, decisions } = report;
    return reportScreen(game, () => start({ players: game.players, own: null, adviser: advice.on(), watch }), toTitle, decisions);
  }
  // Начатая партия доигрывается по своим правилам (без расписок, если начата до них) — о них и речь.
  if (screen === 'rules') return rulesScreen(hints, back, advice, section, party?.game.rules.options, tips);
  if (screen === 'news') {
    const fresh = unseen(NEWS, seenNews());
    markNews(NEWS);
    return newsScreen(fresh, back);
  }
  if (screen === 'title' || !party) {
    return titleScreen(party && party.game, unseen(NEWS, seenNews()).length > 0, {
      ...question,
      resume: () => open('game'),
      newGame: () => open('new-game', closeQuestion !== null),
      rules: () => {
        section = null;
        open('rules');
      },
      news: () => open('news'),
    });
  }
  if (screen === 'protocol') return protocolScreen(party.game, back);
  return gameScreen(party, {
    ...question,
    moved: () => save(party),
    title: toTitle,
    protocol: () => open('protocol'),
    rules: (about) => {
      section = about ?? null;
      open('rules');
    },
    report: finish,
  }, quiet, view, advice, tips);
}

function draw(screen: Screen): void {
  drawn = screen;
  closeQuestion = null;
  view.left?.();
  view.left = null;
  fill(root, build(screen));
  window.scrollTo(0, 0);
  if (screen === 'rules' && section) document.getElementById(`rules-${section}`)?.scrollIntoView();
}

// ── История ──

const depth = (): number => history.state?.depth ?? 0;   // сколько записей до титула

function open(screen: Screen, replace = false): void {
  if (replace) history.replaceState({ screen, depth: depth() }, '');
  else history.pushState({ screen, depth: depth() + 1 }, '');
  draw(screen);
}

// Партии уже нет или отчёт остался в прошлом запуске — показывать нечего, кроме титула.
function current(): Screen {
  const screen: Screen = history.state?.screen ?? 'title';
  if (screen === 'report') return report ? screen : 'title';
  return party || screen === 'new-game' || screen === 'rules' || screen === 'news' ? screen : 'title';
}

// Записи, за которыми ничего нет, — вопрос до перезагрузки или экран закрытой партии:
// с ними «Назад» пришлось бы нажимать лишний раз.
function skipEmpty(): boolean {
  const extra = history.state?.question ? 1 : current() === 'title' ? depth() : 0;
  if (extra) history.go(-extra);
  return extra > 0;
}

history.scrollRestoration = 'manual';
window.addEventListener('popstate', () => {
  const left = leaving;
  leaving = false;
  if (skipEmpty()) return;
  const screen = current();
  if (screen !== drawn) return draw(screen);
  // Экран тот же: вопрос закрыла кнопка — в истории место следующему, если он уже открыт.
  if (left) {
    if (closeQuestion) pushQuestion();
    return;
  }
  // …или его закрыл «Назад».
  const close = closeQuestion;
  closeQuestion = null;
  close?.();
});

const atRoot = (): boolean => current() === 'title' && !closeQuestion;
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !e.repeat && !atRoot()) history.back();
});
// Титул — корень: «назад» уводит приложение в фон.
if (Capacitor.isNativePlatform()) {
  void App.addListener('backButton', () => {
    if (atRoot()) void App.minimizeApp();
    else history.back();
  });
}

draw(current());
skipEmpty();
