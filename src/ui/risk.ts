// Окно рискованного хода поверх поля: что на кону → кубик → вопрос о печати → итог.
// Бросок решён и записан до того, как кубик остановился: закрыть игру — не перебросить.

import { RISK_TEXTS } from '../data/risk.ts';
import { TABLES } from '../data/tables.ts';
import { ME, mySealAsk, type Party } from '../party.ts';
import { act } from '../rules/game.ts';
import { specialCost } from '../rules/moves.ts';
import { district, findCase } from '../rules/state.ts';
import type { Bet, Case, Game } from '../rules/types.ts';
import { suitcase, THICKNESS } from './case.ts';
import { button, el, fill } from './dom.ts';
import { outcome, rollWords, stakes, toMove, total, type Outcome } from './outcome.ts';
import { caseText, count, place, signed } from './words.ts';

const ROLL_MS = 900;
const FACE_MS = 90;
const LEAVE_MS = 350;                       // между делами самовывоза…
const LEAVE_ALL_MS = 1800;                  // …но все вместе — не дольше
// Кнопка следующего окна встаёт под палец: второе быстрое нажатие её не нажмёт.
const GUARD_MS = 400;

export interface RiskDoes {
  become(next: Game): void;                 // партия изменилась
  closed(result: Outcome | null): void;     // окно закрыто; null — бросать не стали
  ask(close: () => void): void;             // окно закрывает и «Назад»
  answered(): void;
  title(): void;
}

export interface RiskWindow {
  open(bet: Bet, choice?: readonly Case[]): void; // choice — из чего выбирать дела собранию
  resume(): void;                           // партию открыли на вопросе о печати
}

const calm = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const percent = (share: number): string => `${Math.round(share * 100)} %`;

// ── Части окна ──

const SVG = 'http://www.w3.org/2000/svg';
const PIPS: readonly (readonly [number, number])[][] = [
  [[24, 24]],
  [[14, 14], [34, 34]],
  [[14, 14], [24, 24], [34, 34]],
  [[14, 14], [34, 14], [14, 34], [34, 34]],
  [[14, 14], [34, 14], [24, 24], [14, 34], [34, 34]],
  [[14, 12], [34, 12], [14, 24], [34, 24], [14, 36], [34, 36]],
];

function dieFace(n: number): Element {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('class', 'die');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `На кубике ${n}`);
  const add = (tag: string, attributes: Record<string, number>) => {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
    svg.append(node);
  };
  add('rect', { x: 2, y: 2, width: 44, height: 44, rx: 7 });
  for (const [cx, cy] of PIPS[n - 1]!) add('circle', { cx, cy, r: 4.5 });
  return svg;
}

const signsRow = (n: number): HTMLElement[] =>
  (n ? [el('span', 'small signs', 'подписи ', ...Array.from({ length: n }, () => el('b', 'plus', '+1')))] : []);

const facts = (c: Case, amount: number): (HTMLElement | string)[] =>
  [el('b', '', caseText(c).name), el('span', 'small', `№ ${c.id}, ${THICKNESS[c.thickness] ?? ''}`), ...signsRow(c.signs), el('b', 'worth', signed(amount))];

const term = (label: string, amount: number): HTMLElement => el('li', 'term', el('span', '', label), el('b', 'worth', signed(amount)));
const list = (id: string, rows: readonly string[]): HTMLElement => {
  const node = el('ul', 'losses', ...rows.map((row) => el('li', '', row)));
  node.id = id;
  return node;
};

function chance(id: string, label: string, value: string): HTMLElement {
  const b = el('b', '', value);
  b.id = id;
  return el('span', 'cell chance', b, el('span', 'small', label));
}

// ── Окно ──

