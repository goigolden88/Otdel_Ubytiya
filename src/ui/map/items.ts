// Предметы карты поодиночке — для «Правил»: те же рисунки, что лежат на поле.

import type { Case } from '../../rules/types.ts';
import { LAPS, type Drawn } from '../map-words.ts';
import { actArt, banSign, brandStamp, handMark, hut, lapTag, line, LABEL, moreTag, pawn, pen, planCard, round, safe, slip, stamp, token, tray, vetoStamp } from './pictures.ts';
import { at, group, oval, svg, text } from './svg.ts';


const someone = (signs: number): Case => ({ id: 0, habits: ['tail', 'sleep'], thickness: 2, signs });

// Точка рисунка — середина низа, кроме подвешенных: у них — середина верха.
const DRAW: Readonly<Record<Drawn, () => SVGGElement>> = {
  pen: () => group('', at(-12, 16, 1.6, pen()), at(14, 16, 1.6, pen())),
  stamp: () => at(0, 22, 2.8, stamp()),
  case: () => at(0, 25, 0.96, token('badger', someone(1))),
  star: () => at(0, 25, 0.96, token('badger', someone(0), true)),
  twin: () => at(0, 25, 0.96, token('badger', someone(0), false, 1)),
  extra: () => at(0, 25, 0.96, token('badger', { ...someone(1), extra: 1 })),
  more: () => at(0, 0, 1.2, moreTag(0, 0, 3)),
  ban: () => at(0, 0, 1.6, banSign('sleep')),
  plan: () => at(-18, -24, 1, planCard('tail', 1, 2)),
  tray: () => at(0, 12, 1.9, tray(3)),
  safe: () => at(-2, 22, 1.8, safe(2)),
  hand: () => at(-22, 16, 2.2, handMark(1, 1)),
  line: () => at(-20, -8, 1.9, line(22, 1, 1)),
  hut: () => at(0, 16, 2.4, hut()),
  pawn: () => group('', at(-14, 0, 1.3, svg('path', { class: 'lap', d: oval(0, 0, 10) }), pawn(0)), at(15, 0, 1, lapTag(LAPS))),
  pill: () => at(0, 0, 1, group('pill', svg('path', { class: 'pill-fill', d: round(-29, -13, 58, 26, 13) }), at(-15, 0, 0.7, actArt('move')), text('label strong', 10, 5, LABEL, '+3', 'middle'))),
  veto: () => vetoStamp(0, 0, 1.3),
  slip: () => at(0, 0, 2.3, slip(0)),
  brand: () => brandStamp(0, 0, 1.1),
};

export const itemPicture = (item: Drawn): SVGSVGElement =>
  svg('svg', { viewBox: '-32 -32 64 64', class: 'map item-picture', 'aria-hidden': 'true' }, DRAW[item]());
