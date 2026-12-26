// Поле. Рисуется заново от состояния партии после каждого хода; ходы — у правил,
// чужой сейф — только через safeView. Ходы ботов идут сами, по одному, с паузой;
// «Дальше» — сразу до хода человека или до карты нового квартала.

import { RISK_TEXTS } from '../data/risk.ts';
import type { Hints } from '../hints.ts';
import {
  cardWaits, ME, isMyTurn, myAuditAsk, myRiskAsk, mySafeAsk, mySealAsk, openQuarter, playOn, playToMe, waitsForMe,
  type Party,
} from '../party.ts';
import { act } from '../rules/game.ts';
import { legalMoves, VETOED, whyNot, whyNotSpecial } from '../rules/moves.ts';
import { district, findCase, workplaces } from '../rules/state.ts';
import type { Bet, Case, Game } from '../rules/types.ts';
import type { Gone } from './case.ts';
import { checkWindow } from './check.ts';
import { DEAL_TEXTS, dealWindow, type Deal, type Done } from './deal.ts';
import { button, el, fill } from './dom.ts';
import { eventWindow } from './event.ts';
import { hintGuide } from './hints.ts';
import { toMove, total, type Outcome } from './outcome.ts';
import { artOf, board, casesAt, type Chosen, type PlaceId } from './map/board.ts';
import { eventPicture, type ActIcon } from './map/pictures.ts';
import { news, panel, type Act } from './panel.ts';
import { papers } from './papers.ts';
import { quarterCard, traces } from './quarter.ts';
import { riskWindow } from './risk.ts';
import { sheetWindow } from './sheet.ts';
import { chief, isAutomat, place, signed } from './words.ts';

const PAUSE_MS = 1400;                      // между ходами ботов
// «Закончить ход» встаёт на место «Дальше»: второе быстрое нажатие не должно съесть ход.
const GUARD_MS = 500;
const planWords = (gain: number): string => (gain ? `Личный план выполнен: ${signed(gain)}. ` : '');

// Что изменил последний ход: каких дел больше нет, сколько это дало (и сколько из этого —
// личный план) и что сказать внизу.
interface Last { cases: readonly number[]; points: number; plan: number; words: string }

export interface FieldDoes {
  moved(): void;                            // партия изменилась — пора записать
  title(): void;
  protocol(): void;
  rules(): void;
  report(): void;
  ask(close: () => void): void;             // открылся вопрос; close — его закрыл «Назад»
  answered(): void;                         // вопрос закрыло нажатие на поле
}

