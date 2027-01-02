// Запуск и переходы между экранами. Экран — запись в истории браузера: «Назад»
// телефона, браузера и кнопка на экране делают одно и то же. Открытый вопрос — тоже
// запись, поэтому «Назад» закрывает его первым.
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { adviceMemory } from './advice.ts';
import { hintMemory, type Hints } from './hints.ts';
import { markNews, seenNews, unseen } from './news.ts';
import { NEWS } from './data/news.ts';
import { createParty, restoreParty, sit, type Party } from './party.ts';
import { codeFrom, createUrl, hashOf, linkOf, serverOf, socketUrl } from './room/address.ts';
import { roomMemory } from './room/memory.ts';
import type { RoomCreated, RoomRefused } from './room/protocol.ts';
import { enter, type Session, type Socket } from './room/session.ts';
import { erase, load, save } from './save.ts';
import { tipsMemory } from './tips.ts';
import { screenLock } from './ui/awake.ts';
import { el, fill } from './ui/dom.ts';
import { gameScreen, newView } from './ui/game.ts';
import { newGameScreen, type Start } from './ui/new-game.ts';
import { newsScreen } from './ui/news.ts';
import { protocolScreen } from './ui/protocol.ts';
import { reportScreen } from './ui/report.ts';
import { doorScreen, friendsScreen, hallScreen, noteOf, share, type Draft } from './ui/room.ts';
import { rulesScreen } from './ui/rules.ts';
import { titleScreen } from './ui/title.ts';

type Screen = 'title' | 'new-game' | 'game' | 'protocol' | 'rules' | 'news' | 'report' | 'friends' | 'room';

const root = document.querySelector<HTMLElement>('#app')!;
const hints = hintMemory();
const advice = adviceMemory();
const tips = tipsMemory();
// Советчик говорит о том же и подробнее: при нём подсказки первой партии молчат.
const quiet: Hints = { ...hints, wants: (id) => !advice.on() && !now()?.watch && hints.wants(id) };

let party: Party | null = restoreParty(load()); // начатая: до годового отчёта
let report: Party | null = null;            // последняя сданная в этом запуске
let drawn: Screen = 'title';                // что на экране: от истории отстаёт на миг
let closeQuestion: (() => void) | null = null;
const view = newView();                     // каким оставили поле
const now = (): Party | null => (room ? room.party() : party); // партия, о которой экран
let section: string | null = null;          // раздел «Правил», который открыл советчик

// Прогон и разбор ошибок задают зерно в адресе: ?seed=7, следующая партия — 8.
const givenSeed = new URLSearchParams(location.search).get('seed');
let nextSeed = givenSeed && /^\d+$/.test(givenSeed) ? Number(givenSeed) >>> 0 : null;

function takeSeed(): number {
  return nextSeed === null ? Math.floor(Math.random() * 2 ** 32) : nextSeed++;
}

// ── Партия ──

