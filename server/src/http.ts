// Что отвечает сервер на адреса /api/: создать комнату и войти в неё. Всё остальное — страница игры.
// Без привязки к Cloudflare: реестр и комнату даёт index.ts, в тестах — подделки.

import { CODE_PATTERN, PROTOCOL_VERSION, ROOMS_PATH, TEXTS, type RoomCreated, type RoomRefused } from '../../src/room/protocol.ts';
import { sourceOf } from './registry.ts';

export interface Deps {
  reserve(from: string): Promise<{ ok: true; code: string } | { ok: false; error: string }>;
  create(code: string): Promise<string | null>;  // ключ хозяина
  release(code: string): Promise<void>;
  enter(code: string, from: string): Promise<'ok' | 'none' | 'wait'>;
  connect(code: string, request: Request): Promise<Response>;
  refuse(why: 'none' | 'wait'): Response;         // WebSocket, который говорит почему и закрывается
  page(request: Request): Promise<Response>;
}

// Читать ответ можно с любой страницы: приложение для Android и игра одним файлом открыты не с этого
// адреса. Ни входа, ни cookie у сервера нет — чужой странице взять здесь нечего.
const json = (status: number, body: RoomCreated | RoomRefused): Response => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
});
const refusal = (status: number, error: string): Response => json(status, { v: PROTOCOL_VERSION, error });

export async function respond(request: Request, deps: Deps): Promise<Response> {
  const url = new URL(request.url), { pathname } = url;
  if (pathname !== '/api' && !pathname.startsWith('/api/')) return deps.page(request);
  const from = sourceOf(request.headers.get('CF-Connecting-IP'));
  if (pathname === ROOMS_PATH) {
    if (request.method !== 'POST') return refusal(405, 'Комнату создают запросом POST');
    // Тела у запроса нет, и читать присланное незачем.
    if (url.searchParams.get('v') !== String(PROTOCOL_VERSION)) return refusal(400, TEXTS.version);
    const place = await deps.reserve(from);
    if (!place.ok) return refusal(429, place.error);
    const key = await deps.create(place.code);
    if (key !== null) return json(200, { v: PROTOCOL_VERSION, code: place.code, key });
    await deps.release(place.code);
    return refusal(500, 'Комната не открылась: попробуйте ещё раз');
  }
  if (!pathname.startsWith(`${ROOMS_PATH}/`)) return refusal(404, 'Такого адреса нет');
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return refusal(426, 'Сюда подключаются по WebSocket');
  const code = pathname.slice(ROOMS_PATH.length + 1).toUpperCase();
  if (!CODE_PATTERN.test(code)) return deps.refuse('none'); // такого кода не бывает: угадать им нечего
  const answer = await deps.enter(code, from);
  return answer === 'ok' ? deps.connect(code, request) : deps.refuse(answer);
}
