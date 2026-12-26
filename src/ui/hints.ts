// Подсказки первой партии: когда какая нужна впервые, её слова и место на экране.
// Подсказка стоит в потоке рядом с тем, о чём говорит, и ничего не заслоняет; уходит
// с любым нажатием. Что уже показано — в src/hints.ts.

import { NUMBERS } from '../data/numbers.ts';
import { OPTIONS } from '../data/options.ts';
import type { Hints } from '../hints.ts';
import { ME } from '../party.ts';
import { legalMoves, raidCases, whyNot, whyNotSpecial } from '../rules/moves.ts';
import { district, workplaces } from '../rules/state.ts';
import type { Game } from '../rules/types.ts';
import { safeView } from '../rules/view.ts';
import { button, el } from './dom.ts';
import { specialsWords } from './rules-text.ts';
import { chief, points } from './words.ts';

export type HintId =
  'extra' | 'sign' | 'zone' | 'door' | 'pennant' | 'special' | 'raid' | 'folders' | 'seal' | 'consent';

// Самовывоз показывают, когда он уже берёт хоть столько дел; а он, выезд и приписка —
// не с первого хода: всё разом не запомнить.
const RAID_WORTH = 3;
const SECOND_TURN = 2, THIRD_TURN = 3;

export const HINT_TEXTS: Readonly<Record<Exclude<HintId, 'door'>, string>> = {
  extra: `«Лишнее» дело: × — ваш запрет. Не закроете за год: ${points(-NUMBERS.openCaseFee)}.`,
  sign: 'Нажмите на дело — подпись. Все собраны — зверь убыл, баллы ваши.',
  zone: 'Зона общая: подписать может любой, баллы — за последнюю подпись.',
  pennant: `Вымпел: ход без особых действий, открытых дел не больше ${NUMBERS.openCasesForPennant}.`,
  special: `«Выехать», «Переселить» — особое действие, ${specialsWords(OPTIONS)}.`,
  raid: `Самовывоз берёт все дела участка и зоны. Провал: ${points(-NUMBERS.raidFee)} и хуже.`,
  folders: '«Приписать»: папка о том, кого не было. Даёт баллы, но проверяют.',
  seal: 'Кубик брошен, а печать ещё меняет исход. Платить не обязательно.',
  consent: `Согласитесь — вам ${points(NUMBERS.hostGain)}, откажете — ничего не потеряете.`,
};

export const doorText = (who: string): string => `${who}: дверь закрывали — там может быть папка. Проверить — «Кляуза».`;

// place — после чего на поле встаёт; target — что подсвечивают; above — стоит над ним.
export interface Due { id: HintId; text: string; place: string; target: string; above?: boolean }

const myTurns = (g: Game): number => g.log.filter((e) => e.kind === 'turn' && e.seat === ME).length;
// Мои дела — место 0, зоны — с первого: так же, как на поле.
const casesAt = (at: number): string => `cases-${at}`;

