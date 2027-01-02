// Экраны комнаты: «Играть с друзьями», вход по ссылке, зал и строка поверх всего — о связи и о том, что
// за вас ходил бот. Сами ничего не решают: состояние — у session.ts, переходы — у main.ts.

import { CHIEFS, DISTRICTS, type Players } from '../data/tables.ts';
import { linkOf, spelled } from '../room/address.ts';
import { MAX_NAME, type PersonView } from '../room/protocol.ts';
import type { Session } from '../room/session.ts';
import { button, el, fill } from './dom.ts';
import { seatPicture } from './map/pictures.ts';
import { landButton, tableSummary, wish } from './new-game.ts';
import { plural } from './words.ts';

// Поле с подписью; набранное живёт в draft: экран перерисуют — оно останется.
export interface Draft { name: string; code: string }
function field(id: 'name' | 'code', label: string, draft: Draft, limit: number, enter: () => void): HTMLElement {
  const input = el('input', '');
  input.id = id === 'name' ? 'roomName' : 'roomCode';
  input.value = draft[id];
  input.maxLength = limit;
  input.autocomplete = 'off';
  input.addEventListener('input', () => { draft[id] = input.value; });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') enter(); });
  return el('label', 'field-line', el('span', '', label), input);
}
const nameField = (draft: Draft, run: () => void): HTMLElement => field('name', 'Как вас зовут', draft, MAX_NAME, run);

function alert(words: string): HTMLElement[] {
  if (!words) return [];
  const node = el('p', 'question', words);
  node.id = 'roomText';
  node.setAttribute('role', 'alert');
  return [node];
}

// ── «Играть с друзьями» ──

export interface FriendsDoes {
  create(): void;
  enter(): void;                            // код набран
  resume(code: string): void;
  back(): void;
}

// busy — комната заводится; last — комната, где ещё есть место.
export function friendsScreen(draft: Draft, last: string | null, text: string, busy: boolean, does: FriendsDoes): HTMLElement {
  const create = button('createRoom', busy ? 'Заводим…' : 'Завести комнату', last ? 'plain' : 'main', does.create);
  create.disabled = busy;
  const resume = last ? [button('resumeRoom', `Вернуться в комнату ${spelled(last)}`, 'main', () => does.resume(last))] : [];
  return el('section', 'screen', el('h1', 'heading', 'Играть с друзьями'),
    el('p', 'lead', 'У каждого свой телефон и свой участок. Один заводит комнату и шлёт остальным ссылку. Пустые участки займут боты.'),
    nameField(draft, () => {}), ...alert(text),
    el('div', 'actions', ...resume, create),
    el('h2', '', 'Вас позвали?'), el('p', '', 'Откройте ссылку, которую прислали, — или наберите код:'),
    el('div', 'code-line', field('code', 'Код комнаты', draft, 200, does.enter), button('enterCode', 'Войти', 'plain', does.enter)),
    el('div', 'actions', button('back', 'Назад', 'plain', does.back)));
}

// ── Вход, связь и отказы ──

export interface DoorDoes { join(): void; again(): void; title(): void }

export function doorScreen(room: Session, draft: Draft, does: DoorDoes): HTMLElement {
  const phase = room.phase(), hall = room.hall(), title = button('toTitle', 'На титул', 'plain', does.title);
  const page = (heading: string, ...parts: HTMLElement[]): HTMLElement =>
    el('section', 'screen', el('p', 'form-number', `Комната ${spelled(room.code)}`), el('h1', 'heading', heading), ...parts);
  if (phase === 'entry') {
    const playing = hall?.stage === 'play';
    return page('Вас зовут в отдел',
      el('p', 'lead', playing ? 'Партия уже идёт: сядете на участок, за который ходит бот, и продолжите за него.' : 'Назовитесь — и ждите, пока хозяин начнёт.'),
      ...(hall?.people.length ? [el('h2', '', 'Уже здесь'), people(hall.people, null)] : []),
      nameField(draft, does.join), ...alert(room.text()),
      el('div', 'actions', button('joinRoom', 'Войти', 'main', does.join), title));
  }
  if (phase === 'connecting' || phase === 'in') {
    return page(room.failed() ? 'Нет связи с комнатой' : 'Ищем комнату…',
      el('p', '', room.failed() ? 'Пробуем ещё раз сами. Проверьте, есть ли сеть.' : 'Обычно это секунда.'),
      el('div', 'actions', ...(room.failed() ? [button('againRoom', 'Попробовать сейчас', 'main', does.again)] : []), title));
  }
  if (phase === 'elsewhere') {
    return page('Комната открыта в другой вкладке', el('p', '', 'Место одно: сейчас вы играете там — в другой вкладке или на другом телефоне.'),
      el('div', 'actions', button('againRoom', 'Играть здесь', 'main', does.again), title));
  }
  if (phase === 'old') {
    return page('Игра обновилась', el('p', '', 'Здесь открыта старая, и комната с ней не говорит. Обновите страницу; приложение — поставьте свежее.'),
      el('div', 'actions', button('reloadPage', 'Обновить страницу', 'main', () => location.reload()), title));
  }
  return page('Войти не вышло', ...alert(room.text()), el('div', 'actions', button('againRoom', 'Попробовать ещё раз', 'plain', does.again), title));
}

// ── Зал ──

