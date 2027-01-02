// Подсказки первой партии: когда какая нужна впервые, её слова и на что на карте она
// указывает. Стоит поверх поля у самой цели, саму цель не заслоняет; уходит с любым
// нажатием. Что уже показано — в src/hints.ts.

import { NUMBERS } from '../data/numbers.ts';
import { OPTIONS } from '../data/options.ts';
import type { Hints } from '../hints.ts';
import { ME } from '../party.ts';
import { legalMoves, raidCases, whyNot, whyNotSpecial } from '../rules/moves.ts';
import { district, isThick, workplaces } from '../rules/state.ts';
import type { Game } from '../rules/types.ts';
import { safeView } from '../rules/view.ts';
import { button, el } from './dom.ts';
import { specialsWords } from './rules-text.ts';
import { chief, plural, points } from './words.ts';

export type HintId =
  'extra' | 'sign' | 'thick' | 'zone' | 'door' | 'pennant' | 'special' | 'raid' | 'folders' | WindowHint;
// …а эти — в окне: печать после броска, просьба соседа, просьба под расписку и какой приказ взять.
export type WindowHint = 'seal' | 'consent' | 'note' | 'take';

// Самовывоз показывают, когда он уже берёт хоть столько дел; а он, выезд и приписка —
// не с первого хода: всё разом не запомнить.
const RAID_WORTH = 3;
const SECOND_TURN = 2, THIRD_TURN = 3;

// Зверь выбран — на карте жетоны ходов, их не заслоняем; эти две — как раз о нём.
const WHILE_PICKED: readonly HintId[] = ['sign', 'zone'];
// Столько первых дел места стоит на карте и на тесном участке: остальные — за табличкой «+N».
const IN_SIGHT = 4;

export const HINT_TEXTS: Readonly<Record<Exclude<HintId, 'door'>, string>> = {
  extra: `«Лишний»: привычка под запретом. Не закроете за год: ${points(-NUMBERS.openCaseFee)}.`,
  sign: 'Коснитесь зверя, потом ещё раз — подпись. Все собраны — он убыл.',
  // Слова «толстое дело» и «особое действие» дальше встречаются всюду: здесь — что они значат.
  thick: `Толстое дело: ${NUMBERS.thickFrom} ${plural(NUMBERS.thickFrom, 'подпись', 'подписи', 'подписей')}, зато ${points(NUMBERS.caseValue[NUMBERS.thickFrom]!)}. Тонкому хватит одной.`,
  zone: 'Зона общая: подписать может любой, баллы — за последнюю подпись.',
  pennant: `Вымпел: за ход — одни подписи, открытых дел не больше ${NUMBERS.openCasesForPennant}.`,
  special: `Коснитесь зверя: всё, кроме подписи, — особое действие, ${specialsWords(OPTIONS)}.`,
  raid: `Коснитесь этой зоны: самовывоз — все её дела и ваши. Риск: ${points(-NUMBERS.raidFee)}.`,
  folders: 'Коснитесь своей земли: «Приписать» — баллы за бумагу. Но проверяют.',
  seal: 'Кубик брошен, а печать ещё меняет исход. Платить не обязательно.',
  consent: `Согласитесь — вам ${points(NUMBERS.hostGain)}, откажете — ничего не потеряете.`,
  note: 'Расписка — обещание. Половина соседей держит слово.',
  take: 'Приказ сыграете в любой свой ход, даром. Берите нужное вашему пути.',
};

export const doorText = (who: string): string => `${who}: дверь закрывали — там может быть папка. Проверить — «Кляуза».`;

// target — на что указывает: id места, фишки или кнопки.
export interface Due { id: HintId; text: string; target: string }

const myTurns = (g: Game): number => g.log.filter((e) => e.kind === 'turn' && e.seat === ME).length;

