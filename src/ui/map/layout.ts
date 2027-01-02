// Где что стоит на карте: участки кольцом, по часовой стрелке от нижнего — своего;
// слева и справа от него — его соседи. Внутри кольца — зоны. Две раскладки: стоячая для
// телефона и лежачая для компьютера; единица — точка экрана телефона шириной 360.

import type { Point } from './svg.ts';

export interface Spot extends Point { scale: number }

export interface Layout {
  width: number;
  height: number;
  wide: boolean;
  margin: number;                           // ширина счётной дорожки по краю
  districts: readonly Spot[];               // по местам за столом; вдвоём последний — «Смежник»
  zones: readonly Spot[];
  decks: Spot | null;
  event: Spot | null;                       // карта квартала; на телефоне она над картой
  rail: Point;                              // куда уходят рельсы от Вокзала
}

// Размер места в своих единицах; точка — середина.
export const OWN = { width: 336, height: 124 } as const;
export const RIVAL = { width: 108, height: 104 } as const;
export const ZONE = { width: 100, height: 78 } as const;

const PHONE = 360, PHONE_HEIGHT = 470, WIDE = 1000, WIDE_HEIGHT = 745;

// Лежачей карте меньше этого нельзя: подписи станут мельче 12 точек.
const LYING_WIDTH = 850, LYING_HEIGHT = 640;
// Стоячая карта выше своей ширины во столько раз: иначе участки и зоны не читаются.
const TALLER: Readonly<Record<number, number>> = { 4: 1.18, 6: 1.17 };

// Размер карты в точках на отведённом ей месте. Низкому окну она не по росту — тогда уже
// места или листается, но не мельчает.
export function mapSize(width: number, room: number, players: number): { width: number; height: number } {
  if (width >= LYING_WIDTH && width > room * 1.05) return { width, height: Math.max(room, LYING_HEIGHT) };
  const taller = TALLER[players] ?? 1.06, own = width < 480 ? width : Math.min(width, Math.max(PHONE, Math.floor(room / taller)));
  return { width: own, height: Math.max(room, Math.round(own * taller)) };
}

// Во сколько раз единица карты крупнее точки экрана.
export function mapScale(width: number, height: number): { scale: number; wide: boolean } {
  const wide = width >= LYING_WIDTH && width > height * 1.05;
  return { wide, scale: wide ? Math.min(width / WIDE, height / WIDE_HEIGHT) : Math.min(width / PHONE, Math.max(height, 380) / Math.min(PHONE_HEIGHT, 430)) };
}

type Places = Pick<Layout, 'districts' | 'zones' | 'decks' | 'event' | 'rail'>;

function tall(w: number, h: number, rivals: number, zones: number): Places {
  const m = 15, own = Math.min(1.25, (w - 2 * m - 8) / OWN.width);
  const top = m + 5, bottom = h - m - OWN.height * own - 8, room = bottom - top;
  const x = (share: number) => m + share * (w - 2 * m), y = (share: number) => top + share * room;
  const me: Spot = { x: w / 2, y: h - m - 5 - (OWN.height * own) / 2, scale: own };
  const wideUp = Math.min(1.2, (w - 2 * m) / 330);
  const rival = (px: number, py: number, k = 1): Spot => {
    const scale = wideUp * k, half = (RIVAL.width * scale) / 2, tallHalf = (RIVAL.height * scale) / 2;
    return { x: Math.max(m + 3 + half, Math.min(w - m - 3 - half, px)), y: Math.max(top + tallHalf, Math.min(bottom - tallHalf - 2, py)), scale };
  };
  const zone = (px: number, py: number, k = 1): Spot => ({ x: px, y: py, scale: Math.min(1.3, wideUp * k) });
  // Зоны столбиком: k — насколько крупно встают.
  const column = (count: number, from: number, to: number, largest: number): Spot[] => {
    const each = (to - from) / count, k = Math.min(largest, each / (ZONE.height + 5) / wideUp);
    return Array.from({ length: count }, (_, i) => zone(w / 2, from + each * (i + 0.5), k));
  };
  const [left, middle, right] = [x(0), w / 2, x(1)];
  const rowTop = top + RIVAL.height * wideUp;

  if (rivals === 5) {
    // На низком экране участки чуть мельче: между ними должны встать зоны.
    const k = Math.min(1, (room - 90 * wideUp) / 2 / (RIVAL.height * wideUp)), half = (RIVAL.height * wideUp * k) / 2;
    const [first, second, third] = column(3, top + 2 * half + 3, bottom - 2, 1) as [Spot, Spot, Spot];
    const side = (top + bottom) / 2 - 2, smaller = Math.min(1, (room - 4 * half - 8) / ZONE.height / wideUp);
    return {
      districts: [me, rival(left, bottom, k), rival(left, top, k), rival(middle, top, k), rival(right, top, k), rival(right, bottom, k)],
      zones: [zone(left + 52, side, smaller), first, second, third, zone(right - 52, side, smaller)].slice(0, zones),
      decks: null, event: null, rail: { x: 0, y: side + 12 },
    };
  }
  if (rivals === 4) {
    return {
      districts: [me, rival(left, y(0.78)), rival(left, y(0.2)), rival(right, y(0.2)), rival(right, y(0.78))],
      zones: column(zones, top, bottom, 1.12),
      decks: null, event: null, rail: { x: middle + 30, y: 0 },
    };
  }
  if (rivals === 3) {
    return {
      districts: [me, rival(left, y(0.72)), rival(middle, top), rival(right, y(0.72))],
      zones: column(zones, rowTop + 4, bottom - 2, 1.12),
      decks: { x: left + 48, y: y(0.17), scale: 1 }, event: null, rail: { x: w, y: y(0.36) },
    };
  }
  // Вдвоём третьим в кольце — «Смежник»; втроём зон три.
  const two = zones === 2;
  return {
    districts: [me, rival(left, y(0.2), 1.1), rival(right, y(0.2), 1.1)],
    zones: two ? [zone(x(0.25), y(0.74), 1.3), zone(x(0.75), y(0.74), 1.3)] : [zone(middle, y(0.47), 1.05), zone(x(0.2), y(0.79), 1.15), zone(x(0.8), y(0.79), 1.15)],
    decks: { x: middle, y: y(0.17), scale: 0.86 }, event: null, rail: two ? { x: 0, y: y(0.86) } : { x: w, y: y(0.52) },
  };
}

