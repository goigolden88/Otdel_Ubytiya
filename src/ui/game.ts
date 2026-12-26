// Поле. Рисуется заново от состояния партии после каждого хода; ходы — у правил,
// чужой сейф — только через safeView. Ходы ботов идут сами, по одному, с паузой;
// «Дальше» — сразу до хода человека или до карты нового квартала.

import { COURT } from '../data/court.ts';
import { HABITS } from '../data/habits.ts';
import { RISK_TEXTS } from '../data/risk.ts';
import { TABLES } from '../data/tables.ts';
import type { Hints } from '../hints.ts';
import {
  cardWaits, ME, isMyTurn, myAuditAsk, myRiskAsk, mySafeAsk, mySealAsk, openQuarter, playOn, playToMe, waitsForMe,
  type Party,
} from '../party.ts';
import { act } from '../rules/game.ts';
import { ladderTotal } from '../rules/ladder.ts';
import { legalMoves, VETOED, whyNot, whyNotSpecial } from '../rules/moves.ts';
import { caseValue, district, isVetoed, jubileeValue, workplaces } from '../rules/state.ts';
import type { Bet, Case, Game } from '../rules/types.ts';
import { safeView } from '../rules/view.ts';
import { caseCard, goneCard, habitChips, type Gone } from './case.ts';
import { checkWindow } from './check.ts';
import { DEAL_TEXTS, dealWindow, type Deal, type Done } from './deal.ts';
import { button, el, fill } from './dom.ts';
import { eventWindow } from './event.ts';
import { hintGuide } from './hints.ts';
import { toMove, total, type Outcome } from './outcome.ts';
import { papers, type Papers } from './papers.ts';
import { arrivals, blockRows, protocol, recent } from './protocol.ts';
import { quarterCard, traces, type Traces } from './quarter.ts';
import { riskWindow } from './risk.ts';
import { sheetWindow } from './sheet.ts';
import { caseText, chief, count, isAutomat, place, side, signed, until } from './words.ts';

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
  const body = el('div', 'field-body');
  const line = el('p', 'turn-line');        // не пересоздаётся: замену читалка не объявит
  line.id = 'turnLine';
  line.setAttribute('role', 'status');
  const buttons = el('div', 'bar-buttons');
  const barHint = el('div', 'hint-slot');
  const rules = button('rules', 'Правила', 'plain', does.rules);
  const screen = el('section', 'screen field',
    button('leave', 'На титул', 'plain leave', does.title), body,
    el('div', 'bar', barHint, el('div', 'turn-row', line, rules), buttons));
  const guide = hintGuide(screen, hints);
  let placed = false;                       // поле уже стояло: дальше к подсказке можно прокрутить
  let laid = workplaces(party.game, ME);    // раскладка на начало хода: свои дела и зоны
  const gone = new Map<number, Gone>();     // закрытые в этом ходу
  let last: Last | null = null;
  let asking = false;
  let cameAt = -Infinity;
  let opener = '';                          // кнопка, открывшая окно
  let replied = '';                         // чем кончился ответ соседу
  let trace: Traces = traces(party.game);   // что на поле изменила карта квартала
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
    if (closed) leave(id, 'left', points);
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

  // Зовётся, пока на поле ещё прежние карты: место убывшего — не ниже.
  function leave(id: number, how: Gone['how'], points = 0, to?: string): void {
    gone.set(id, { how, points, to, height: document.getElementById(`case-${id}`)?.parentElement?.offsetHeight ?? 0 });
  }

  function riskClosed(o: Outcome | null): void {
    if (o) {
      o.gone.forEach((points, id) => leave(id, 'left', points));
      if (o.lost && o.bet.for === 'force') leave(o.bet.case, 'won');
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
      leave(done.case, closed ? 'left' : 'sent', points, place(done.to, party.game.players));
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
    window.scrollTo(0, 0);                  // вести от соседей — наверху
    guide.point(true);                      // …а подсказка, если есть, — на виду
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
    laid = workplaces(party.game, ME);
    gone.clear();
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

  // ── Части поля ──

  function head(g: Game): HTMLElement {
    const me = district(g, ME);
    // event — что прибавила или отняла карта квартала: стоит рядом с подписью.
    const cell = (label: string, id: string, value: string, added = 0, event = 0) => {
      const box = el('b', added ? 'bump' : '', value);
      box.id = id;
      // Прибавка — на месте подписи: шапка не меняет высоты, карты не съезжают.
      return el('span', 'cell', box, added ? el('b', 'gain', signed(added))
        : el('span', 'small', label, ...(event ? [' ', el('b', 'gain', signed(event))] : [])));
    };
    return el('div', 'head',
      cell('квартал', 'quarter', `${g.quarter} из ${g.rules.quarters}`),
      cell('баллы', 'points', count(me.points), last?.points),
      cell('печати', 'seals', String(me.seals), 0, trace.district(ME).seals),
      cell('действия', 'actionsLeft', String(g.turn?.seat === ME ? g.turn.actions : 0), 0, -trace.fewerActions),
      ...plan(g));
  }

  // Личный план — в прижатой шапке, поэтому виден всегда.
  function plan(g: Game): HTMLElement[] {
    const { plan: habit, planDone } = district(g, ME), { planCases, planGain } = g.rules.numbers;
    if (!habit) return [];
    const name = el('b', '', `«${HABITS[habit].short}»`);
    // Не длиннее обычной строки: шапка не меняет высоты и здесь.
    const row = last?.plan
      ? el('p', 'plan', el('b', 'gain', `План ${signed(last.plan)}`), '. Новый: ', name, ` — ${planDone} из ${planCases}`)
      : el('p', 'plan', 'План: ', name, ` — убыли ${planDone} из ${planCases}, даст ${signed(planGain)}`);
    row.id = 'plan';
    row.title = `Привычка «${HABITS[habit].full}»: убыть можно любым способом`;
    return [row];
  }

  function quarterRow(g: Game): HTMLElement[] {
    const card = quarterCard(g);
    if (!card) return [];
    const node = button('quarterCard', '', 'quarter-card', () => {
      opener = 'quarterCard';
      answered();
      reading = true;
      event.reread();
    });
    node.title = 'Перечитать карту квартала';
    node.append(el('b', '', `Карта квартала: «${card.title}»`), el('span', 'small', card.rule));
    return [node];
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
    const { bans, plan } = district(g, ME);
    const rows = arrivals(g).map(({ case: c, zone, crowded, settled }) => {
      const zoneName = (z: number) => `«${TABLES[g.players].zones[z]!}»`;
      const home = settled ? 'законен — поселился у вас' : '«лишний» — к вам на стол';
      const to = zone !== null ? `в зону ${zoneName(zone)}`
        : crowded !== null ? `зона ${zoneName(crowded)} полна; ${home}` : home;
      return el('li', 'arrival', el('b', '', caseText(c).name), habitChips(c, bans, settled ? null : plan), el('span', '', to));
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
    const { bans, plan } = district(g, ME);
    const can = new Set(isMyTurn(g) ? legalMoves(g).flatMap((m) => (m.kind === 'sign' ? [m.case] : [])) : []);
    return el('ul', 'cases', ...shown.map((was) => {
      const c = now.get(was.id), left = gone.get(was.id);
      if (!c) return el('li', '', goneCard(was, left ?? { how: 'left', points: 0, height: 0 }, last?.cases.includes(was.id) ?? false));
      return el('li', '', caseCard(c, { bans, plan, marks: trace.marks(c) }, caseValue(g, c) + jubileeValue(g, c), can.has(c.id) ? () => sign(c.id) : null),
        ...(own ? [riskButton(`force-${c.id}`, { for: 'force', case: c.id }), dealButton('move', c),
          ...(at ? [dealButton('send', c)] : [])] : []));
    }));
  }

  // Под вето окно открывается: видно, у кого зверь законен, а причина — у каждого соседа.
  function dealButton(kind: Deal, c: Case): HTMLButtonElement {
    const { game } = party, id = `${kind}-${c.id}`;
    const node = button(id, DEAL_TEXTS[kind].button, 'risk deal', () => {
      opener = id;
      last = null;
      answered();
      deal.open(kind, c.id);
    });
    const why = whyNotSpecial(game, game.turn!, kind);
    node.title = why ?? DEAL_TEXTS[kind].title;
    // Ту же причину уже назвала кнопка «Выехать» над этой: второй раз — только шум.
    if (why && why !== whyNotSpecial(game, game.turn!, 'force')) node.append(' ', el('span', 'button-note', why));
    node.disabled = why !== null && why !== VETOED;
    return node;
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

  // ── Приписки и кляуза ──

  function paperButtons(g: Game): HTMLElement[] {
    if (g.turn?.seat !== ME) return [];
    const make = (id: 'folder' | 'complaint', label: string) => {
      const node = button(id, label, 'risk', () => {
        opener = id;
        last = null;
        answered();
        check[id]();
      });
      const why = whyNotSpecial(g, g.turn!, id);
      if (why) node.append(' ', el('span', 'button-note', why));
      node.disabled = why !== null;
      return node;
    };
    return [el('div', 'risks', make('folder', 'Приписать'), make('complaint', 'Кляуза'))];
  }

  // Свои папки — с записями, и сейф целиком: это поле видит только хозяин.
  function myPapers(g: Game, trail: Papers): HTMLElement[] {
    const { folders, safe, doors } = district(g, ME), { report, safe: hidden } = trail.piles[ME]!;
    if (!folders && !doors) return [];
    const pile = (title: string, list: Papers['folders']) => [
      el('p', '', title), ...(list.length ? [el('ul', 'records', ...list.map((f) => el('li', '', f.text)))] : []),
    ];
    const part = el('div', 'papers',
      el('h3', '', `Приписки: в годовой отчёт ${signed(ladderTotal(g.rules.ladders.folders, folders + safe))}`),
      ...(folders ? pile(`В отчёте, на виду — ${folders}`, report) : []),
      ...(doors ? pile(`В сейфе — ${safe} из ${g.rules.numbers.safeCapacity}. Соперники видят: дверь закрывали — ${doors}`, hidden) : []));
    part.id = 'papers';
    return [part];
  }

  // Сейф вскрыли, и дверь с тех пор не закрывали: что в нём было, видели все.
  function safeOpened(trail: Papers, seat: number): HTMLElement[] {
    const opened = trail.piles[seat]?.opened;
    return opened ? [el('p', 'trace', `Сейф вскрыли в квартале ${opened.quarter}, папок там было — ${opened.entry.lost}`)] : [];
  }

  function vetoes(g: Game, seat: number): HTMLElement[] {
    const { veto } = district(g, seat);
    const active = COURT.filter((card) => isVetoed(g, seat, card.veto));
    return active.length ? [el('ul', 'vetoes', ...active.map((card) =>
      el('li', '', el('b', '', card.title), ` — ${until(veto[card.veto]!, g.rules.quarters)}`)))] : [];
  }

  const forContracts = (g: Game, seat: number) => ladderTotal(g.rules.ladders.contracts, district(g, seat).contracts);

  // Кто поселился по договору и до сих пор законен.
  function settled(g: Game, seat: number): HTMLElement[] {
    const came = new Set(g.log.flatMap((e) => (e.kind === 'moved' && e.to === seat ? [e.case] : [])));
    const names = district(g, seat).residents.filter((c) => came.has(c.id)).map((c) => caseText(c).name);
    return names.length ? [el('p', 'settled', `${names.length > 1 ? 'Поселились' : 'Поселился'} по договору: ${names.join(', ')}`)] : [];
  }

  // Что карта квартала сделала с участком.
  const changed = (seat: number): HTMLElement[] => trace.district(seat).lines.map((line) => el('p', 'trace', line));

  function mine(g: Game, trail: Papers): HTMLElement {
    const me = district(g, ME), { added } = trace.district(ME);
    const part = el('section', 'part',
      el('h2', '', `Ваш участок ${place(ME, g.players)}`),
      el('ul', 'bans', ...me.bans.map((h) => el('li', '', el('b', '', `× ${HABITS[h].short}`), ` — ${HABITS[h].full}`,
        ...(h === added ? [' ', el('span', 'chip mark', 'новый запрет')] : [])))),
      ...changed(ME), ...vetoes(g, ME),
      cases(g, 0), ...guide.at('cases-0'), ...placeRisks(g, 0), ...guide.at('risks-0'), ...paperButtons(g), ...guide.at('papers'),
      ...myPapers(g, trail), ...safeOpened(trail, ME), ...settled(g, ME),
      el('p', 'small', `Договоров: ${me.contracts}, в годовой отчёт ${signed(forContracts(g, ME))}${me.streak ? `. Вымпелов подряд: ${me.streak}` : ''}`));
    part.id = 'mine';
    return part;
  }

  function zones(g: Game): HTMLElement {
    const emptied = (z: number) => { const line = trace.zone(z); return line ? [el('p', 'trace', line)] : []; };
    const part = el('section', 'part',
      el('h2', '', 'Нейтральные зоны'),
      el('p', 'small', 'Здесь «лишние» все; подписать может любой участок.'),
      el('div', 'zones', ...g.zones.map((_, z) => el('div', 'zone', el('h3', '', TABLES[g.players].zones[z]!),
        ...emptied(z), cases(g, z + 1), ...guide.at(`cases-${z + 1}`), ...placeRisks(g, z + 1), ...guide.at(`risks-${z + 1}`)))));
    part.id = 'zones';
    return part;
  }

  function neighbour(g: Game, seat: number, trail: Papers): HTMLElement {
    const d = district(g, seat), { doors, folders } = safeView(g, ME, seat), { seals } = trace.district(seat);
    const at = side(g, ME, seat), automat = isAutomat(seat, g.players);
    const facts: [string, number][] = [
      ['Баллы', d.points], ['Печати', d.seals], ['Открытые дела', d.open.length], ['Вымпелы подряд', d.streak],
      ['Договоры', d.contracts], ['За договоры в отчёт', forContracts(g, seat)], ['Папки в отчёте', d.folders], ['Дверь закрывали', doors],
      ...(folders === null ? [] : [['В сейфе', folders] as [string, number]]),
    ];
    const node = el('li', g.turn?.seat === seat ? 'neighbour moving' : 'neighbour',
      el('p', '', el('b', '', chief(seat, g.players)), ...(automat ? [] : [` — ${place(seat, g.players)}`]),
        ...(at ? [' ', el('span', 'side', at)] : [])),
      el('p', '', 'Запреты: ', el('b', '', d.bans.map((h) => HABITS[h].short).join(', '))),
      ...changed(seat), ...vetoes(g, seat),
      automat ? el('p', 'small', 'Автомат: принимает за печать, сам не ходит')
        : el('p', 'facts', ...facts.map(([label, n]) => el('span', 'fact', `${label} `, el('b', '', count(n)),
          ...(label === 'Печати' && seals ? [' ', el('b', 'gain', signed(seals))] : [])))),
      ...safeOpened(trail, seat), ...settled(g, seat));
    node.id = `neighbour-${seat}`;
    return node;
  }

  function rivals(g: Game, trail: Papers): HTMLElement {
    const list = el('ul', 'neighbours', ...g.districts.slice(1).map((_, i) => neighbour(g, i + 1, trail)));
    list.id = 'neighbours';
    return el('section', 'part', el('h2', '', 'Соседи'), ...guide.at('rivals'), list);
  }

  function bar(g: Game): void {
    fill(buttons);
    fill(barHint, ...guide.at('bar'));
    rules.hidden = asking;                  // посреди вопроса о конце хода уходить некуда
    if (asking) {
      line.textContent = `Осталось действий: ${g.turn!.actions}. Закончить?`;
      buttons.append(button('endAnyway', 'Закончить', 'plain', () => endTurn(true)),
        button('keepWorking', 'Ещё поработаю', 'main', () => { answered(); render(); }));
      return;
    }
    if (waitsForMe(g) && !isMyTurn(g)) {    // ответ — в окне поверх поля
      line.textContent = mySealAsk(g) || mySafeAsk(g) ? 'Кубик брошен: решите о печати'
        : myAuditAsk(g) ? 'Ваш отчёт проверяют: решите о печати'
        : myRiskAsk(g) ? 'Карта квартала: рискнёте или нет?' : 'Сосед ждёт ответа';
      return;
    }
    buttons.append(button('protocol', 'Протокол', 'plain', does.protocol));
    if (g.result) {
      line.textContent = 'Год закончен, отчёты сданы';
      buttons.append(button('report', 'Годовой отчёт', 'main', does.report));
    } else if (isMyTurn(g)) {
      line.textContent = `${last?.words ?? ''}${canSign(g) ? 'Ваш ход: нажмите на дело — подпишете'
        : g.turn!.actions ? `Ваш ход: ${noSign(g)}` : 'Действия кончились — заканчивайте ход'}`;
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
    trace = traces(g);
    const trail = papers(g);
    // Подсказки поля — только в свой ход, когда поверх ничего не ждёт.
    guide.frame(!asking && isMyTurn(g) && !cardWaits(party) ? g : null);
    fill(body, head(g), ...quarterRow(g), ...news(g), ...arrived(g), mine(g, trail), zones(g), rivals(g, trail));
    bar(g);
    if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
    // Вернулись на поле — оно стоит там же, где было: к подсказке не тянем.
    guide.point(placed);
  }

  render();
  placed = true;
  resume();
  wait();
  return screen;
}
