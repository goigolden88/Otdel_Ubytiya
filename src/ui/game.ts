// Поле. Рисуется заново от состояния партии после каждого хода; ходы — у правил,
// чужой сейф — только через safeView. Ходы ботов идут сами, по одному, с паузой;
// «Дальше» — сразу до хода человека.

import { COURT } from '../data/court.ts';
import { HABITS } from '../data/habits.ts';
import { RISK_TEXTS } from '../data/risk.ts';
import { TABLES } from '../data/tables.ts';
import { ME, isMyTurn, mySealAsk, playOn, playToMe, waitsForMe, type Party } from '../party.ts';
import { act } from '../rules/game.ts';
import { legalMoves, whyNot } from '../rules/moves.ts';
import { caseValue, district, isVetoed, jubileeValue, neighbours, workplaces } from '../rules/state.ts';
import type { Bet, Case, Game } from '../rules/types.ts';
import { safeView } from '../rules/view.ts';
import { caseCard, goneCard, habitChips, wonCard } from './case.ts';
import { button, el, fill } from './dom.ts';
import { toMove, total, type Outcome } from './outcome.ts';
import { arrivals, blockRows, protocol, recent } from './protocol.ts';
import { riskWindow } from './risk.ts';
import { caseText, chief, count, isAutomat, place, signed, until } from './words.ts';

const PAUSE_MS = 1400;                      // между ходами ботов
// «Закончить ход» встаёт на место «Дальше»: второе быстрое нажатие не должно съесть ход.
const GUARD_MS = 500;