// hints — память о подсказках; нет её — поле без них.
export function gameScreen(party: Party, does: FieldDoes, hints: Hints | null = null): HTMLElement {
  const line = el('p', 'turn-line');        // не пересоздаётся: замену читалка не объявит
  line.id = 'turnLine';
  line.setAttribute('role', 'status');
  const buttons = el('div', 'bar-buttons');
  const barHint = el('div', 'hint-slot');
  const hud = el('div', 'hud'), sheetBox = el('div', 'panel'), journal = el('div', 'journal');
  sheetBox.id = 'panel';
  const map = board({ pick, card: reread });
  const screen = el('section', 'field', hud, map.node, sheetBox, journal,
    el('div', 'bar', barHint, el('div', 'turn-row', line, buttons)));
  const guide = hintGuide(screen, hints);
  let placed = false;                       // поле уже стояло: дальше к подсказке можно прокрутить
  let chosen: Chosen = { place: null, case: null };
  const gone = new Map<number, { was: Case; left: Gone; place: PlaceId }>(); // закрытые в этом ходу
  let last: Last | null = null;
  let staked = party.game;                  // партия на начало хода: кого закрыл бросок
  let asking = false;
  let cameAt = -Infinity;
  let opener = '';                          // кнопка, открывшая окно
  let replied = '';                         // чем кончился ответ соседу
  let reading = false;                      // карту перечитывают: боты ждут
  let timer = 0;                            // пауза перед ходом бота
  const sheet = sheetWindow(screen, does, guide.inWindow);
  const event = eventWindow(party, sheet, { closed: cardClosed, title: does.title });
  const risk = riskWindow(screen, party, sheet, { become, closed: riskClosed, decided: riskDecided, title: does.title });
  const deal = dealWindow(party, sheet, { become, closed: dealClosed, title: does.title, replied: (words) => { arrive(words); wait(); } });
  const check = checkWindow(screen, party, sheet, { become, closed: checkClosed, title: does.title, replied: (words) => { arrive(words); wait(); } });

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
    const { points, closed } = result(before, [id]);
    if (closed) leave(before, id, 'left', points);
    answered();
    render();
  }

  // Что дал мне ход без кубика — из журнала.
  function result(before: Game, cases: readonly number[], words = ''): { points: number; closed: boolean } {
    const added = party.game.log.slice(before.log.length);
    const mine = added.flatMap((e) => (e.kind === 'points' && e.seat === ME ? [e] : []));
    const sum = (list: typeof mine) => list.reduce((all, e) => all + e.amount, 0);
    const points = sum(mine), plan = sum(mine.filter((e) => e.why === 'plan'));
    last = { cases, points, plan, words: `${words}${planWords(plan)}` };
    return { points, closed: added.some((e) => e.kind === 'closed') };
  }

  // Был на карте — место и карту дела помнит она.
  function leave(before: Game, id: number, how: Gone['how'], points = 0, to?: string): void {
    const spot = findCase(before, ME, id);
    if (spot) gone.set(id, { was: spot.case, left: { how, points, to, height: 0 }, place: spot.zone === null ? { seat: ME } : { zone: spot.zone } });
  }

  function riskClosed(o: Outcome | null): void {
    if (o) {
      o.gone.forEach((points, id) => leave(staked, id, 'left', points));
      if (o.lost && o.bet.for === 'force') leave(staked, o.bet.case, 'won');
      const plan = total(o.terms.filter((t) => t.plan));
      last = { cases: [...o.gone.keys()], points: total(o.terms), plan, words: planWords(plan) };
    }
    windowClosed();
  }

  // Ответ на рисковую карту дан: квартал открыт, дальше — ходы.
  function riskDecided(o: Outcome | null): void {
    last = o && { cases: [], points: total(o.terms), plan: 0, words: '' };
    arrive();
    focusField();
    wait();
  }

  function cardClosed(): void {
    reading = false;
    if (cardWaits(party)) {
      party.read = party.game.quarter;
      does.moved();
      arrive();
      focusField();
    } else windowClosed();
    wait();
  }

  function dealClosed(done: Done | null): void {
    if (done) {
      const { contracts } = district(party.game, ME);
      const { points, closed } = result(done.before, [done.case], done.deal === 'move' ? `Договор № ${contracts} заключён. ` : 'Дело переслано. ');
      leave(done.before, done.case, closed ? 'left' : 'sent', points, place(done.to, party.game.players));
    }
    windowClosed();
  }

  function checkClosed(points: number | null, words: string): void {
    if (points !== null) last = { cases: [], points, plan: 0, words };
    windowClosed();
  }

  function windowClosed(): void {
    render();
    const from = document.getElementById(opener) as HTMLButtonElement | null;
    if (from && !from.disabled) from.focus({ preventScroll: true });
    else focusField();
  }

  function focusField(): void {
    (document.getElementById('endTurn') ?? document.getElementById('next'))?.focus({ preventScroll: true });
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
    become(openQuarter(act(party.game, { kind: 'end' }), party.styles));
    arrive();                               // вдвоём свой ход бывает и два раза подряд
    wait();
  }

  // Боты ждут и моего ответа, и пока я читаю карту квартала.
  const paused = (): boolean => reading || cardWaits(party) || waitsForMe(party.game) || party.game.result !== null;

  function wait(): void {
    window.clearTimeout(timer);
    if (paused()) return;
    timer = window.setTimeout(() => {
      if (!screen.isConnected || paused()) return; // экран сменился — эта пауза больше ничья
      last = null;
      become(playOn(party.game, party.styles));
      arrive();
      wait();
    }, PAUSE_MS);
  }

  function arrive(words = ''): void {
    if (isMyTurn(party.game)) cameAt = Date.now();
    replied = words;
    gone.clear();
    chosen = { place: null, case: null };
    staked = party.game;
    render();
    resume();
  }

  // Партия остановилась на вопросе к человеку или на новой карте — окно открывается само.
  function resume(): void {
    risk.resume();
    deal.resume();
    check.resume();
    if (cardWaits(party) && (isMyTurn(party.game) || !waitsForMe(party.game))) event.open();
  }

  // ── Что можно сделать с выбранным ──

  const special = (id: string, icon: ActIcon, label: string, why: string | null, run: () => void, open = false): Act => ({
    id, icon, label, why, open, run: () => {
      opener = id;
      last = null;
      answered();
      run();
    },
  });

  function caseActs(g: Game, at: PlaceId, c: Case): Act[] {
    const why = isMyTurn(g) ? whyNot(g, { kind: 'sign', case: c.id }) : 'сейчас не ваш ход', turn = g.turn!;
    // Под вето окно договора открывается: видно, у кого зверь законен.
    const dealt = (kind: Deal) => {
      const no = whyNotSpecial(g, turn, kind);
      return special(`${kind}-${c.id}`, kind, DEAL_TEXTS[kind].button, no, () => deal.open(kind, c.id), no === VETOED);
    };
    return [{ id: `sign-${c.id}`, icon: 'sign', label: 'Подписать', main: true, why, run: () => sign(c.id) },
      special(`force-${c.id}`, 'force', RISK_TEXTS.force.button, whyNot(g, { kind: 'force', case: c.id }), () => risk.open({ for: 'force', case: c.id })),
      dealt('move'), ...('zone' in at ? [dealt('send')] : [])];
  }

  function placeActs(g: Game, at: PlaceId): Act[] {
    const { meetingCases, meetingMaxThickness } = g.rules.numbers, turn = g.turn!;
    const paper = (id: 'folder' | 'complaint', label: string) => special(id, id, label, whyNotSpecial(g, turn, id), () => check[id]());
    if ('seat' in at && at.seat !== ME) return isAutomat(at.seat, g.players) ? [] : [paper('complaint', 'Кляуза')];
    const spot = 'zone' in at ? at.zone + 1 : 0, all = workplaces(g, ME)[spot]!;
    const fit = all.filter((c) => c.thickness <= meetingMaxThickness), ids = fit.map((c) => c.id);
    // Выбирать не из чего — дела уже отмечены.
    const bet: Bet = { for: 'meeting', cases: ids.length > meetingCases ? [] : ids };
    const why = fit.length ? whyNot(g, toMove({ for: 'meeting', cases: [ids[0]!] })) : all.length ? 'толстое дело собранию не по силам' : 'дел здесь нет';
    return [special(`meeting-${spot}`, 'meeting', 'Собрание', why, () => risk.open(bet, fit)),
      ...('zone' in at ? [special(`raid-${at.zone}`, 'raid', 'Самовывоз', whyNot(g, { kind: 'raid', zone: at.zone }), () => risk.open({ for: 'raid', zone: at.zone }))]
        : [paper('folder', 'Приписать'), paper('complaint', 'Кляуза')])];
  }

  function actsNow(g: Game): Act[] {
    const { place: at, case: id } = chosen;
    if (!at || !isMyTurn(g)) return [];
    const c = casesAt(g, at).find((one) => one.id === id);
    if (c) return 'seat' in at && at.seat !== ME ? [] : caseActs(g, at, c);
    return id === null ? placeActs(g, at) : [];
  }

  function pick(at: PlaceId | null, id: number | null): void {
    chosen = { place: at, case: id };
    render();
  }

  function reread(): void {
    if (!quarterCard(party.game) || cardWaits(party) || waitsForMe(party.game) && !isMyTurn(party.game)) return;
    opener = 'quarterCard';
    answered();
    reading = true;
    event.reread();
  }

  // ── Части поля ──

  function head(g: Game): void {
    const card = quarterCard(g), quarter = el('span', 'small', `Квартал ${g.quarter} из ${g.rules.quarters}`);
    quarter.id = 'quarter';
    const node = button('quarterCard', '', 'quarter-card', reread);
    node.append(...(card ? [eventPicture(artOf(g))] : []), el('span', 'card-words', quarter, el('b', (card?.title.length ?? 0) > 14 ? 'long' : '', card ? card.title : 'Карта квартала')),
      ...(card ? [el('span', 'small card-rule', card.rule)] : []));
    node.title = 'Перечитать карту квартала';
    const icon = (id: string, words: string, sign: string, run: () => void) => {
      const one = button(id, '', 'round', run), picture = el('span', 'round-sign', sign);
      picture.setAttribute('aria-hidden', 'true');
      one.append(picture, el('span', 'round-words', words));
      return one;
    };
    fill(hud, icon('leave', 'На титул', '‹', does.title), node, icon('protocol', 'Протокол', '≡', does.protocol), icon('rules', 'Правила', '?', does.rules));
  }

  function bar(g: Game): void {
    fill(buttons);
    fill(barHint, ...guide.at('bar'));
    if (asking) {
      line.textContent = `Ещё действий: ${g.turn!.actions}. Закончить?`;
      buttons.append(button('endAnyway', 'Закончить', 'plain', () => endTurn(true)),
        button('keepWorking', 'Поработаю', 'main', () => { answered(); render(); }));
      return;
    }
    if (waitsForMe(g) && !isMyTurn(g)) {    // ответ — в окне поверх поля
      line.textContent = mySealAsk(g) || mySafeAsk(g) ? 'Кубик брошен: решите о печати'
        : myAuditAsk(g) ? 'Ваш отчёт проверяют: решите о печати'
        : myRiskAsk(g) ? 'Карта квартала: рискнёте или нет?' : 'Сосед ждёт ответа';
      return;
    }
    if (g.result) {
      line.textContent = 'Год закончен, отчёты сданы';
      buttons.append(button('report', 'Годовой отчёт', 'main', does.report));
    } else if (isMyTurn(g)) {
      line.textContent = `${last?.words ?? ''}${canSign(g) ? `Ваш ход. Действий: ${g.turn!.actions}`
        : g.turn!.actions ? `Ваш ход: ${noSign(g)}` : 'Действия кончились'}`;
      buttons.append(button('endTurn', 'Закончить ход', 'main', () => endTurn(false)));
    } else {
      line.textContent = `${replied}${g.turn ? `Ходит ${chief(g.turn.seat, g.players)}` : 'Канцелярия совещается'}`;
      buttons.append(button('next', 'Дальше', 'main', () => {
        last = null;
        become(playToMe(party.game, party.styles));
        arrive();
        wait();                             // новый квартал: боты ждут, пока карту не закроют
      }));
    }
  }

  function render(): void {
    const g = party.game;
    const focused = screen.contains(document.activeElement) ? document.activeElement!.id : '';
    // Подсказки поля — только в свой ход, когда поверх ничего не ждёт.
    guide.frame(!asking && isMyTurn(g) && !cardWaits(party) ? g : null);
    head(g);
    map.draw(g, chosen);
    fill(sheetBox, ...panel(g, { chosen, acts: actsNow(g), trace: traces(g), trail: papers(g), gone, pick }));
    fill(journal, ...news(g));
    bar(g);
    if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
    guide.point(placed);
  }

  render();
  placed = true;
  resume();
  wait();
  return screen;
}
