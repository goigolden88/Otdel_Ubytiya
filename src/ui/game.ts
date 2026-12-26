// Поле. Рисуется заново от состояния партии после каждого хода; ходы — у правил,
// чужой сейф — только через safeView. Ходы ботов идут сами, по одному, с паузой;
// «Дальше» — сразу до хода человека.

import { HABITS } from '../data/habits.ts';
import { TABLES } from '../data/tables.ts';
import { ME, isMyTurn, playOn, playToMe, type Party } from '../party.ts';
import { act } from '../rules/game.ts';
import { legalMoves } from '../rules/moves.ts';
import { caseValue, district, jubileeValue, neighbours, workplaces } from '../rules/state.ts';
import type { Case, Game } from '../rules/types.ts';
import { safeView } from '../rules/view.ts';
import { caseCard, goneCard, habitChips } from './case.ts';
import { button, el, fill } from './dom.ts';
import { arrivals, blockRows, protocol, recent } from './protocol.ts';
import { caseText, chief, count, isAutomat, place, signed } from './words.ts';

const PAUSE_MS = 1400;                      // между ходами ботов
// «Закончить ход» встаёт на место «Дальше»: второе быстрое нажатие не должно съесть ход.
const GUARD_MS = 500;

// Что изменила последняя подпись.
interface Last { case: number; points: number; plan: boolean }

export interface FieldDoes {
  moved(): void;                            // партия изменилась — пора записать
  title(): void;
  protocol(): void;
  report(): void;
  ask(close: () => void): void;             // открылся вопрос; close — его закрыл «Назад»
  answered(): void;                         // вопрос закрыло нажатие на поле
}