// Что изменил последний ход: какие дела закрыты и сколько это дало.
interface Last { cases: readonly number[]; points: number; plan: boolean }
// Дело, которого больше нет: зверь убыл или (won) выиграл дело.
interface Gone { points: number; height: number; won: boolean }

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
  const gone = new Map<number, Gone>();     // закрытые в этом ходу
  let last: Last | null = null;
  let asking = false;
  let cameAt = -Infinity;
  let opener = '';                          // кнопка, открывшая окно броска
  const risk = riskWindow(screen, party, { ...does, become, closed: riskClosed });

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
    last = { cases: [id], points, plan: added.some((e) => e.kind === 'planDone') };
    if (closed) leave(id, points);
    answered();
    render();
  }

  // Зовётся, пока на поле ещё прежние карты: место убывшего — не ниже.
  function leave(id: number, points: number, won = false): void {
    gone.set(id, { points, won, height: document.getElementById(`case-${id}`)?.parentElement?.offsetHeight ?? 0 });
  }

  function riskClosed(o: Outcome | null): void {
    if (o) {
      o.gone.forEach((points, id) => leave(id, points));
      if (o.lost && o.bet.for === 'force') leave(o.bet.case, 0, true);
      last = { cases: [...o.gone.keys()], points: total(o.terms), plan: o.terms.some((t) => t.plan) };
    }
    render();
    const from = document.getElementById(opener) as HTMLButtonElement | null;
    (from && !from.disabled ? from : document.getElementById('endTurn'))?.focus({ preventScroll: true });
  }

  const canSign = (g: Game) => isMyTurn(g) && legalMoves(g).some((m) => m.kind === 'sign');

  function noSign(g: Game): string {
    const c = workplaces(g, ME).flat()[0];
    return (c && whyNot(g, { kind: 'sign', case: c.id })) ?? 'подписывать нечего';
  }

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
    if (waitsForMe(party.game) || party.game.result) return;
    window.setTimeout(() => {
      // Экран сменился или «Дальше» уже нажато — эта пауза больше ничья.
      if (!screen.isConnected || waitsForMe(party.game) || party.game.result) return;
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
    const own = g.turn?.seat === ME;
    const shown: readonly Case[] = own ? laid[at]! : [...now.values()];
    if (!shown.length) return el('p', 'empty', at ? 'Пусто' : 'Открытых дел нет');
    const { bans } = district(g, ME);
    const can = new Set(isMyTurn(g) ? legalMoves(g).flatMap((m) => (m.kind === 'sign' ? [m.case] : [])) : []);
    return el('ul', 'cases', ...shown.map((was) => {
      const c = now.get(was.id), left = gone.get(was.id);
      if (!c) {
        return el('li', '', left?.won ? wonCard(was, left.height)
          : goneCard(was, left?.points ?? 0, left?.height ?? 0, last?.cases.includes(was.id) ?? false));
      }
      return el('li', '', caseCard(c, bans, caseValue(g, c) + jubileeValue(g, c), can.has(c.id) ? () => sign(c.id) : null),
        ...(own ? [riskButton(`force-${c.id}`, { for: 'force', case: c.id })] : []));
    }));
  }

  // Нельзя — кнопка говорит почему.
  function riskButton(id: string, bet: Bet, choice?: readonly Case[]): HTMLButtonElement {
    const node = button(id, RISK_TEXTS[bet.for].button, 'risk', () => {
      opener = id;
      last = null;
      answered();
      risk.open(bet, choice);
    });
    // Дела собранию выберут в окне: здесь хватит любого из подходящих.
    const why = whyNot(party.game, toMove(choice ? { for: 'meeting', cases: [choice[0]!.id] } : bet));
    if (why) node.append(' ', el('span', 'button-note', why));
    node.disabled = why !== null;
    return node;
  }

  // Что можно сделать с местом целиком: собрание, а в зоне — ещё и самовывоз.
  function placeRisks(g: Game, at: number): HTMLElement[] {
    if (g.turn?.seat !== ME) return [];
    const { meetingCases, meetingMaxThickness } = g.rules.numbers;
    const fit = workplaces(g, ME)[at]!.filter((c) => c.thickness <= meetingMaxThickness);
    const ids = fit.map((c) => c.id);
    const nodes: HTMLElement[] = [];
    // Выбирать не из чего — дела уже отмечены.
    if (fit.length) nodes.push(riskButton(`meeting-${at}`, { for: 'meeting', cases: ids.length > meetingCases ? [] : ids }, fit));
    if (at) nodes.push(riskButton(`raid-${at - 1}`, { for: 'raid', zone: at - 1 }));
    return nodes.length ? [el('div', 'risks', ...nodes)] : [];
  }

  function vetoes(g: Game, seat: number): HTMLElement[] {
    const { veto } = district(g, seat);
    const active = COURT.filter((card) => isVetoed(g, seat, card.veto));
    return active.length ? [el('ul', 'vetoes', ...active.map((card) =>
      el('li', '', el('b', '', card.title), ` — ${until(veto[card.veto]!, g.rules.quarters)}`)))] : [];
  }

  function mine(g: Game): HTMLElement {
    const me = district(g, ME);
    const part = el('section', 'part',
      el('h2', '', `Ваш участок ${place(ME, g.players)}`),
      el('ul', 'bans', ...me.bans.map((h) => el('li', '', el('b', '', `× ${HABITS[h].short}`), ` — ${HABITS[h].full}`))),
      ...vetoes(g, ME),
      cases(g, 0), ...placeRisks(g, 0),
      ...(me.streak ? [el('p', 'small', `Вымпелов подряд: ${me.streak}`)] : []));
    part.id = 'mine';
    return part;
  }

  function zones(g: Game): HTMLElement {
    const part = el('section', 'part',
      el('h2', '', 'Нейтральные зоны'),
      el('p', 'small', 'Здесь «лишние» все; подписать может любой участок.'),
      el('div', 'zones', ...g.zones.map((_, z) => el('div', 'zone', el('h3', '', TABLES[g.players].zones[z]!), cases(g, z + 1), ...placeRisks(g, z + 1)))));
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
      ...vetoes(g, seat),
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
    if (mySealAsk(g)) {                     // ответ — в окне поверх поля
      line.textContent = 'Кубик брошен: решите о печати';
      return;
    }
    buttons.append(button('protocol', 'Протокол', 'plain', does.protocol));
    if (g.result) {
      line.textContent = 'Год закончен, отчёты сданы';
      buttons.append(button('report', 'Годовой отчёт', 'main', does.report));
    } else if (isMyTurn(g)) {
      line.textContent = `${last?.plan ? 'Личный план выполнен. ' : ''}${canSign(g) ? 'Ваш ход: нажмите на дело — подпишете'
        : g.turn!.actions ? `Ваш ход: ${noSign(g)}` : 'Действия кончились — заканчивайте ход'}`;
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
  risk.resume();
  wait();
  return screen;
}
