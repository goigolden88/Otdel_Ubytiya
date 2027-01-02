// Телефон в комнате: соединение, своё место и партия, которая приходит шагами. Экранов здесь нет — они
// спрашивают состояние и узнают о переменах через does. Связь пропала — возвращается сам, с ключом.

import type { Guest, Link, LinkNews, Party } from '../party.ts';
import type { Game } from '../rules/types.ts';
import {
  CLOSE_ENDED, CLOSE_NO_ROOM, CLOSE_REPLACED, CLOSE_TOO_MANY, CLOSE_VERSION, PING, PING_MS, PONG, PROTOCOL_VERSION, SILENT_MS, TEXTS,
  type PersonView, type RoomMove, type ToPhone, type ToServer,
} from './protocol.ts';
import { gameOf } from './view.ts';

type Hall = Extract<ToPhone, { type: 'hall' }>;
type State = Extract<ToPhone, { type: 'state' }>;

// connecting — ещё не знаем, что там; entry — назвать имя; in — на месте; elsewhere — место открыто в
// другой вкладке; old — страница старше сервера; closed — войти нельзя, почему — в text.
export type Phase = 'connecting' | 'entry' | 'in' | 'elsewhere' | 'old' | 'closed';

export interface SessionDoes {
  changed(): void;                          // сменилось то, что показывает экран комнаты
  kept(key: string): void;                  // место есть: ключ запомнить
  lost(): void;                             // ключ больше ничего не открывает
}

// Часть WebSocket, которая нужна телефону.
export interface Socket {
  onopen: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code: number }) => void) | null;
  send(text: string): void;
  close(): void;
}

export interface Session {
  readonly code: string;
  phase(): Phase;
  online(): boolean;
  failed(): boolean;                        // до сервера достучаться не вышло
  hall(): Hall | null;
  me(): PersonView | null;
  party(): Party | null;                    // идёт или только что кончилась, и у меня в ней есть место
  seat(): number;
  guests(): readonly (Guest | null)[];
  text(): string;                           // отказ сервера словами
  stood(): boolean;                         // пока меня не было, за меня ходил бот
  asked(): boolean;                         // партия ждёт моего ответа
  read(): void;                             // text и stood прочитаны
  join(name: string): void;
  say(msg: ToServer): void;
  again(): void;                            // подключиться сейчас же
  woke(): void;                             // страницу снова видно или сеть вернулась
  leave(): void;                            // «Выйти» насовсем
  close(): void;                            // ушли с экрана: место остаётся
}

const OPEN_MS = 8000;                       // столько ждём, что соединение откроется
const ANSWER_MS = 6000;                     // …и что на ход или признак жизни хоть что-то придёт
const RETRY_MS = [300, 1000, 2000, 4000, 8000];

// Имена за столом: два одинаковых различает номер.
export function guestsOf({ people, players }: Pick<Hall, 'people' | 'players'>): (Guest | null)[] {
  const out: (Guest | null)[] = Array.from({ length: players }, () => null), seen = new Map<string, number>();
  for (const { name, seat, online, bot } of people) {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    if (seat !== null && seat < players) out[seat] = { name: name && n > 1 ? `${name} ${n}` : name, away: bot ? 'bot' : online ? null : 'lost' };
  }
  return out;
}

// Сосед просит печать — спрашивают того, кто просил его: вопрос тот же, а отвечает другой (party.ts, Link).
const seen = (game: Game, pay: boolean): Game =>
  (pay && game.ask?.kind === 'consent' ? { ...game, ask: { ...game.ask, seat: game.ask.from } } : game);

// Та же это партия или уже другая: рассадка и первые карты раздачи.
const markOf = ({ faces, log }: Game): string => JSON.stringify([faces, log.slice(0, 4)]);