function lying(w: number, h: number, rivals: number, zones: number): Places {
  const m = 19;
  const me: Spot = { x: w / 2, y: h - m - 8 - (OWN.height * 1.52) / 2, scale: 1.52 };
  const rival = (px: number, py: number, scale = 1.72): Spot => {
    const half = (RIVAL.width * scale) / 2, tallHalf = (RIVAL.height * scale) / 2;
    return { x: Math.max(m + 9 + half, Math.min(w - m - 9 - half, px * w)), y: Math.max(m + 9 + tallHalf, py * h), scale };
  };
  const zone = (px: number, py: number, scale = 1.55): Spot => ({ x: px * w, y: py * h, scale });
  const corner = { left: { x: w * 0.115, y: h * 0.855, scale: 1.5 }, right: { x: w * 0.885, y: h * 0.855, scale: 1.5 } };

  if (rivals === 5) {
    return {
      districts: [me, rival(0, 0.56), rival(0.17, 0), rival(0.5, 0), rival(0.83, 0), rival(1, 0.56)],
      zones: [zone(0.325, 0.39), zone(0.5, 0.405), zone(0.675, 0.39), zone(0.4, 0.61), zone(0.6, 0.61)].slice(0, zones),
      decks: corner.left, event: corner.right, rail: { x: 0, y: h * 0.36 },
    };
  }
  if (rivals === 4) {
    return {
      districts: [me, rival(0, 0.55), rival(0.3, 0), rival(0.7, 0), rival(1, 0.55)],
      zones: [zone(0.38, 0.41), zone(0.62, 0.41), zone(0.38, 0.62), zone(0.62, 0.62)].slice(0, zones),
      decks: corner.left, event: corner.right, rail: { x: 0, y: h * 0.33 },
    };
  }
  if (rivals === 3) {
    return {
      districts: [me, rival(0, 0.5, 1.85), rival(0.5, 0, 1.85), rival(1, 0.5, 1.85)],
      zones: [zone(0.345, 0.43, 1.65), zone(0.655, 0.43, 1.65), zone(0.5, 0.6, 1.65)].slice(0, zones),
      decks: { x: w * 0.13, y: h * 0.17, scale: 1.7 }, event: { x: w * 0.87, y: h * 0.17, scale: 1.7 }, rail: { x: 0, y: h * 0.3 },
    };
  }
  return {
    districts: [me, rival(0.17, 0.29, 2.05), rival(0.83, 0.29, 2.05)],
    zones: zones === 2 ? [zone(0.385, 0.53, 1.9), zone(0.615, 0.53, 1.9)] : [zone(0.5, 0.24, 1.8), zone(0.36, 0.55, 1.8), zone(0.64, 0.55, 1.8)],
    ...(zones === 2 ? { decks: { x: w * 0.395, y: h * 0.19, scale: 1.55 }, event: { x: w * 0.605, y: h * 0.19, scale: 1.55 } } : { decks: corner.left, event: corner.right }),
    rail: zones === 2 ? { x: 0, y: h * 0.62 } : { x: w * 0.56, y: 0 },
  };
}

// Раскладка считается от своего участка, а список в ней — по местам за столом: свой — место me.
export const fromSeat = (l: Layout, me: number): Layout =>
  ({ ...l, districts: l.districts.map((_, seat, all) => all[(seat - me + all.length) % all.length]!) });

// rivals — чужих участков в кольце, «Смежник» считая.
export function layout(width: number, height: number, wide: boolean, rivals: number, zones: number): Layout {
  const places = wide ? lying(width, height, rivals, zones) : tall(width, height, rivals, zones);
  return { width, height, wide, margin: wide ? 18 : 14, ...places };
}
