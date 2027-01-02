// Разговор телефона с сервером комнаты: сообщения JSON по WebSocket, общие числа и коды. Один на
// обе стороны; описание словами — docs/02-Архитектура.md, «Комната».

import type { Players } from '../data/tables.ts';
import type { LogEntry, Move, Rules } from '../rules/types.ts';
import type { TableView } from './view.ts';

// Меняется вместе с видом сообщений: со старой страницей сервер не говорит, а просит обновить.
export const PROTOCOL_VERSION = 1;

// ── Адреса ──

export const ROOMS_PATH = '/api/rooms';     // POST ?v=1 — новая комната; GET <путь>/<код> — WebSocket

// Без похожих знаков (0 и O, 1, I и L): код можно продиктовать. 31^10 — около 50 бит.
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 10;
export const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

// Ответ на POST: key — место того, кто создал; его хранит только этот телефон.
export interface RoomCreated { v: number; code: string; key: string }
export interface RoomRefused { v: number; error: string }

// ── Пределы ──

export const MAX_MESSAGE = 2048;            // знаков в сообщении телефона
export const MAX_NAME = 20;
// Признак жизни: телефон шлёт PING раз в PING_MS, сервер молча отвечает PONG. Молчит дольше
// SILENT_MS — связи нет.
export const PING = 'ping', PONG = 'pong';
export const PING_MS = 15_000, SILENT_MS = 35_000;
// Связи нет дольше — на вопросы отвечает бот; вернулся — снова сам.
export const AWAY_MS = 60_000;
// Связь есть, а на свой вопрос не отвечает дольше, и другие ждут, — тоже бот.
export const IDLE_MS = 5 * 60_000;

// ── Телефон → сервер; в каждом ещё v ──

// Ответ на вопрос партии. Просьбу «за печать» решает тот, кто просил переселить: pay.
export type RoomMove = Move | { kind: 'pay'; pay: boolean };

export type ToServer =
  | { type: 'join'; key?: string; name?: string } // с ключом — на своё место; без — новым, посреди партии — на место бота
  | { type: 'me'; name?: string; face?: number | null } // имя и участок до партии; null — какой выпадет
  | { type: 'setup'; players: Players }     // хозяин: сколько участков; лишние — боты
  | { type: 'start' }                       // хозяин: начать, а после отчёта — ещё одну
  | { type: 'move'; n: number; move: RoomMove } // n — из последнего state: повтор не сработает дважды
  | { type: 'back' }                        // «Я здесь»: за меня ходил бот
  | { type: 'leave' };                      // ушёл нарочно: бот — сразу, ключ ещё действует

// ── Сервер → телефон; в каждом ещё v ──

export interface PersonView {
  name: string;
  wish: number | null;                      // какой участок просит на следующую партию
  seat: number | null;                      // место в этой партии; null — она ещё не начата или без него
  host: boolean;
  online: boolean;
  bot: boolean;                             // за него сейчас отвечает бот
}

export type ErrorCode =
  | 'version'                               // страница старая: обновить
  | 'room'                                  // комнаты нет
  | 'key'                                   // ключ не от этой комнаты
  | 'closed'                                // войти новым нельзя: нет мест
  | 'late'                                  // ответ на прошлый вопрос; следом — state целиком
  | 'move'                                  // так ходить нельзя или спрашивают не вас
  | 'broken'                                // ошибка сервера: ответ не принят, партия цела
  | 'request';                              // непонятное или не ваше дело

export type ToPhone =
  // Кто в комнате: сразу после подключения, до входа, и при каждой перемене. you — место в people
  | { type: 'hall'; stage: 'hall' | 'play' | 'over'; players: Players; people: PersonView[]; you: number | null }
  // Вошёл: ключ сохранить — вернуться можно только с ним. stood — пока не было, за него ходил бот
  | { type: 'welcome'; key: string; stood?: true }
  // Партия глазами этого места. log.from — с какой своей записи продолжать; 0 — всё заново, и тогда
  // пришли и правила партии
  | { type: 'state'; n: number; you: number; table: TableView; log: { from: number; entries: LogEntry[] }; rules?: Rules }
  | { type: 'error'; code: ErrorCode; text: string }
  | { type: 'ended'; text: string };        // комнаты больше нет

// Почему сервер закрыл связь. После 4004, 4009 и 4013 самим не переподключаться.
export const CLOSE_ENDED = 4000, CLOSE_VERSION = 4001, CLOSE_NO_ROOM = 4004;
export const CLOSE_REPLACED = 4009;         // место открыто в другой вкладке или на другом телефоне
export const CLOSE_SILENT = 4010;           // молчал дольше SILENT_MS: подключиться снова
export const CLOSE_TOO_BIG = 4012;
export const CLOSE_TOO_MANY = 4013;         // слишком много попыток или соединений

export const TEXTS = {
  version: 'Страница устарела: обновите её',
  noRoom: 'Такой комнаты нет: код неверный или комнату уже убрали',
  tooMany: 'Слишком много попыток: подождите десять минут',
  crowd: 'В комнате слишком много подключений',
  tooBig: 'Слишком длинное сообщение',
  noKey: 'Этот ключ не от этой комнаты',
  playing: 'Партия идёт, и все места заняты: войти можно, когда она кончится',
  full: 'Мест больше нет',
  crowded: 'Людей в комнате больше, чем участков',
  joined: 'Вы уже вошли',
  enter: 'Сначала войдите в комнату',
  hostOnly: 'Это решает хозяин комнаты',
  notNow: 'Сейчас этого сделать нельзя',
  taken: 'Этот участок уже взяли',
  late: 'Этот вопрос уже решён',
  notYou: 'Сейчас спрашивают не вас',
  strange: 'Непонятное сообщение',
  ended: 'Комнаты больше нет: из неё все ушли',
  broken: 'На сервере что-то сломалось: ответ не принят, партия цела. Попробуйте ещё раз',
} as const;