export function enter(code: string, known: string | null, called: string, does: SessionDoes, open: () => Socket): Session {
  let key = known, name = called, wanted = known !== null; // wanted — войти, как только откроется
  let socket: Socket | null = null, online = false, failed = false, closed = false, tries = 0;
  let phase: Phase = 'connecting', hall: Hall | null = null, text = '', stood = false;
  let heardAt = 0, retry: ReturnType<typeof setTimeout> | undefined, guard: ReturnType<typeof setTimeout> | undefined, silence: ReturnType<typeof setTimeout> | undefined, beat: ReturnType<typeof setInterval> | undefined;

  // ── Партия ──
  let raw: Game | null = null, party: Party | null = null, field: LinkNews | null = null;
  let seat = 0, guests: readonly (Guest | null)[] = [], lastN = 0;
  let stale = false;                        // вернулись, а партия ещё не пришла: места в hall могут быть уже другой
  let queue: Game[] = [];
  const link: Link = {
    ready: () => online,
    send(move: RoomMove) {
      say({ type: 'move', n: lastN, move });
      expect();
    },
    has: () => queue.length > 0,
    take(all) {
      if (all) queue = queue.slice(-1);
      // Спрашивали меня, но следующий шаг уже есть: ответил бот — показывать этот вопрос незачем.
      while (queue.length > 1 && queue[0]!.ask?.seat === seat) queue.shift();
      return queue.shift() ?? null;
    },
    listen(next) { field = next; },
  };

  function took(msg: State): void {
    const next = gameOf(msg.log.from ? raw : null, msg);
    if (!next) return restart();            // начала партии нет: пусть пришлют целиком
    const other = !party || !raw || next.log.length < raw.log.length || markOf(raw) !== markOf(next), game = seen(next, msg.table.pay);
    raw = next;
    stale = false;
    if (other) {
      seat = msg.you;
      queue = [];
      party = { game, styles: [], link };
    } else if (msg.n !== lastN) queue = msg.log.from ? [...queue, game] : [game];
    lastN = msg.n;
    seated();
    if (other) does.changed();
    else if (field) field.came();
    else does.changed();                    // поля нет: на «Правилах» скажут, что его ждут
  }

  // Кто за столом: после hall и после новой партии.
  function seated(): void {
    if (!hall || stale || !party) return;
    const next = guestsOf(hall);
    if (JSON.stringify(next) === JSON.stringify(guests)) return;
    guests = next;
    does.changed();
    field?.people();
  }

  // ── Связь ──

  function connect(): void {
    clearTimeout(retry);
    clearTimeout(guard);
    if (closed) return;
    const mine = socket = open();
    guard = setTimeout(restart, OPEN_MS);
    mine.onopen = () => {
      if (mine !== socket) return;
      clearTimeout(guard);
      heardAt = Date.now();
      if (wanted) hello();
      clearInterval(beat);
      beat = setInterval(() => {
        if (Date.now() - heardAt > SILENT_MS) restart();
        else raise(PING);
      }, PING_MS);
    };
    mine.onmessage = ({ data }) => { if (mine === socket) take(String(data)); };
    mine.onclose = ({ code: why }) => { if (mine === socket) lost(why); };
  }

  function drop(): void {
    const old = socket;
    socket = null;
    clearTimeout(guard);
    clearInterval(beat);
    clearTimeout(retry);
    clearTimeout(silence);
    try {
      old?.close();
    } catch { /* ещё не открылось */ }
  }

  // Молчит или застряло: новое соединение, не дожидаясь, пока закроется старое.
  function restart(): void {
    if (closed) return;
    drop();
    off();
    later();
  }
  function off(): void {
    const was = online || !failed;
    online = false;
    failed = true;
    if (!was) return;
    field?.people();
    does.changed();
  }
  const later = (): void => { retry = setTimeout(connect, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]); };

  function lost(why: number): void {
    socket = null;
    drop();
    online = false;
    const stop = (next: Phase): void => {
      phase = next;
      field?.people();
      does.changed();
    };
    if (why === CLOSE_REPLACED) return stop('elsewhere');
    if (why === CLOSE_VERSION) return stop('old');
    if (why === CLOSE_NO_ROOM || why === CLOSE_ENDED) {
      text ||= TEXTS.noRoom;
      does.lost();
      return stop('closed');
    }
    if (why === CLOSE_TOO_MANY) {
      text ||= TEXTS.tooMany;
      return stop('closed');
    }
    off();
    later();
  }

  const raise = (words: string): void => {
    try {
      socket?.send(words);
    } catch { /* ещё не открылось или уже закрыто: скажет onclose */ }
  };
  const say = (msg: ToServer): void => raise(JSON.stringify({ v: PROTOCOL_VERSION, ...msg }));
  const hello = (): void => {
    say({ type: 'join', ...(key ? { key } : {}), ...(name ? { name } : {}) });
    expect();
  };
  // Послали — что-нибудь должно прийти; тишина — связи на деле нет, хотя никто её не закрывал.
  function expect(): void {
    const mine = socket, at = Date.now();
    clearTimeout(silence);
    silence = setTimeout(() => { if (mine !== null && mine === socket && heardAt < at) restart(); }, ANSWER_MS);
  }

  // ── Сообщения ──

  function take(raw_: string): void {
    heardAt = Date.now();
    if (raw_ === PONG) return;
    let msg: ToPhone;
    try {
      msg = JSON.parse(raw_) as ToPhone;
    } catch {
      return;
    }
    switch (msg.type) {
      case 'hall': {
        if (msg.you === null && phase === 'in') return; // до входа: своё место назовут следом
        // Начали ещё одну или вернулись в зал: прежней партии больше нет.
        if (hall && hall.stage === 'over' && msg.stage !== 'over' || msg.stage === 'hall') [party, raw, queue, guests] = [null, null, [], []];
        hall = msg;
        if (phase === 'connecting' && !wanted) phase = 'entry';
        seated();
        return does.changed();
      }
      case 'welcome':
        key = msg.key;
        [online, failed, tries, phase, text, stale] = [true, false, 0, 'in', '', true];
        if (msg.stood) stood = true;
        does.kept(key);
        field?.people();
        return does.changed();
      case 'state':
        return took(msg);
      case 'ended':
        text = msg.text;
        return;                             // следом закроют
      case 'error':
        return refused(msg.code, msg.text);
    }
  }

  function refused(why: Extract<ToPhone, { type: 'error' }>['code'], words: string): void {
    if (why === 'late') return;             // следом — партия целиком
    text = words;
    if (why === 'key' || why === 'closed') {
      if (why === 'key') {
        key = null;
        does.lost();
      }
      wanted = false;
      phase = 'entry';
    }
    does.changed();
    if (why === 'move' || why === 'broken' || why === 'request') field?.came(); // ответ не принят
  }

  connect();
  return {
    code,
    phase: () => phase,
    online: () => online,
    failed: () => failed,
    hall: () => hall,
    me: () => (hall && hall.you !== null ? hall.people[hall.you] ?? null : null),
    party: () => party,
    seat: () => (party ? seat : 0),
    guests: () => (party ? guests : []),
    text: () => text,
    stood: () => stood,
    asked: () => (queue[queue.length - 1] ?? party?.game)?.ask?.seat === seat,
    read() {
      text = '';
      stood = false;
      does.changed();
    },
    join(next) {
      [name, wanted, text] = [next, true, ''];
      hello();
    },
    say,
    again() {
      [tries, text] = [0, ''];
      if (phase !== 'in' && phase !== 'entry') phase = 'connecting';
      wanted = wanted || key !== null;
      if (key !== null && phase === 'entry') phase = 'connecting';
      drop();
      connect();
      does.changed();
    },
    woke() {
      if (closed || phase === 'elsewhere' || phase === 'old' || phase === 'closed') return;
      if (!socket) {
        tries = 0;
        connect();
      } else {
        raise(PING);
        expect();
      }
    },
    leave() {
      say({ type: 'leave' });
      does.lost();
      this.close();
    },
    close() {
      closed = true;
      field = null;
      drop();
    },
  };
}