// Что подсказать на поле в мой ход; wants — эту ещё не показывали.
export function dueHint(g: Game, wants: (id: HintId) => boolean): Due | null {
  const places = workplaces(g, ME), turns = myTurns(g);
  const due = (id: Exclude<HintId, 'door'>, place: string, target: string): Due => ({ id, place, target, text: HINT_TEXTS[id] });
  const lastIn = (at: number) => places[at]![places[at]!.length - 1]!.id;

  const finders: Record<Exclude<HintId, 'seal' | 'consent'>, () => Due | null> = {
    extra: () => (places[0]!.length ? due('extra', casesAt(0), `case-${lastIn(0)}`) : null),
    sign: () => {
      const can = new Set(legalMoves(g).flatMap((m) => (m.kind === 'sign' ? [m.case] : [])));
      for (let at = 0; at < places.length; at++) {
        const c = places[at]!.filter(({ id }) => can.has(id)).pop();
        if (c) return due('sign', casesAt(at), `case-${c.id}`);
      }
      return null;
    },
    // Первую подпись уже поставили — пора сказать, что зоны общие.
    zone: () => {
      const at = places.findIndex((list, i) => i > 0 && list.length);
      if (at < 0 || !g.log.some((e) => e.kind === 'signed' && e.seat === ME)) return null;
      return due('zone', casesAt(at), `case-${lastIn(at)}`);
    },
    door: () => {
      const seat = g.districts.findIndex((_, i) => i !== ME && i < g.players && safeView(g, ME, i).doors > 0);
      if (seat < 0) return null;
      return { id: 'door', place: 'rivals', target: `neighbour-${seat}`, above: true, text: doorText(chief(seat, g.players)) };
    },
    pennant: () => (g.turn!.clean && district(g, ME).open.length <= g.rules.numbers.openCasesForPennant
      ? { ...due('pennant', 'bar', 'endTurn'), above: true } : null),
    special: () => {
      if (turns < SECOND_TURN || whyNotSpecial(g, g.turn!, 'force') !== null) return null;
      const at = places.findIndex((list) => list.length);
      return at < 0 ? null : due('special', casesAt(at), `force-${lastIn(at)}`);
    },
    raid: () => {
      if (turns < SECOND_TURN) return null;
      const zone = g.zones.findIndex((_, z) => raidCases(g, ME, z).length >= RAID_WORTH && whyNot(g, { kind: 'raid', zone: z }) === null);
      return zone < 0 ? null : due('raid', `risks-${zone + 1}`, `raid-${zone}`);
    },
    folders: () => (turns >= THIRD_TURN && whyNotSpecial(g, g.turn!, 'folder') === null ? due('folders', 'papers', 'folder') : null),
  };

  for (const [id, find] of Object.entries(finders) as [HintId, () => Due | null][]) {
    const found = wants(id) ? find() : null;
    if (found) return found;
  }
  return null;
}

// ── На экране ──

export interface Guide {
  frame(g: Game | null): void;              // перед отрисовкой поля; null — сейчас не до подсказок
  at(place: string): HTMLElement[];         // подсказка этого места, если она здесь
  inWindow(id: 'seal' | 'consent'): HTMLElement[];
  point(onPage: boolean): void;             // подсветить, о чём речь; поле уже на странице — и показать
}

export function hintGuide(screen: HTMLElement, memory: Hints | null): Guide {
  let due: Due | null = null;
  let live: { id: HintId; target: string; node: HTMLElement } | null = null;

  // Раньше кнопок: закрывает любое нажатие, а само нажатие делает своё дело.
  screen.addEventListener('click', () => {
    if (!live || !memory) return;
    memory.close(live.id);
    live.node.remove();
    document.getElementById(live.target)?.classList.remove('hinted');
    live = null;
    due = null;
  }, true);

  function build(id: HintId, text: string, target: string, side: string): HTMLElement {
    const node = el('div', `hint ${side}`, el('p', '', text));
    node.id = 'hint';
    node.dataset.hint = id;
    node.setAttribute('role', 'note');
    if (memory!.fresh()) node.append(button('hintsOff', 'Без подсказок', 'plain', () => memory!.mute()));
    live = { id, target, node };
    return node;
  }

  return {
    frame(g) {
      live = null;
      due = g && memory ? dueHint(g, memory.wants) : null;
    },
    at: (place) => (due?.place === place ? [build(due.id, due.text, due.target, due.above ? 'above' : 'below')] : []),
    inWindow(id) {
      if (!memory?.wants(id)) return [];
      return [build(id, HINT_TEXTS[id], '', 'above')];     // подсвечивать нечего: кнопки — прямо под ней
    },
    point(onPage) {
      if (!live) return;
      const shown = live;
      const mark = () => document.getElementById(shown.target)?.classList.add('hinted');
      // Экран ещё строится: подсветим, когда встанет, и не тянем — вернулись на то же место.
      if (!onPage) {
        window.setTimeout(() => { if (live === shown) mark(); });
        return;
      }
      mark();
      // Сразу, а не позже: кнопки под пальцем не уезжают после того, как их увидели.
      shown.node.scrollIntoView?.({ block: 'nearest' });
    },
  };
}
