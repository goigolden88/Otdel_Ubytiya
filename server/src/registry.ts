// Реестр комнат: коды живых, пределы и счёт промахов. Один на сервер (объект с постоянным именем),
// поэтому код проверяется здесь, а чужую комнату перебором даже не разбудить.

import { CODE_ALPHABET, CODE_LENGTH } from '../../src/room/protocol.ts';

export const MAX_ROOMS = 50;
export const MAX_ROOMS_PER_IP = 5;
export const FULL = 'Сейчас слишком много комнат: попробуйте позже';
export const FULL_IP = 'С этого адреса комнат уже достаточно: доиграйте в них или подождите';

// Заявка моложе этого считается живой: комнату в ней, может быть, ещё создают.
export const FRESH_MS = 60_000;

export const MAX_MISSES = 20, MISS_MS = 10 * 60_000;

export interface RegistryStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}

type Rooms = Record<string, { at: number; from: string }>;
const KEY = 'rooms';
const load = async (storage: RegistryStorage): Promise<Rooms> => (await storage.get<Rooms>(KEY)) ?? {};

function whyFull(rooms: Rooms, from: string): string | null {
  const all = Object.values(rooms);
  if (all.length >= MAX_ROOMS) return FULL;
  return all.filter((room) => room.from === from).length >= MAX_ROOMS_PER_IP ? FULL_IP : null;
}

// Комната, стираясь, освобождает место сама; если весть потерялась — у предела спрашивают каждую.
export async function reserve(
  storage: RegistryStorage, isAlive: (code: string) => Promise<boolean>, from: string, now: number, newCode: () => string = randomCode,
): Promise<{ ok: true; code: string } | { ok: false; error: string }> {
  const dead: string[] = [], before = await load(storage);
  if (whyFull(before, from)) for (const [code, { at }] of Object.entries(before)) if (now - at > FRESH_MS && !(await isAlive(code))) dead.push(code);
  // Пока спрашивали, список мог измениться: читаем заново.
  const rooms = await load(storage);
  for (const code of dead) delete rooms[code];
  const error = whyFull(rooms, from);
  let code = newCode();
  while (code in rooms) code = newCode();
  if (!error) rooms[code] = { at: now, from };
  if (!error || dead.length) await storage.put(KEY, rooms);
  return error ? { ok: false, error } : { ok: true, code };
}

export async function release(storage: RegistryStorage, code: string): Promise<void> {
  const rooms = await load(storage);
  if (!(code in rooms)) return;
  delete rooms[code];
  await storage.put(KEY, rooms);
}

// ── Промахи ──

// Живут в памяти объекта: пока перебирают, он не засыпает.
export type Misses = Map<string, { count: number; since: number }>;
const MAX_TRACKED = 5000;

// Можно ли с этого адреса войти в комнату с таким кодом.
export async function enter(storage: RegistryStorage, misses: Misses, code: string, from: string, now: number): Promise<'ok' | 'none' | 'wait'> {
  const seen = misses.get(from), recent = seen && now - seen.since < MISS_MS ? seen : null;
  if (recent && recent.count >= MAX_MISSES) return 'wait';
  if (code in await load(storage)) return 'ok';
  if (misses.size >= MAX_TRACKED) for (const [who, { since }] of misses) if (now - since >= MISS_MS || misses.size >= MAX_TRACKED) misses.delete(who);
  misses.set(from, recent ? { ...recent, count: recent.count + 1 } : { count: 1, since: now });
  return 'none';
}

// 31 знак на 256 значений байта делится неровно: лишние байты — мимо.
function randomCode(): string {
  const size = CODE_ALPHABET.length, limit = 256 - (256 % size);
  let code = '';
  while (code.length < CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(CODE_LENGTH))) {
      if (byte < limit && code.length < CODE_LENGTH) code += CODE_ALPHABET[byte % size];
    }
  }
  return code;
}

// Чей это адрес. У IPv6 дому выдают сразу /64 — считаем его одним.
export function sourceOf(ip: string | null): string {
  if (!ip) return 'unknown';
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head = '', tail] = ip.split('::') as [string, string?];
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? [] : Array.from({ length: 8 - left.length - right.length }, () => '0');
  return [...left, ...zeros, ...right].slice(0, 4).join(':').toLowerCase();
}