export function gameScreen(party: Party, does: FieldDoes): HTMLElement {
  const body = el('div', 'field-body');
  const line = el('p', 'turn-line');        // не пересоздаётся: замену читалка не объявит
  line.id = 'turnLine';
  line.setAttribute('role', 'status');
  const buttons = el('div', 'bar-buttons');
  const screen = el('section', 'screen field',
    button('leave', 'На титул', 'plain leave', does.title), body, el('div', 'bar', line, buttons));
  let laid = workplaces(party.game, ME);    // раскладка на начало хода: свои дела и зоны
  const gone = new Map<number, { points: number; height: number }>(); // закрытые в этом ходу
  let last: Last | null = null;
  let asking = false;
  let cameAt = -Infinity;

  // ── Ходы ──

  function become(next: Game): void {
    party.game = next;
    does.moved();
  }

  function answered(): void {
    if (!asking) return;
    asking = false;
    does.answered();
  }

  function sign(id: number): void {
    const before = party.game;
    become(act(before, { kind: 'sign', case: id }));
    const added = party.game.log.slice(before.log.length);
    const points = added.reduce((sum, e) => (e.kind === 'points' && e.seat === ME ? sum + e.amount : sum), 0);
    const closed = added.some((e) => e.kind === 'closed');
    last = { case: id, points, plan: added.some((e) => e.kind === 'planDone') };
    if (closed) gone.set(id, { points, height: document.getElementById(`case-${id}`)?.offsetHeight ?? 0 });
    answered();
    render();
  }

  const canSign = (g: Game) => isMyTurn(g) && legalMoves(g).some((m) => m.kind === 'sign');

  function endTurn(sure: boolean): void {
    if (Date.now() - cameAt < GUARD_MS) return;
    if (!sure && canSign(party.game)) {
      asking = true;
      does.ask(() => { asking = false; render(); });
      render();
      return;
    }
    answered();
    last = null;
    become(act(party.game, { kind: 'end' }));
    arrive();                               // вдвоём свой ход бывает и два раза подряд
    window.scrollTo(0, 0);                  // вести от соседей — наверху
    wait();
  }

  function wait(): void {
    if (isMyTurn(party.game) || party.game.result) return;
    window.setTimeout(() => {
      // Экран сменился или «Дальше» уже нажато — эта пауза больше ничья.
      if (!screen.isConnected || isMyTurn(party.game) || party.game.result) return;
      become(playOn(party.game, party.styles));
      arrive();
      wait();
    }, PAUSE_MS);
  }

  function arrive(): void {
    if (isMyTurn(party.game)) cameAt = Date.now();
    laid = workplaces(party.game, ME);
    gone.clear();
    render();
  }

  // ── Части поля ──

  function head(g: Game): HTMLElement {
    const me = district(g, ME);
    const cell = (label: string, id: string, value: string, added = 0) => {
      const box = el('b', added ? 'bump' : '', value);
      box.id = id;
      // Прибавка — на месте подписи: шапка не меняет высоты, карты не съезжают.
      return el('span', 'cell', box, added ? el('b', 'gain', signed(added)) : el('span', 'small', label));
    };
    return el('div', 'head',
      cell('квартал', 'quarter', `${g.quarter} из ${g.rules.quarters}`),
      cell('баллы', 'points', count(me.points), last?.points),
      cell('печати', 'seals', String(me.seals)),
      cell('действия', 'actionsLeft', String(g.turn?.seat === ME ? g.turn.actions : 0)));
  }

  function news(g: Game): HTMLElement[] {
    const rows = blockRows(recent(protocol(g)));
    if (!rows.length) return [];
    const list = el('ul', 'news', ...rows);
    list.id = 'news';
    return [el('h2', '', 'Что нового'), list];
  }

  function arrived(g: Game): HTMLElement[] {
    if (!isMyTurn(g)) return [];
    const bans = district(g, ME).bans;
    const rows = arrivals(g).map(({ case: c, zone, crowded, settled }) => {
      const zoneName = (z: number) => `«${TABLES[g.players].zones[z]!}»`;
      const home = settled ? 'законен — поселился у вас' : '«лишний» — к вам на стол';
      const to = zone !== null ? `в зону ${zoneName(zone)}`
        : crowded !== null ? `зона ${zoneName(crowded)} полна; ${home}` : home;
      return el('li', 'arrival', el('b', '', caseText(c).name), habitChips(c, bans), el('span', '', to));
    });
    const list = el('ul', 'arrivals', ...rows);
    list.id = 'arrivals';
    return [el('h2', '', 'Пришли в этом ходу'), list];
  }

  function cases(g: Game, at: number): HTMLElement {
    const now = new Map(workplaces(g, ME)[at]!.map((c) => [c.id, c]));
    // Пока ход мой, порядок карт прежний, на месте убывших — чемоданы.
    const shown: readonly Case[] = isMyTurn(g) ? laid[at]! : [...now.values()];
    if (!shown.length) return el('p', 'empty', at ? 'Пусто' : 'Открытых дел нет');
    const { bans } = district(g, ME);
    const can = new Set(isMyTurn(g) ? legalMoves(g).flatMap((m) => (m.kind === 'sign' ? [m.case] : [])) : []);
    return el('ul', 'cases', ...shown.map((was) => {
      const c = now.get(was.id), left = gone.get(was.id);
      return el('li', '', c
        ? caseCard(c, bans, caseValue(g, c) + jubileeValue(g, c), can.has(c.id) ? () => sign(c.id) : null)
        : goneCard(was, left?.points ?? 0, left?.height ?? 0, last?.case === was.id));
    }));
  }

  function mine(g: Game): HTMLElement {
    const me = district(g, ME);
    const part = el('section', 'part',
      el('h2', '', `Ваш участок ${place(ME, g.players)}`),
      el('ul', 'bans', ...me.bans.map((h) => el('li', '', el('b', '', `× ${HABITS[h].short}`), ` — ${HABITS[h].full}`))),
      cases(g, 0),
      ...(me.streak ? [el('p', 'small', `Вымпелов подряд: ${me.streak}`)] : []));
    part.id = 'mine';
    return part;
  }

  function zones(g: Game): HTMLElement {
    const part = el('section', 'part',
      el('h2', '', 'Нейтральные зоны'),
      el('p', 'small', 'Здесь «лишние» все; подписать может любой участок.'),
      el('div', 'zones', ...g.zones.map((_, z) => el('div', 'zone', el('h3', '', TABLES[g.players].zones[z]!), cases(g, z + 1)))));
    part.id = 'zones';
    return part;
  }

  function neighbour(g: Game, seat: number): HTMLElement {
    const d = district(g, seat), { doors, folders } = safeView(g, ME, seat);
    const [left, right] = neighbours(g, ME);
    const side = seat === left ? 'сосед слева' : seat === right ? 'сосед справа' : '';
    const automat = isAutomat(seat, g.players);
    const facts: [string, number][] = [
      ['Баллы', d.points], ['Печати', d.seals], ['Открытые дела', d.open.length], ['Вымпелы подряд', d.streak],
      ['Договоры', d.contracts], ['Папки в отчёте', d.folders], ['Дверь закрывали', doors],
      ...(folders === null ? [] : [['В сейфе', folders] as [string, number]]),
    ];
    return el('li', g.turn?.seat === seat ? 'neighbour moving' : 'neighbour',
      el('p', '', el('b', '', chief(seat, g.players)), ...(automat ? [] : [` — ${place(seat, g.players)}`]),
        ...(side ? [' ', el('span', 'side', side)] : [])),
      el('p', '', 'Запреты: ', el('b', '', d.bans.map((h) => HABITS[h].short).join(', '))),
      automat ? el('p', 'small', 'Автомат: принимает за печать, сам не ходит')
        : el('p', 'facts', ...facts.map(([label, n]) => el('span', 'fact', `${label} `, el('b', '', count(n))))));
  }

  function rivals(g: Game): HTMLElement {
    const list = el('ul', 'neighbours', ...g.districts.slice(1).map((_, i) => neighbour(g, i + 1)));
    list.id = 'neighbours';
    return el('section', 'part', el('h2', '', 'Соседи'), list);
  }

  function bar(g: Game): void {
    fill(buttons);
    if (asking) {
      line.textContent = `Осталось действий: ${g.turn!.actions}. Закончить?`;
      buttons.append(button('endAnyway', 'Закончить', 'plain', () => endTurn(true)),
        button('keepWorking', 'Ещё поработаю', 'main', () => { answered(); render(); }));
      return;
    }
    buttons.append(button('protocol', 'Протокол', 'plain', does.protocol));
    if (g.result) {
      line.textContent = 'Год закончен, отчёты сданы';
      buttons.append(button('report', 'Годовой отчёт', 'main', does.report));
    } else if (isMyTurn(g)) {
      line.textContent = `${last?.plan ? 'Личный план выполнен. ' : ''}${canSign(g) ? 'Ваш ход: нажмите на дело — подпишете'
        : g.turn!.actions ? 'Ваш ход: подписывать нечего' : 'Действия кончились — заканчивайте ход'}`;
      buttons.append(button('endTurn', 'Закончить ход', 'main', () => endTurn(false)));
    } else {
      line.textContent = g.turn ? `Ходит ${chief(g.turn.seat, g.players)}` : 'Канцелярия совещается';
      buttons.append(button('next', 'Дальше', 'main', () => {
        become(playToMe(party.game, party.styles));
        arrive();
      }));
    }
  }

  function render(): void {
    const g = party.game;
    const focused = screen.contains(document.activeElement) ? document.activeElement!.id : '';
    fill(body, head(g), ...news(g), ...arrived(g), mine(g), zones(g), rivals(g));
    bar(g);
    if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  }

  render();
  wait();
  return screen;
}
