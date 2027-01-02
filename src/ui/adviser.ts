// Советчик на экране: строка на листе под картой, в окнах — под заголовком, и знак на том,
// чего коснуться следующим. Сам не нажимает ничего: в наблюдении (watch.ts) ход, который он
// показал, делает поле. Что советовать, решают правила
// (src/rules/advice.ts), слова — в advice-words.ts, память — в src/advice.ts.

import type { AdviceMemory } from '../advice.ts';
import type { OrderKind } from '../data/orders.ts';
import { isMyTurn, ME } from '../party.ts';
import { advise, deedsIn, type Advice, type Choice } from '../rules/advice.ts';
import { ownerOf, type Play } from '../rules/orders.ts';
import { district, findCase } from '../rules/state.ts';
import { legalMoves } from '../rules/moves.ts';
import type { Game, LogEntry, Move } from '../rules/types.ts';
import { handView } from '../rules/view.ts';
import { adviceText, hisWords, nameOf, rollReason, whatWords, whyWords } from './advice-words.ts';
import type { Chosen } from './aims.ts';
import { button, el, within } from './dom.ts';
import { samePlace } from './map/board.ts';
import type { PlaceId } from './map/story.ts';
import { named } from './order-words.ts';
import { ANSWERS } from './sheet.ts';
import { chief } from './words.ts';

// Вопрос поля, на который ответ — тоже шаг к совету. Вопросы о приказе: point — к какому делу его
// приложить, void — что снять, seize — у кого изъять (target — участок уже назван).
export interface Asking {
  kind: 'end' | 'deal' | 'gather' | 'point' | 'void' | 'seize';
  move?: { kind: 'move' | 'send'; case: number; to: number };
  picked?: readonly number[];
  order?: OrderKind;
  target?: number | null;
}

// Какое окно открыли: чтобы знать, того ли хода оно.
export type Opened = { kind: Move['kind']; case?: number; cases?: readonly number[]; zone?: number; target?: number };

export interface AdviserDoes {
  back(): void;                             // снять выбор и показать совет целиком
  redraw(): void;                           // включили, выключили, выбрали пробу
  rules(section: string): void;
  watching(): boolean;                      // ходит он, а игрок смотрит
  watch: (() => void) | null;               // «Смотреть»: пусть ходит он; null — в комнате этого нет
}

export interface Adviser {
  on(): boolean;
  about(g: Game, chosen: Chosen): boolean;  // совет — об этом выбранном
  frame(g: Game, chosen: Chosen, asking: Asking | null): void; // перед отрисовкой поля
  card(): HTMLElement[];                    // ничего не выбрано — совет целиком
  line(): HTMLElement[];                    // выбрано — одной строкой, что дальше
  settle(): void;                           // лист встал — дописать строку
  point(): string | null;                   // поле стоит — отметить, чего коснуться; id цели
  opening(what: Opened): void;              // сейчас откроется окно этого хода
  inWindow(step: string): HTMLElement[];
  markWindow(sheet: HTMLElement): HTMLElement | null; // …и отметить в нём кнопку; она же — ответ
  move(): Move;                             // ход, который сейчас на экране
  note(added: readonly LogEntry[]): void;   // запомнить, что игрок уже пробовал
}

const MARK = 'advised';

// ── Куда нажать ──

const placeKey = (at: PlaceId): string => ('seat' in at ? `place-d${at.seat}` : `place-z${at.zone}`);

// Где дело, к которому прикладывают приказ: у меня, в зоне или, для «Справки», у соперника.
function spotOf(g: Game, id: number): PlaceId {
  const mine = findCase(g, ME, id);
  return !mine ? { seat: ownerOf(g, id) } : mine.zone === null ? { seat: ME } : { zone: mine.zone };
}
const caseOf = (move: Move): number | null => (move.kind === 'play' && move.order === 'void' ? move.from : 'case' in move ? move.case : null);

// Место, с которого начинают ход; у подписи и договора — место зверя, у приказа — своя рука.
function placeOf(g: Game, move: Move): PlaceId | null {
  switch (move.kind) {
    case 'raid': return { zone: move.zone };
    case 'folder': case 'door': case 'play': return { seat: ME };
    case 'complaint': return { seat: move.target };
    case 'repay': return { seat: district(g, ME).owes!.to }; // дело — у того, кому должен
    case 'sign': case 'force': case 'move': case 'send': case 'meeting': {
      const { zone } = findCase(g, ME, move.kind === 'meeting' ? move.cases[0]! : move.case)!;
      return zone === null ? { seat: ME } : { zone };
    }
    default: return null;
  }
}