// Что подсказать на поле в мой ход; wants — эту ещё не показывали.
export function dueHint(g: Game, wants: (id: HintId) => boolean): Due | null {
  const places = workplaces(g, ME), turns = myTurns(g);
  const due = (id: Exclude<HintId, 'door'>, target: string): Due => ({ id, target, text: HINT_TEXTS[id] });

  // Первое дело места: на тесном участке последние стоят за табличкой «+N».
  const finders: Record<Exclude<HintId, WindowHint>, () => Due | null> = {
    extra: () => (places[0]!.length ? due('extra', `piece-${places[0]![0]!.id}`) : null),
    sign: () => {
      const can = new Set(legalMoves(g).flatMap((m) => (m.kind === 'sign' ? [m.case] : [])));
      const c = places.flat().find(({ id }) => can.has(id));
      return c ? due('sign', `piece-${c.id}`) : null;
    },
    thick: () => {
      const c = places.flatMap((list) => list.slice(0, IN_SIGHT)).find((one) => isThick(g, one));
      return c ? due('thick', `piece-${c.id}`) : null;
    },
    // Первую подпись уже поставили — пора сказать, что зоны общие.
    zone: () => {
      const zone = g.zones.findIndex((list) => list.length);
      return zone < 0 || !g.log.some((e) => e.kind === 'signed' && e.seat === ME) ? null : due('zone', `place-z${zone}`);
    },
    door: () => {
      const seat = g.districts.findIndex((_, i) => i !== ME && i < g.players && safeView(g, ME, i).doors > 0);
      return seat < 0 || g.quarter >= g.rules.quarters ? null : { id: 'door', target: `place-d${seat}`, text: doorText(chief(seat, g)) };
    },
    pennant: () => (g.turn!.clean && district(g, ME).open.length <= g.rules.numbers.openCasesForPennant ? due('pennant', 'endTurn') : null),
    special: () => {
      const c = places.flat()[0];
      return turns < SECOND_TURN || !c || whyNotSpecial(g, g.turn!, 'force') !== null ? null : due('special', `piece-${c.id}`);
    },
    raid: () => {
      if (turns < SECOND_TURN) return null;
      const zone = g.zones.findIndex((_, z) => raidCases(g, ME, z).length >= RAID_WORTH && whyNot(g, { kind: 'raid', zone: z }) === null);
      return zone < 0 ? null : due('raid', `place-z${zone}`);
    },
    folders: () => (turns >= THIRD_TURN && whyNotSpecial(g, g.turn!, 'folder') === null ? due('folders', `place-d${ME}`) : null),
  };

  for (const [id, find] of Object.entries(finders) as [HintId, () => Due | null][]) {
    const found = wants(id) ? find() : null;
    if (found) return found;
  }
  return null;
}

// ── На экране ──

export interface Guide {
  // Перед отрисовкой поля; null — сейчас не до подсказок, picked — выбран зверь и светятся места.
  frame(g: Game | null, picked: boolean): void;
  point(): void;                            // поле стоит — показать у цели
  inWindow(...ids: WindowHint[]): HTMLElement[]; // первая из них, которую ещё не показывали
}

const GAP = 10, EDGE = 6;                   // от цели — место хвостику, от края экрана

export function hintGuide(screen: HTMLElement, memory: Hints | null): Guide {
  let due: Due | null = null;
  let live: { id: HintId; target: string; node: HTMLElement } | null = null;

  function drop(): void {
    live?.node.remove();
    if (live?.target) document.getElementById(live.target)?.classList.remove('hinted');
    live = null;
  }

  // Раньше кнопок: закрывает любое нажатие, а само нажатие делает своё дело.
  screen.addEventListener('click', () => {
    if (!live || !memory) return;
    memory.close(live.id);
    drop();
    due = null;
  }, true);

  function build(id: HintId, text: string, target: string, look: string): HTMLElement {
    const node = el('div', `hint ${look}`, el('p', '', text));
    node.id = 'hint';
    node.dataset.hint = id;
    node.setAttribute('role', 'note');
    if (memory!.fresh()) node.append(button('hintsOff', 'Без подсказок', 'plain', () => memory!.mute()));
    live = { id, target, node };
    return node;
  }

  // Над целью, а не помещается — под ней; хвостик — на её середину.
  function stand(node: HTMLElement, target: Element): void {
    const field = screen.getBoundingClientRect(), at = target.getBoundingClientRect(), own = node.getBoundingClientRect();
    const middle = at.left + at.width / 2 - field.left, left = Math.min(field.width - own.width - EDGE, Math.max(EDGE, middle - own.width / 2));
    const over = at.top - field.top - own.height - GAP, above = over >= EDGE;
    node.className = `hint on-map ${above ? 'above' : 'below'}`;
    node.style.left = `${left}px`;
    node.style.top = `${above ? over : at.bottom - field.top + GAP}px`;
    node.style.setProperty('--tail', `${Math.min(own.width - 16, Math.max(16, middle - left))}px`);
  }

  // Окно другое, а карта бывает той же величины и сама не перерисуется.
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      const target = live?.target && document.getElementById(live.target);
      if (live && target) stand(live.node, target);
    }).observe(screen);
  }

  return {
    frame(g, picked) {
      drop();
      due = g && memory ? dueHint(g, (id) => memory.wants(id) && (!picked || WHILE_PICKED.includes(id))) : null;
    },
    point() {
      if (live && !live.target || !due) return; // подсказка окна стоит сама
      const target = document.getElementById(due.target);
      if (!target) return;
      drop();
      target.scrollIntoView?.({ block: 'nearest' }); // низкий экран: карта листается
      const node = build(due.id, due.text, due.target, 'on-map');
      screen.append(node);
      target.classList.add('hinted');
      stand(node, target);
    },
    inWindow(...ids) {
      const id = ids.find((one) => memory?.wants(one));
      return id ? [build(id, HINT_TEXTS[id], '', 'above')] : []; // подсвечивать нечего: кнопки — прямо под ней
    },
  };
}