// Кто здесь, какой участок просит, кто хозяин и на связи ли. you — который из них я.
function people(list: readonly PersonView[], you: number | null): HTMLElement {
  const node = el('ul', 'guests', ...list.map(({ name, wish: face, host, online }, i) => el('li', i === you ? 'own' : '',
    face === null ? el('span', 'any-land', '?') : seatPicture(face, false),
    el('span', '', el('b', '', name || 'Без имени'), el('span', 'small', [
      ...(i === you ? ['это вы'] : []), ...(host ? ['хозяин комнаты'] : []), face === null ? 'участок — какой выпадет' : `«${DISTRICTS[face]!}»`, ...(online ? [] : ['нет связи']),
    ].join(', '))))));
  node.id = 'guests';
  return node;
}

export interface HallDoes {
  share(): void;
  start(): void;
  leave(): void;
  rules(): void;
  report: (() => void) | null;              // отчёт прошлой партии, если он есть
  advise(on: boolean): void;
}

// told — что вышло с «Поделиться»; advised — звать ли советчика.
export function hallScreen(room: Session, server: string, told: string, advised: boolean, does: HallDoes): HTMLElement {
  const hall = room.hall()!, me = room.me()!, { players, stage } = hall, here = hall.people.filter(({ online, bot }) => online || !bot);
  const host = hall.people.find((one) => one.host), bots = Math.max(0, players - here.length);
  const code = el('p', 'room-code', spelled(room.code)), link = el('p', 'small room-link', linkOf(server, room.code)), said = el('p', 'small', told);
  code.id = 'code';
  link.id = 'roomLink';
  said.id = 'shareTold';
  said.setAttribute('role', 'status');

  const pressed = (node: HTMLElement, on: boolean): HTMLElement => {
    node.setAttribute('aria-pressed', String(on));
    return node;
  };
  const sizes = el('div', 'choices', ...([2, 3, 4, 5, 6] as const).map((n) => {
    const node = button(`players${n}`, String(n), 'choice', () => room.say({ type: 'setup', players: n as Players }));
    node.disabled = n < here.length;
    return pressed(node, n === players);
  }));
  const lands = el('div', 'lands', pressed(button('ownAny', 'Случайный', 'choice', () => room.say({ type: 'me', face: null })), me.wish === null),
    ...DISTRICTS.map((_, face) => {
      const taken = hall.people.find((one) => one !== me && one.wish === face), node = landButton(face, () => room.say({ type: 'me', face }));
      if (taken) {
        node.disabled = true;
        fill(node.children[node.children.length - 1]!, taken.name || CHIEFS[face]!);
      }
      return pressed(node, me.wish === face);
    }));
  const adviser = wish('adviser', 'С советчиком', 'На каждом ходу подскажет вам, что сделать и почему. Другие его не видят.', advised);
  adviser.box.addEventListener('change', () => does.advise(adviser.box.checked));
  const summary = el('p', 'summary', tableSummary(players)), filled = el('p', 'small', `Людей — ${here.length}, ${bots ? `${bots} ${plural(bots, 'участок займёт бот', 'участка займут боты', 'участков займут боты')}` : 'ботов не будет'}.`);
  summary.id = 'summary';
  filled.id = 'filled';
  const wait = el('p', 'question', `Начинает хозяин комнаты${host?.name ? ` — ${host.name}` : ''}`);
  wait.id = 'waitHost';

  return el('section', 'screen hall', el('h1', 'heading', stage === 'over' ? 'Зал: между партиями' : 'Комната'),
    el('p', '', 'Код комнаты — пришлите друзьям:'), code, link,
    button('share', 'Поделиться', me.host && here.length < 2 ? 'main' : 'plain', does.share), said,
    el('h2', '', 'Кто пришёл'), people(hall.people.filter((one) => here.includes(one)), here.indexOf(me)),
    el('h2', '', 'Сколько участков'), ...(me.host ? [sizes] : []), summary, filled,
    el('h2', '', 'Ваш участок'), lands, adviser.node,
    el('div', 'hall-start', ...(me.host ? [button('startRoom', stage === 'over' ? 'Ещё партия' : 'Начать', 'main', does.start)] : [wait])),
    el('div', 'actions',
      ...(does.report ? [button('toReport', 'Годовой отчёт', 'plain', does.report)] : []),
      button('rules', 'Правила', 'plain', does.rules), button('leaveRoom', 'Выйти из комнаты', 'plain', does.leave)));
}

// Поделиться: телефон предлагает, куда; не умеет — ссылка в буфер. Ответ — что сказать человеку.
export async function share(url: string): Promise<string> {
  const text = 'Отдел убытия: садитесь играть';
  if (typeof navigator.share === 'function' && matchMedia('(any-pointer: coarse)').matches) {
    try {
      await navigator.share({ title: 'Отдел убытия', text, url });
      return '';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return '';
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'Ссылка скопирована: вставьте её в сообщение друзьям';
  } catch {
    return 'Скопировать не вышло: выделите ссылку выше или продиктуйте код';
  }
}

// ── Строка поверх экрана ──

export interface NoteDoes { here(): void; read(): void; party(): void }

// away — человек ушёл с поля в «Правила» или протокол.
export function noteOf(room: Session, away: boolean, does: NoteDoes): { words: string; button: HTMLButtonElement | null } | null {
  const phase = room.phase();
  if (phase !== 'in') return null;
  if (!room.online()) return { words: 'Связь пропала. Подключаемся…', button: null };
  if (room.me()?.bot) return { words: 'Вы долго молчали — за вас ходит бот', button: button('iAmHere', 'Я здесь', 'main', does.here) };
  const read = button('noteRead', 'Понятно', 'plain', does.read);
  if (room.text()) return { words: room.text(), button: read };
  if (room.stood()) return { words: 'Пока вас не было, за вас ходил бот', button: read };
  if (away && room.asked()) return { words: 'Отдел ждёт вашего ответа', button: button('toParty', 'К партии', 'main', does.party) };
  return null;
}