// Открыт вопрос о приказе, и он — не из совета: касание сейчас значит этот приказ, и знак сбил бы.
function strays(move: Move, asking: Asking | null): boolean {
  if (!asking || !['point', 'void', 'seize'].includes(asking.kind)) return false;
  if (move.kind !== 'play' || move.order !== (asking.kind === 'point' ? asking.order : asking.kind)) return true;
  return move.order === 'seize' && typeof asking.target === 'number' && asking.target !== move.target;
}

// Ответ на вопрос о приказе: сперва дело, потом согласие.
function orderTargets(g: Game, move: Play, chosen: Chosen): string[] {
  switch (move.order) {
    case 'backdate': return [];             // о нём не спрашивают
    case 'void': return ['voidGo', `void-${move.from ?? 'veto'}`];
    case 'seize': return ['seizeGo', `seizeAt-${move.target}`];
    default: {
      if (chosen.case === move.case && move.order !== 'candy') return [move.order === 'trip' ? `trip-to-${move.to}` : 'certifyGo'];
      const at = spotOf(g, move.case);
      return [`piece-${move.case}`, ...(samePlace(chosen.place, at) ? [`tab-${move.case}`] : []), placeKey(at)];
    }
  }
}

// Чего коснуться, чтобы сделать ход: по порядку, первое, что есть на экране. Зверя может
// закрывать соседняя папка или тесная зона — тогда сперва его место.
export function targets(g: Game, move: Move, chosen: Chosen, asking: Asking | null): string[] {
  if (strays(move, asking)) return [];
  if (move.kind === 'end') return asking?.kind === 'end' ? ['endAnyway'] : ['endTurn'];
  if (asking?.kind === 'end') return ['keepWorking'];
  const at = placeOf(g, move);
  if (!at) return [];
  const here = samePlace(chosen.place, at), beast = (id: number): string[] => [`piece-${id}`, ...(here ? [`tab-${id}`] : []), placeKey(at)];
  if (move.kind === 'meeting') {
    if (asking?.kind === 'gather' && here) {
      const { picked = [] } = asking, next = move.cases.find((id) => !picked.includes(id)) ?? picked.find((id) => !move.cases.includes(id));
      return next === undefined ? ['gatherGo'] : beast(next);
    }
    if (here && chosen.case === null) return ['go-meeting', `meeting-${'zone' in at ? at.zone + 1 : 0}`];
  } else if (move.kind === 'raid' || move.kind === 'folder' || move.kind === 'door' || move.kind === 'complaint') {
    const go = move.kind === 'raid' ? 'raid' : move.kind === 'complaint' ? 'complaint' : 'folder';
    if (here && chosen.case === null) return [`go-${go}`, go === 'raid' ? `raid-${(at as { zone: number }).zone}` : go];
  } else if (move.kind === 'sign' || move.kind === 'force' || move.kind === 'move' || move.kind === 'send') {
    if (chosen.case !== move.case) return chosen.case !== null && !here ? [`piece-${move.case}`, 'adviceLine'] : beast(move.case);
    if (move.kind === 'sign') return [`go-sign-${move.case}`, `piece-${move.case}`, `sign-${move.case}`];
    if (move.kind === 'force') return ['go-force', `force-${move.case}`];
    const { kind, to } = move;
    if (asking?.move && asking.move.kind === kind && asking.move.case === move.case && asking.move.to === to) return [move.kind === 'move' && move.note ? 'noteGo' : 'dealGo'];
    return [`go-${kind}-${to}`, `${kind}-${move.case}`];
  } else if (move.kind === 'repay' && here) {
    // Сперва участок того, кому обещано, — потом его зверь.
    return chosen.case === move.case ? [`go-repay-${move.case}`, `piece-${move.case}`, `repay-${move.case}`] : beast(move.case);
  } else if (move.kind === 'play') {
    if (asking && asking.kind !== 'deal' && asking.kind !== 'gather') return orderTargets(g, move, chosen);
    // «Конфеты» предлагают и среди условий переселения.
    if (move.order === 'candy' && asking?.move?.kind === 'move' && asking.move.case === move.case && asking.move.to === move.to) return ['candyGo'];
    const { open, secret } = handView(g, ME, ME), i = [...open, ...secret!].indexOf(move.order);
    if (here && chosen.case === null) return [`playOrder-${i}`, `order-${i}`];
  }
  // Зверь выбран: касание места — уже ход им, а не выбор места.
  return chosen.case === null ? [placeKey(at)] : here ? ['tabPlace'] : ['adviceLine'];
}

