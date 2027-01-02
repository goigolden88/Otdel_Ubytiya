// Где сервер комнат и как выглядит ссылка в комнату. Код — после «#»: эта часть адреса серверу не уходит
// и в его журналы не попадает.

import { CODE_LENGTH, CODE_PATTERN, PROTOCOL_VERSION, ROOMS_PATH } from './protocol.ts';

// Приложение для Android и игра одним файлом открыты не с сервера — им адрес нужен постоянный; странице
// хватает своего.
const HOME = 'https://otdel-ubytiya.goigolden88.workers.dev';
export const serverOf = ({ protocol, origin }: { protocol: string; origin: string }, native: boolean): string =>
  (native || !protocol.startsWith('http') ? HOME : origin);

export const createUrl = (server: string): string => `${server}${ROOMS_PATH}?v=${PROTOCOL_VERSION}`;
export const socketUrl = (server: string, code: string): string => `${server.replace(/^http/, 'ws')}${ROOMS_PATH}/${code}`;

const MARK = 'komnata=';
export const hashOf = (code: string): string => `#${MARK}${code}`;
export const linkOf = (server: string, code: string): string => `${server}/${hashOf(code)}`;

// Код из адреса, из вставленной ссылки или набранный руками: с пробелами, дефисами и строчными буквами.
export function codeFrom(text: string): string | null {
  const at = text.toLowerCase().lastIndexOf(MARK);
  const code = (at < 0 ? text : text.slice(at + MARK.length)).toUpperCase().replace(/[\s-]/g, '');
  const given = at < 0 ? code : code.slice(0, CODE_LENGTH);
  return CODE_PATTERN.test(given) ? given : null;
}

// «ABCDE FGHJK» — так его легче прочесть вслух.
export const spelled = (code: string): string => `${code.slice(0, CODE_LENGTH / 2)} ${code.slice(CODE_LENGTH / 2)}`;