// Поле встаёт на место «Новой партии» или отчёта: «Назад» с него — титул.
function start({ players, own, adviser, watch }: Start): void {
  advice.choose(adviser);
  hints.newParty();
  party = { ...createParty(players, takeSeed(), own), ...(watch ? { watch } : {}) };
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

// ── Комната ──

const native = Capacitor.isNativePlatform(), server = serverOf(location, native);
const rooms = roomMemory(), awake = screenLock();
const draft: Draft = { name: rooms.name(), code: '' };
let room: Session | null = null;            // открыта, пока на экране она или «Правила» и протокол из неё
let roomView = newView();
let page: 'party' | 'report' | 'hall' = 'party'; // что показать, когда партия есть
let started: Party | null = null;           // партия, с которой начат показ
let shownRoom = '';                         // что из комнаты нарисовано: поле живёт само, прочее — заново
let shownLook = '';                         // …и по каким сведениям
let making = false, refused = '', told = '';
const note = el('div', 'room-note');
note.id = 'roomNote';
note.hidden = true;
note.setAttribute('role', 'status');
document.body.append(note);

const openRoom = (code: string, replace = false): void => open('room', replace, code);

async function createRoom(): Promise<void> {
  if (making) return;
  [making, refused] = [true, ''];
  rooms.call(draft.name.trim());
  redraw();
  try {
    const answer = await (await fetch(createUrl(server), { method: 'POST' })).json() as RoomCreated | RoomRefused;
    if ('error' in answer) refused = answer.error;
    else {
      rooms.keep(answer.code, answer.key);
      making = false;
      if (drawn === 'friends') return openRoom(answer.code);
    }
  } catch {
    refused = 'Сервер комнат не отвечает. Проверьте, есть ли сеть, и попробуйте ещё раз';
  }
  making = false;
  if (drawn === 'friends') redraw();
}

function enterCode(): void {
  const code = codeFrom(draft.code);
  rooms.call(draft.name.trim());
  refused = code ? '' : 'Это не код: в нём десять знаков, без нуля, единицы и букв O, I, L';
  if (!code) return redraw();
  draft.code = '';
  openRoom(code);
}

// Комната нужна этому экрану — открыть её; не нужна — уйти: место остаётся, через минуту за нас пойдёт бот.
function attend(code: string | null): void {
  if (room?.code === code) return;
  room?.close();
  room = null;
  [started, page, told, shownRoom] = [null, 'party', '', ''];
  if (code) {
    room = enter(code, rooms.key(code), draft.name.trim(), {
      changed: roomChanged,
      kept: (key) => rooms.keep(code, key),
      lost: () => rooms.forget(code),
    }, () => new WebSocket(socketUrl(server, code)) as Socket);
  }
  awake(room !== null);
}

// Что из комнаты сейчас на экране. Поле и отчёт держатся за партию: остальное о них приходит само.
function roomPage(): 'door' | 'hall' | 'field' | 'report' {
  if (!room || room.phase() !== 'in' || !room.hall() || !room.me()) return room?.party() && room.phase() === 'in' ? 'field' : 'door';
  const game = room.party()?.game;
  if (!game) return room.hall()!.stage === 'hall' || room.me()!.seat === null ? 'hall' : 'door';
  return page === 'party' ? 'field' : page === 'report' && game.result ? 'report' : 'hall';
}

function roomChanged(): void {
  if (!room) return;                        // ещё открывается
  const next = room.party();
  if (next !== started) {
    started = next;
    roomView = newView();
    // Вернулись, а год уже сдан, — сразу отчёт.
    page = next?.game.result ? 'report' : 'party';
    if (next && !next.game.result) hints.newParty();
    if (drawn === 'protocol') return open('room', true);
    shownRoom = '';
  }
  sit(room.seat(), room.guests());
  drawNote();
  if (drawn !== 'room') return;
  const is = roomPage();
  if (is === 'field' && shownRoom === 'field') return;
  // Прислали то же самое — не перерисовывать: кнопка ушла бы из-под пальца.
  const look = JSON.stringify([is, room.phase(), room.failed(), room.text(), room.hall()]);
  if (is === shownRoom && look === shownLook) return;
  shownLook = look;
  redraw();
}

function drawNote(): void {
  const is = room && noteOf(room, drawn === 'rules' || drawn === 'protocol', {
    here: () => room?.say({ type: 'back' }), read: () => room?.read(), party: back,
  });
  note.hidden = !is;
  note.className = shownRoom === 'field' && drawn === 'room' ? 'room-note on-field' : 'room-note';
  const words = is ? is.words : '';
  if (note.dataset.words === words && is) return;
  note.dataset.words = words;
  fill(note, ...(is ? [el('span', '', is.words), ...(is.button ? [is.button] : [])] : []));
}

function roomScreen(here: Session): HTMLElement {
  const is = shownRoom = roomPage(), game = here.party()?.game, host = here.me()?.host === true;
  const again = (): void => here.say({ type: 'start' });
  const show = (next: typeof page) => () => {
    page = next;
    redraw();
    window.scrollTo(0, 0);
  };
  if (is === 'door') {
    return doorScreen(here, draft, {
      join: () => {
        rooms.call(draft.name.trim());
        here.join(draft.name.trim());
      },
      again: here.again, title: toTitle,
    });
  }
  if (is === 'hall') {
    return hallScreen(here, server, told, advised(), {
      share: () => void share(linkOf(server, here.code)).then((words) => {
        told = words;
        if (room === here && shownRoom === 'hall' && drawn === 'room') redraw();
      }),
      start: again, rules: () => openRules(null), report: game?.result ? show('report') : null,
      advise: advice.choose,
      leave: () => {
        here.leave();
        toTitle();
      },
    });
  }
  if (is === 'report') {
    const first = here.hall()?.people.find((one) => one.host);
    return reportScreen(game!, again, toTitle, undefined, {
      again: host, wait: host ? '' : `Ещё партию начинает хозяин комнаты${first?.name ? ` — ${first.name}` : ''}.`, hall: show('hall'),
    });
  }
  if (!advice.chosen()) advice.choose(advised());
  return gameScreen(here.party()!, {
    ...question, moved() {}, title: toTitle, protocol: () => open('protocol'), rules: openRules, report: show('report'),
  }, quiet, roomView, advice, tips);
}

// Советчик: как выбрали; ещё не выбирали — новичку он нужен.
const advised = (): boolean => (advice.chosen() ? advice.on() : !hints.restorable() && !party);

document.addEventListener('visibilitychange', () => { if (!document.hidden) room?.woke(); });
window.addEventListener('online', () => room?.woke());

// ── Экраны ──

const back = (): void => history.back();
const toTitle = (): void => history.go(-depth());

// Закрытый вопрос уходит из истории не сразу. Открылся следующий — его запись ждёт этого.
let leaving = false;
const pushQuestion = (): void => history.pushState({ screen: drawn, depth: depth() + 1, question: true, ...(room ? { room: room.code } : {}) }, '');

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

function openRules(about?: string | null): void {
  section = about ?? null;
  open('rules');
}

function build(screen: Screen): HTMLElement {
  if (screen === 'new-game') return newGameScreen(start, back, advised(), tips);
  if (screen === 'room' && room) return roomScreen(room);
  if (screen === 'friends') {
    return friendsScreen(draft, rooms.last(), refused, making, { create: () => void createRoom(), enter: enterCode, resume: (code) => {
      rooms.call(draft.name.trim());
      openRoom(code);
    }, back });
  }
  if (screen === 'report' && report) {
    const { game, watch = false, decisions } = report;
    return reportScreen(game, () => start({ players: game.players, own: null, adviser: advice.on(), watch }), toTitle, decisions);
  }
  // Начатая партия доигрывается по своим правилам (без приказов и расписок, если начата до них), и из
  // неё речь о них; с титула — о тех, по которым начнут новую.
  if (screen === 'rules') return rulesScreen(hints, back, advice, section, ['game', 'room'].includes(history.state?.from) ? now()?.game.rules.options : undefined, tips);
  if (screen === 'news') {
    const fresh = unseen(NEWS, seenNews());
    markNews(NEWS);
    return newsScreen(fresh, back);
  }
  if (screen === 'protocol' && now()) return protocolScreen(now()!.game, back);
  if (screen === 'title' || !party) {
    return titleScreen(party && party.game, unseen(NEWS, seenNews()).length > 0, {
      ...question,
      resume: () => open('game'),
      newGame: () => open('new-game', closeQuestion !== null),
      friends: () => {
        refused = '';
        open('friends', closeQuestion !== null);
      },
      rules: () => openRules(null),
      news: () => open('news'),
    }, rooms.last());
  }
  return gameScreen(party, {
    ...question,
    moved: () => save(party),
    title: toTitle,
    protocol: () => open('protocol'),
    rules: openRules,
    report: finish,
  }, quiet, view, advice, tips);
}

// Тот же экран заново: где стоял курсор или фокус, там и останется.
function redraw(): void {
  leaveField();
  const held = document.activeElement?.id ?? '', at = document.activeElement instanceof HTMLInputElement ? document.activeElement.selectionStart : null;
  fill(root, build(drawn));
  drawNote();
  const node = held ? document.getElementById(held) : null;
  node?.focus({ preventScroll: true });
  if (at !== null && node instanceof HTMLInputElement && node.type === 'text') node.setSelectionRange(at, at);
}

// Поле убирают с экрана. Открытый в нём вопрос — запись в истории: её закрывает «Назад».
function leaveField(): void {
  for (const one of [view, roomView]) {
    one.left?.();
    one.left = null;
  }
  if (closeQuestion && !leaving) question.answered();
  closeQuestion = null;
}

function draw(screen: Screen): void {
  drawn = screen;
  closeQuestion = null;
  for (const one of [view, roomView]) {
    one.left?.();
    one.left = null;
  }
  attend(history.state?.room ?? null);
  sit(room?.seat(), room?.guests());
  fill(root, build(screen));
  drawNote();
  window.scrollTo(0, 0);
  if (screen === 'rules' && section) document.getElementById(`rules-${section}`)?.scrollIntoView();
}

// ── История ──

const depth = (): number => history.state?.depth ?? 0;   // сколько записей до титула

// from — с какого экрана пришли: помнит и перезагрузка. code — комната: «Правила» и протокол открывают
// из неё, и она живёт дальше; в адресе её код, чтобы перезагрузка вернула туда же.
function open(screen: Screen, replace = false, code: string | null = history.state?.room ?? null): void {
  const from = drawn, state = { screen, from, ...(code ? { room: code } : {}) }, url = code ? hashOf(code) : undefined;
  if (replace) history.replaceState({ ...state, depth: depth() }, '', url);
  else history.pushState({ ...state, depth: depth() + 1 }, '', url);
  draw(screen);
}

// Адрес со ссылкой в комнату: открыли её или вставили в ту же вкладку. Под комнатой — титул, как и везде.
function follow(): boolean {
  const code = history.state ? null : codeFrom(location.hash.slice(1));
  if (!code) return false;
  history.replaceState({ screen: 'title', depth: 0 }, '', location.pathname + location.search);
  history.pushState({ screen: 'room', from: 'title', depth: 1, room: code }, '', hashOf(code));
  return true;
}

// Партии уже нет или отчёт остался в прошлом запуске — показывать нечего, кроме титула.
function current(): Screen {
  const screen: Screen = history.state?.screen ?? 'title';
  if (screen === 'report') return report ? screen : 'title';
  if (history.state?.room) return screen === 'protocol' && !room?.party() ? 'room' : screen;
  return party || screen === 'new-game' || screen === 'rules' || screen === 'news' || screen === 'friends' ? screen : 'title';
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
  if (follow()) return draw('room');
  if (skipEmpty()) return;
  const screen = current();
  if (screen !== drawn || (history.state?.room ?? null) !== (room?.code ?? null)) return draw(screen);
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
if (native) {
  void App.addListener('backButton', () => {
    if (atRoot()) void App.minimizeApp();
    else history.back();
  });
}

follow();
draw(current());
skipEmpty();