// Всё, о чём ход: нажимать не нужно, поэтому видно сразу и зверя, и соседа.
function goals(g: Game, move: Move): string[] {
  const one = caseOf(move), beasts = move.kind === 'meeting' ? move.cases : one === null ? [] : [one];
  const at = move.kind !== 'play' ? placeOf(g, move) : one !== null ? spotOf(g, one) : { seat: move.order === 'seize' ? move.target : ME };
  const marks = beasts.length ? beasts.map((id) => [`piece-${id}`, placeKey(at!)]) : at ? [[placeKey(at)]] : [];
  if ('to' in move) marks.push([placeKey({ seat: move.to })]);
  return marks.flatMap((ids) => onScreen(ids) ?? []);
}

// Следующий шаг словами — по тому, на чём стоит знак. Надпись — её же словами.
const SIGN_AGAIN = 'Коснитесь его ещё раз — это подпись.';
function stepWords(g: Game, { move, next }: Choice, chosen: Chosen, at: string | null): string {
  if (move.kind === 'end') return 'Закончите ход — кнопка внизу. Почему?';
  const to = 'to' in move ? chief(move.to, g) : '';
  const rows: readonly [RegExp, string][] = [
    ...(move.kind === 'play' ? [[/^order-/, `Коснитесь приказа в синей рамке: ${named(move.order)}.`], [/^playOrder-/, 'Осталась кнопка «Сыграть» ниже.'],
      [/^(certify|void|seize|candy)Go/, 'Осталось согласиться — кнопка ниже.'], [/^(trip-to|void|seizeAt)-/, 'Осталось выбрать ответ в синей рамке.'],
      [/^piece-|^tab-\d/, `Коснитесь зверя в синей рамке${'case' in move ? `: ${nameOf(g, move.case)}` : ''}.`]] as [RegExp, string][] : []),
    [/^go-repay-/, 'Коснитесь надписи «подпись по расписке» в синей рамке.'], [/^repay-/, 'Осталась кнопка «Подпись по расписке» ниже.'],
    [/^go-sign-/, 'Коснитесь надписи «подпись» в синей рамке.'], [/^sign-/, 'Осталась кнопка «Подписать» ниже.'],
    [/^piece-|^tab-\d/, 'case' in move && move.case === chosen.case ? SIGN_AGAIN : `Коснитесь зверя в синей рамке${'case' in move ? `: ${nameOf(g, move.case)}` : ''}.`],
    [/^place-|^tabPlace/, 'Коснитесь места в синей рамке.'],
    [/force/, 'Теперь — «выезд».'], [/meeting/, 'Теперь — «собрание».'], [/raid/, 'Теперь — «самовывоз».'],
    [/folder/, 'Теперь — «приписать».'], [/complaint/, 'Теперь — «кляуза».'],
    [/^(go-)?(move|send)-/, `Теперь — надпись в синей рамке, сосед ${to}.`],
    [/^dealGo/, 'Осталось согласиться — кнопка ниже.'], [/^noteGo/, 'Осталось согласиться — кнопка «Под расписку».'], [/^gatherGo/, 'Все выбраны — кнопка «Собрать» ниже.'],
  ];
  return (at && rows.find(([id]) => id.test(at))?.[1]) ?? `${whatWords(g, move, next)}. Показать совет`;
}
const HOW: Partial<Record<Move['kind'], string>> = {
  sign: 'Как: коснитесь зверя на карте, потом надписи «подпись».', force: 'Как: коснитесь зверя, потом надписи «выезд».',
  meeting: 'Как: коснитесь места, где они ждут, потом надписи «собрание».', raid: 'Как: коснитесь этой зоны, потом надписи «самовывоз».',
  move: 'Как: коснитесь зверя, потом надписи у этого соседа.', send: 'Как: коснитесь зверя, потом надписи у этого соседа.',
  folder: 'Как: коснитесь своей земли, потом надписи «приписать».', door: 'Как: коснитесь своей земли, потом надписи «приписать».',
  repay: 'Как: коснитесь участка соседа, его зверя, потом надписи «подпись по расписке».',
  play: 'Как: коснитесь своей земли, потом приказа и кнопки «Сыграть».',
  complaint: 'Как: коснитесь участка соседа, потом надписи «кляуза».', end: 'Как: кнопка внизу.',
};

// ── В окне ──