export function riskWindow(screen: HTMLElement, party: Party, does: RiskDoes): RiskWindow {
  const sheet = el('div', 'sheet');
  sheet.id = 'window';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-labelledby', 'windowTitle');
  const shade = el('div', 'shade', sheet);

  let held = false;                         // «Назад» сейчас закрывает окно, а не поле
  let onBack: () => void = () => {};
  let hurry: (() => void) | null = null;    // нажатие в любом месте ускоряет
  // Раньше кнопок окна: нажатие, открывшее шаг, не ускоряет его же.
  shade.addEventListener('click', () => hurry?.(), true);

  function hold(): void {
    if (held) return;
    held = true;
    does.ask(() => { held = false; onBack(); });
  }

  function show(name: string, title: string, back: () => void, ...children: (Node | string)[]): void {
    if (!shade.parentNode) {
      for (const node of screen.children) node.setAttribute('inert', '');
      screen.append(shade);
    }
    sheet.dataset.step = name;
    onBack = back;
    const heading = el('h2', '', title);
    heading.id = 'windowTitle';
    heading.tabIndex = -1;
    fill(sheet, heading, ...children);
    sheet.scrollTop = 0;
    window.setTimeout(() => heading.focus({ preventScroll: true }));
  }

  function close(result: Outcome | null): void {
    hurry?.();
    shade.remove();
    for (const node of screen.children) node.removeAttribute('inert');
    if (held) {
      held = false;
      does.answered();
    }
    does.closed(result);
  }

  function late(node: HTMLButtonElement): HTMLButtonElement {
    node.disabled = true;
    window.setTimeout(() => { node.disabled = false; }, GUARD_MS);
    return node;
  }

  // ── Что на кону ──

  function where(g: Game, bet: Bet, choice: readonly Case[]): string {
    const own = `Ваш участок ${place(ME, g.players)}`;
    const zone = (z: number) => `«${TABLES[g.players].zones[z]!}»`;
    if (bet.for === 'raid') return `${own} и зона ${zone(bet.zone)} — все дела разом`;
    const id = bet.for === 'force' ? bet.case : choice[0]!.id;
    const at = findCase(g, ME, id)!.zone;
    return at === null ? own : `Зона ${zone(at)}`;
  }

  function open(first: Bet, choice: readonly Case[] = []): void {
    const g = party.game, { meetingCases } = g.rules.numbers;
    let bet = first, ready = false;
    const throwIt = button('throw', 'Бросить кубик', 'main', () => roll(bet));
    const mayThrow = () => { throwIt.disabled = !ready || (bet.for === 'meeting' && !bet.cases.length); };
    const body = el('div', 'window-body');

    function pick(id: number): void {
      if (bet.for !== 'meeting') return;
      const { cases } = bet;
      bet = { for: 'meeting', cases: cases.includes(id) ? cases.filter((c) => c !== id) : [...cases, id] };
      draw();
      document.getElementById(`pick-${id}`)?.focus({ preventScroll: true });
    }

    function picks(cases: readonly number[]): HTMLElement[] {
      const full = cases.length >= meetingCases;
      return [
        el('p', 'small', `Выберите дела, до ${meetingCases}. Толстые собранию не по силам.`),
        el('div', 'picks', ...choice.map((c) => {
          const node = el('button', 'choice pick', ...facts(c, stakes(g, { for: 'meeting', cases: [c.id] }).total));
          const chosen = cases.includes(c.id);
          node.type = 'button';
          node.id = `pick-${c.id}`;
          node.setAttribute('aria-pressed', String(chosen));
          node.disabled = full && !chosen;
          node.addEventListener('click', () => pick(c.id));
          return node;
        })),
      ];
    }

    function draw(): void {
      const { cases, extra, total: sum, losses, from, signs, bonus, plain, sealed } = stakes(g, bet);
      const rows = bet.for === 'meeting' ? [] : cases.map(({ case: c, amount }) => el('li', 'term', ...facts(c, amount)));
      const gains = el('ul', 'terms', ...rows, ...extra.map((t) => term(t.label, t.amount)));
      const all = el('b', 'gain', signed(sum));
      all.id = 'windowGain';
      mayThrow();
      fill(body,
        ...(bet.for === 'meeting' ? picks(bet.cases) : []),
        el('h3', '', 'Удастся: ', all), ...(gains.children.length ? [gains] : []),
        el('h3', '', 'Сорвётся'), list('windowLosses', losses),
        el('div', 'chances',
          chance('chanceFrom', 'на кубике', `с ${Math.max(2, from - bonus)}`),
          chance('chancePlain', 'без печати', percent(plain)),
          chance('chanceSealed', 'с печатью', sealed === null ? 'печати нет' : percent(sealed))),
        el('p', 'small', `Успех с ${from}${bonus ? `, подписи дают +${bonus}` : ', подписей на делах нет'}${signs > bonus ? ` — больше не прибавить, хотя их ${signs}` : ''}. `
          + 'Чистая 1 — всегда провал.'));
    }

    draw();
    show('stakes', RISK_TEXTS[bet.for].title, () => close(null),
      el('p', 'small', where(g, bet, choice)), body,
      el('div', 'bar',
        el('p', 'small', `Стоит действий — ${specialCost(g, bet.for)}, осталось — ${g.turn!.actions}. Особое действие — одно за ход.`),
        el('div', 'bar-buttons', button('notNow', 'Не сейчас', 'plain', () => close(null)), throwIt)));
    window.setTimeout(() => { ready = true; mayThrow(); }, GUARD_MS);
    hold();
  }

  // ── Кубик ──

  function roll(bet: Bet): void {
    const before = party.game;
    does.become(act(before, toMove(bet)));
    const settle = () => {
      if (mySealAsk(party.game)) seal();
      else tell(outcome(before, party.game, bet));
    };
    if (calm()) return settle();

    const face = el('div', 'die-box rolling', dieFace(1));
    face.setAttribute('aria-hidden', 'true');
    let shown = 1;
    const spin = window.setInterval(() => fill(face, dieFace((shown++ % 6) + 1)), FACE_MS);
    const timer = window.setTimeout(() => hurry?.(), ROLL_MS);
    const finish = () => {
      hurry = null;
      window.clearInterval(spin);
      window.clearTimeout(timer);
      if (screen.isConnected) settle();
    };
    hurry = finish;
    // «Назад» до итога не уводит с поля, а только торопит.
    show('roll', 'Кубик брошен', () => { hold(); hurry?.(); }, face,
      el('div', 'bar', el('div', 'bar-buttons', button('hurry', 'Не ждать', 'plain', () => {}))));
  }

  // ── Печать ──

  function seal(): void {
    const g = party.game, { die, bonus, cost, bet } = mySealAsk(g)!;
    const { total: sum, losses, from } = stakes(g, bet);
    const answer = (use: boolean) => () => {
      does.become(act(g, { kind: 'seal', use }));
      tell(outcome(g, party.game, bet));
    };
    show('seal', 'Доплатить печатью?', does.title,
      el('p', 'small', RISK_TEXTS[bet.for].title),
      el('div', 'die-box', dieFace(die)),
      el('p', 'roll-words', `${rollWords(die, bonus, 0, from)}: не хватает ${cost}`),
      el('p', '', 'Доплатите — удастся: ', el('b', 'gain', signed(sum)), '. Нет — сорвётся:'),
      list('windowLosses', losses),
      el('div', 'bar',
        el('p', 'small', `Стоит печатей — ${cost}, у вас — ${district(g, ME).seals}`),
        el('div', 'bar-buttons', late(button('skipSeal', 'Не доплачивать', 'plain', answer(false))),
          late(button('paySeal', 'Доплатить', 'main', answer(true))))));
  }

  // ── Итог ──

  function card(o: Outcome): HTMLElement[] {
    if (!o.card) return [];
    const hero = o.bet.for === 'force' ? party.game.rules.options.courtHero : null;
    const speaker = o.bet.for !== 'force' ? [] : [el('p', 'small', ...(hero ? [el('b', '', hero.name), `, ${hero.role}`] : ['Суд']), ':')];
    const node = el('div', 'verdict', el('h3', '', o.card.title), ...speaker, el('p', '', `«${o.card.text}»`));
    node.id = 'verdict';
    return [node];
  }

  function terms(o: Outcome): HTMLElement[] {
    if (!o.terms.length) return [];
    const sum = el('b', 'gain', signed(total(o.terms)));
    sum.id = 'windowTotal';
    const byOne = o.bet.for === 'raid';
    const rows = o.terms.map((t) => (byOne
      ? el('li', 'term leaver', el('span', '', t.label), el('span', 'way'), suitcase(), el('b', 'worth', signed(t.amount)))
      : term(t.label, t.amount)));
    if (byOne && !calm()) oneByOne(rows, o, sum);
    const node = el('ul', 'terms', ...rows, el('li', 'term total', el('span', '', 'Итого'), sum));
    node.id = 'windowTerms';
    return [node];
  }

  // Дела уезжают по одному, сумма растёт на глазах.
  function oneByOne(rows: readonly HTMLElement[], o: Outcome, sum: HTMLElement): void {
    let at = 0, points = 0;
    for (const row of rows) row.classList.add('waiting');
    sum.textContent = count(points);
    const step = () => {
      rows[at]!.classList.replace('waiting', 'leaving');
      points += o.terms[at]!.amount;
      sum.textContent = signed(points);
      if (++at >= rows.length) {
        window.clearInterval(timer);
        hurry = null;
      }
    };
    const timer = window.setInterval(step, Math.min(LEAVE_MS, LEAVE_ALL_MS / rows.length));
    hurry = () => { while (at < rows.length) step(); };
  }

  function tell(o: Outcome): void {
    show('outcome', o.title, () => close(o),
      el('p', 'small', RISK_TEXTS[o.bet.for].title),
      el('div', 'die-line', dieFace(o.die), el('p', 'roll-words', o.roll)),
      ...o.lines.map((line) => el('p', '', line)),
      ...card(o), ...terms(o),
      ...(o.changes.length ? [list('windowChanges', o.changes)] : []),
      el('div', 'bar', el('div', 'bar-buttons', late(button('closeWindow', 'К участку', 'main', () => close(o))))));
    hold();
  }

  return { open, resume: () => { if (mySealAsk(party.game)) seal(); } };
}