const answerButton = (g: Game, move: Move): string[] => {
  const audit = g.ask?.kind === 'auditSeal';
  switch (move.kind) {
    case 'risk': return [move.take ? 'takeRisk' : 'refuseRisk'];
    case 'seal': return [audit ? (move.use ? 'payAudit' : 'takeAudit') : move.use ? 'paySeal' : 'skipSeal'];
    case 'consent': return [move.answer === 'accept' ? 'acceptIt' : move.answer === 'fee' ? 'feeIt' : 'refuseIt'];
    case 'force': case 'meeting': case 'raid': return ['throw'];
    case 'folder': return ['toReport'];
    case 'door': return [move.folder ? 'toSafe' : 'toNothing'];
    case 'complaint': return [`${move.safe ? 'onSafe' : 'onReport'}-${move.target}`];
    case 'move': return [`${move.note ? 'note' : 'to'}-${move.to}`];
    case 'send': return [`to-${move.to}`];
    case 'play': return move.order === 'candy' ? [`candy-${move.to}`] : [];
    // Правило раскрыто — «Взять» под ним, иначе — сама карта на Доске.
    case 'take': return move.place === null ? ['takeBlind'] : [`takeIt-${move.place}`, `take-${move.place}`];
    default: return [];
  }
};

// Окно этого же хода: приписать — одно на отчёт и сейф, договор — на всех соседей.
function fits(move: Move, w: Opened): boolean {
  const paper = (kind: string) => kind === 'folder' || kind === 'door';
  if (paper(move.kind) && paper(w.kind)) return true;
  if (move.kind === 'play') return move.order === 'candy' && w.kind === 'move' && move.case === w.case; // третьим условием
  if (move.kind !== w.kind) return false;
  if (move.kind === 'meeting') return !w.cases!.length || w.cases!.length === move.cases.length && w.cases!.every((id) => move.cases.includes(id));
  if (move.kind === 'raid') return move.zone === w.zone;
  if (move.kind === 'complaint') return w.target === undefined || w.target === move.target;
  return 'case' in move && move.case === w.case;
}

const RESULTS: readonly string[] = ['outcome', 'check'];
const MOVES: readonly string[] = ['stakes', 'folder', 'complaint', 'move', 'send'];

const onScreen = (ids: readonly string[]): string | null => ids.find((id) => document.getElementById(id) !== null) ?? null;
const small = (words: string | null): HTMLElement[] => (words ? [el('p', 'small', words)] : []);
const titled = (what: string, ...aside: HTMLElement[]): HTMLElement => el('p', 'advice-what', ...aside, el('span', 'advice-who', 'Советчик'), ' ', el('b', '', what));

interface Known { g: Game; is: Advice }

// memory — выбор игрока; нет её — поле без советчика. game — партия сейчас: окно броска
// открывается раньше, чем поле под ним перерисуют.
export function adviser(memory: AdviceMemory | null, game: () => Game, does: AdviserDoes): Adviser {
  let known: Known | null = null; // ответ на вопрос мне: на экране и в деле — один
  let advice: Known | null = null;          // …если это мой ход
  let trial: { g: Game; choice: Choice } | null = null; // выбрали попробовать — знак на ней
  let chosen: Chosen = { place: null, case: null }, asking: Asking | null = null;
  let opened: Opened | null = null, buttons: readonly string[] = [];
  let step: HTMLElement | null = null;      // слова строки: известны, когда лист уже встал
  let marked: HTMLElement[] = [];           // на чём знак сейчас: в открытой руке он переходит без перерисовки
  const on = (): boolean => does.watching() || (memory?.on() ?? false);
  const active = (is: Advice): Choice => trial?.choice ?? is;
  const target = (g: Game, is: Advice): string | null => onScreen(targets(g, active(is).move, chosen, asking));

  // Совет считается один раз на вопрос.
  function answer(g: Game): Advice {
    if (known?.g !== g) known = { g, is: advise(g, memory!.tried())! };
    return known.is;
  }
  // Совет на этот ход; null — советчик выключен или ход не мой.
  function find(g: Game): Known | null {
    if (trial?.g !== g || does.watching()) trial = null;
    return advice = on() && isMyTurn(g) ? { g, is: answer(g) } : null;
  }

  // Смотрят — без кнопок и «попробуйте»: что он сделает, почему и к чему ведёт.
  function plan(g: Game, is: Advice): HTMLElement {
    const text = adviceText(g, is), node = el('div', 'advice', titled(hisWords(text.what)), el('p', '', hisWords(text.why)), ...(text.goal ? [el('p', '', text.goal)] : []));
    node.id = 'advice';
    return node;
  }
  const watchOn = (): HTMLElement[] => (does.watch ? [button('watchOn', 'Смотреть', 'plain advice-on', does.watch)] : []);

  function full(g: Game, is: Advice): HTMLElement {
    const text = adviceText(g, is), choice = active(is), trying = choice !== is;
    const swap = (id: string, label: string, next: Choice | null) =>
      button(id, label, 'plain advice-swap', () => { trial = next && { g, choice: next }; does.redraw(); });
    const node = el('div', 'advice',
      titled(trying ? `Проба: ${whatWords(g, choice.move, choice.next)}` : text.what, ...watchOn()), // на телефоне низ листа не виден
      el('p', '', trying ? whyWords(g, choice) : text.why),
      ...small(HOW[choice.move.kind] ?? null),
      ...(trying ? [swap('adviceBack', `Вернуться к совету. ${text.what}`, null)]
        : [...(text.goal ? [el('p', '', text.goal)] : []),
          ...(is.untried ? [swap('untried', text.untried!, is.untried)] : []),
          ...small(text.instead)]),
      ...(legalMoves(g).length > 1 ? [el('p', 'small', 'Это хороший ход, но не единственный: решаете вы.')] : []),
      el('div', 'advice-foot',
        button('adviceMore', 'Подробнее', 'plain', () => does.rules(trying ? 'actions' : text.rules)),
        button('adviserOff', 'Без советчика', 'plain', () => { memory!.choose(false); trial = null; does.redraw(); })));
    node.id = 'advice';
    return node;
  }

  return {
    on,
    about(g, { case: id }) {
      const move = find(g) && active(advice!.is).move;
      return move !== null && move.kind !== 'play' && 'case' in move && move.case === id; // приказ — с руки, а не со зверя
    },
    frame(g, picked, question) {
      [chosen, asking, step] = [picked, question, null];
      find(g);
    },
    card() {
      if (advice) return [(does.watching() ? plan : full)(advice.g, advice.is)];
      return memory && !on() && isMyTurn(game())
        ? [el('div', 'advice-foot', button('adviserOn', 'Позвать советчика', 'plain advice-on', () => { memory.choose(true); does.redraw(); }), ...watchOn())] : [];
    },
    line() {
      if (!advice || strays(active(advice.is).move, asking)) return [];
      const node = button('adviceLine', '', 'advice-line', does.back);
      step = el('span', '');
      node.append(el('span', 'advice-who', 'Советчик'), ' ', step);
      return [node];
    },
    settle() {
      if (!step || !advice) return;
      const { g, is } = advice;
      step.textContent = does.watching() ? `${hisWords(whatWords(g, is.move, is.next))}. Вернуться к ходу` : stepWords(g, active(is), chosen, target(g, is));
    },
    point: () => {
      const ids = !advice ? [] : does.watching() ? (chosen.place ? [] : goals(advice.g, advice.is.move)) : [target(advice.g, advice.is)];
      for (const node of marked) node.classList.remove(MARK);
      marked = ids.flatMap((id) => (id ? [document.getElementById(id)!] : []));
      for (const node of marked) node.classList.add(MARK);
      return ids[0] ?? null;
    },
    opening(what) { opened = what; },
    inWindow(name) {
      buttons = [];
      if (!on()) return [];
      const g = game(), put = (...children: HTMLElement[]) => {
        const node = el('div', 'advice', ...children);
        node.id = 'windowAdvice';
        return [node];
      };
      if (RESULTS.includes(name)) {
        const said = rollReason(g, ME);
        return said ? put(titled(said.what), el('p', '', said.why)) : [];
      }
      if (ANSWERS.includes(name)) {
        const is = answer(g), text = adviceText(g, is);
        buttons = answerButton(g, is.move);
        const say = does.watching() ? hisWords : String;
        return put(titled(say(text.what)), el('p', '', say(text.why)));
      }
      if (!MOVES.includes(name) || !advice || !opened) return [];
      const { is } = advice, same = [active(is), is, ...(is.untried ? [is.untried] : [])].find(({ move }) => fits(move, opened!));
      if (!same) return put(titled('Можно и так'), el('p', '', `Совет был другой. ${whatWords(g, is.move, is.next)}.`));
      const { move } = same;
      buttons = move.kind === 'meeting' && !opened.cases!.length ? move.cases.map((id) => `pick-${id}`) : answerButton(g, move);
      return put(titled(whatWords(g, move, same.next)),el('p', '', whyWords(g, same)));
    },
    markWindow(sheet) {
      const all = buttons.flatMap((id) => within(sheet, id) ?? []);
      const found = sheet.dataset.step === 'take' ? all.slice(0, 1) : all; // шаги к одному ответу, а не выбор дел
      for (const node of found) node.classList.add(MARK);
      return found[0] ?? null;
    },
    move: () => answer(game()).move,
    note(added) { memory?.note(deedsIn(added, ME)); },
  };
}
