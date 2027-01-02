// Поле. Рисуется заново от состояния партии после каждого хода; ходы — у правил,
// чужой сейф — только через safeView. Ходят касанием карты (aims.ts), лист под ней —
// запасной путь. Что случилось, карта показывает движением: оно ничего не ждёт от партии,
// а окна и боты ждут его. Ходы ботов идут сами, по одному, с паузой; «Дальше» — сразу до
// хода человека или до карты нового квартала. Наблюдение (watch.ts) берёт партию на себя
// целиком: и мой ход, и ответы в окнах, и соседей — по шагу за раз.
// В комнате (party.link) ход — просьба серверу: пока он не ответил, кнопки закрыты, а чужие ходы
// приходят сами и показываются по одному.

import type { OrderKind } from '../data/orders.ts';
import { RISK_TEXTS } from '../data/risk.ts';
import type { AdviceMemory } from '../advice.ts';
import type { Hints } from '../hints.ts';
import type { TipsMemory } from '../tips.ts';
import {
  answerHere, cardWaits, decided, GUESTS, ME, isMyTurn, myAuditAsk, myConsentAsk, myRiskAsk, mySafeAsk, mySealAsk, myTakeAsk, playOn, playToMe, waitsForMe,
  type After, type Party,
} from '../party.ts';
import type { RoomMove } from '../room/protocol.ts';
import { extraFee, legalMoves, VETOED, whyNot, whyNotSpecial } from '../rules/moves.ts';
import { isFavour, whyNotOrder, type Play } from '../rules/orders.ts';
import { district, findCase, workplaces } from '../rules/state.ts';
import type { Bet, Case, Game, Move } from '../rules/types.ts';
import { adviser } from './adviser.ts';
import { aims, pillsOf, STATION, type Aim, type Aims, type Chosen, type Pointing } from './aims.ts';
import type { Gone } from './case.ts';
import { checkWindow } from './check.ts';
import { DEAL_TEXTS, dealMove, dealWindow, type Deal, type Done } from './deal.ts';
import { debt, debtLine, endQuestion, penaltyOf, promised, suitWords, vetoReason, type Penalty } from './debt.ts';
import { button, el, fill, within } from './dom.ts';
import { eventWindow } from './event.ts';
import { hintGuide } from './hints.ts';
import { tipWords } from './map-words.ts';
import { artOf, board, casesAt, samePlace } from './map/board.ts';
import { eventPicture, type ActIcon } from './map/pictures.ts';
import { lastTurn, story, type PlaceId } from './map/story.ts';
import { conditions, moveTerms, planBonus, refusedWords, tripOffers, tripWords, wayMeans, whyNotCase, whyNotFavour, type Offer, type Way } from './offers.ts';
import { cardOf, certificate, closedByOrder, extraWords, named, NOTHING_TO_VOID, playedWords, sealRoom, seizeOffers, specialsLine, voidOffers, whyNotCertified } from './order-words.ts';
import { takeWindow } from './orders.ts';
import { toMove, total, type Outcome } from './outcome.ts';
import { news, panel, type Act, type Asked } from './panel.ts';
import { papers } from './papers.ts';
import { penaltyWindow } from './penalty.ts';
import { protocol } from './protocol.ts';
import { quarterCard, traces } from './quarter.ts';
import { riskWindow } from './risk.ts';
import { ANSWERS, sheetWindow } from './sheet.ts';
import { mapTips } from './tips.ts';
import { watchBar, type WatchView } from './watch.ts';
import { byGender, caseText, chief, departure, isAutomat, place, plural, signed } from './words.ts';

const PAUSE_MS = 1400;                      // между ходами ботов
const AFTER_MS = 800;                       // …когда ход показали движением
// Обманули меня — об этом говорит одна строка, окна нет: следующий сосед ждёт, пока её прочтут.
export const SUIT_READ = { look: 1500, letter: 45 };
// «Закончить ход» встаёт на место «Дальше»: второе быстрое нажатие не должно съесть ход.
const GUARD_MS = 500;
// Второе касание того же места подряд — палец дрогнул: ответ на первое ещё не прочитан.
const TWICE_MS = 400;
const planWords = (gain: number): string => (gain ? `Личный план выполнен: ${signed(gain)}. ` : '');

// Что изменил последний ход: каких дел больше нет, сколько это дало (и сколько из этого —
// личный план) и что сказать внизу.
interface Last { cases: readonly number[]; points: number; plan: number; words: string }

// Вопрос на самом поле, без окна: закончить ли ход, отдать ли печать, кого на собрание.
type Question = { kind: 'end' } | { kind: 'deal'; deal: Deal; id: number; offer: Offer } | { kind: 'gather'; place: PlaceId; picked: readonly number[] } | OrderQuestion;
// …и о приказе: к какому делу его приложить (выбранное — на карте), что снять, у кого изъять
// (target — участок уже назван).
type OrderQuestion = { kind: 'point'; order: Pointing } | { kind: 'void' } | { kind: 'seize'; target: number | null };

export interface FieldDoes {
  moved(): void;                            // партия изменилась — пора записать
  title(): void;
  protocol(): void;
  rules(section?: string): void;            // section — раздел, который раскрыть
  report(): void;
  ask(close: () => void): void;             // открылся вопрос; close — его закрыл «Назад»
  answered(): void;                         // вопрос закрыло нажатие на поле
}

// Каким поле оставили, уходя в «Правила» или протокол: что выбрано и докуда долистали.
// Наблюдение после перезагрузки стоит. left — поле убирают с экрана.
export interface View extends WatchView { game: Game | null; chosen: Chosen; top: number | null; left: (() => void) | null }
export const newView = (): View => ({ game: null, chosen: { place: null, case: null }, top: null, paused: true, pace: 0, fresh: true, left: null });

// hints, advice и tips — память о подсказках, о советчике и о подсказках под мышью; нет её — поле без них.
export function gameScreen(party: Party, does: FieldDoes, hints: Hints | null = null, view: View = newView(), advice: AdviceMemory | null = null, tips: TipsMemory | null = null): HTMLElement {
  const same = view.game === party.game;    // с тех пор никто не ходил
  let top = same ? view.top : null;
  const line = el('p', 'turn-line');        // не пересоздаётся: замену читалка не объявит
  line.id = 'turnLine';
  line.setAttribute('role', 'status');
  const buttons = el('div', 'bar-buttons');
  const hud = el('div', 'hud'), sheetBox = el('div', 'panel'), journal = el('div', 'journal');
  sheetBox.id = 'panel';
  // Выбирают дело для приказа — тесную зону касание тоже только открывает, а вопрос остаётся.
  const map = board({ pick: touch, open: (at) => (pointing() ? touch(at, null) : pick(at, null)), press, card: reread, top: () => top, laid: () => { top = null; reveal(); cue(); point(); sheet.placed(); } });
  sheetBox.addEventListener('scroll', cue, true); // листают не сам лист, а его середину
  map.node.addEventListener('scroll', () => { view.top = map.node.scrollTop; });
  const row = el('div', 'turn-row', line, buttons);
  const { link } = party;
  const screen = el('section', 'field', hud, map.node, sheetBox, journal, el('div', 'bar', row));
  const watch = watchBar(screen, party, view, advice !== null && !link, { step: takeStep, self: playMyself, changed: () => bar(party.game), look: () => { if (chosen.place) pick(null, null); } });
  screen.append(watch.node);
  view.left = quit;
  let pressing = false;                     // кнопку окна нажимает советчик, а не человек
  // Подсказки слушают раньше: касание, доигравшее движение, не закроет ту, что ждала его конца.
  const guide = hintGuide(screen, hints);
  const names = mapTips(screen, tips, (key) => tipWords(party.game, key, targets ? pillsOf(targets) : [], targets?.owes ?? null, pointing()), map.busy);
  const helper = adviser(advice, () => party.game, { back: () => pick(null, null), redraw: () => { answered(); chosen = { place: null, case: null }; render(); }, rules: does.rules,
    watching: watch.on, watch: link ? null : startWatching });
  // Касание доигрывает движение. Если его ждало окно — оно уже открылось, и касание — не ему.
  // Полоса наблюдения — сама по себе, а в вопросе, на который отвечает советчик, нажимает он.
  screen.addEventListener('click', (e) => {
    if (watch.node.contains(e.target as Node | null)) return;
    if (locked() && !hud.contains(e.target as Node | null)) return e.stopPropagation();
    if (!pressing && Date.now() - switchedAt < GUARD_MS) return e.stopPropagation();
    if (watch.on() && !pressing && ANSWERS.includes(sheet.step() ?? '')) return e.stopPropagation();
    if (!map.busy()) return;
    map.finish();
    if (sheet.shade.parentNode) e.stopPropagation();
  }, true);
  let chosen: Chosen = same ? view.chosen : { place: null, case: null };
  const gone = new Map<number, { was: Case; left: Gone; place: PlaceId }>(); // закрытые в этом ходу
  let last: Last | null = null;
  let staked = party.game;                  // партия на начало хода: кого закрыл бросок
  let question: Question | null = null;
  let targets: Aims | null = null;          // что светится сейчас
  let refused: { place: PlaceId; why: string } | null = null; // коснулись места, куда нельзя
  let pointed: number | null = null;        // участок соперника, на который навели с выбранным зверем
  let showing: { actor: number | null } | null = null; // едет чужой ход: строка — о нём, а не об итоге
  let shown = party.game;                   // что карта уже показала
  let skipping = false;                     // «Дальше»: движением — только последний ход
  let mover = '';                           // кто сходил последним и что это ему дало
  let wronged = '';                         // чем кончился иск, о котором говорит строка, а не окно
  let taken = '';                           // какой приказ взят, если строка занята иском: до первого хода
  let penalty: Penalty | null = null;       // слова не сдержал я: «Взыскание» ждёт прочтения, партия — тоже
  let stirred = false;                      // последний ход показали движением
  let still: (() => void)[] = [];           // ждёт конца движения
  let away = false;                         // с поля ушли
  let reading = false;                      // смотрят, что сделал сосед: мой ход или вопрос — следом
  let heard = written();                    // сколько знаков протокола уже показали; поле бывает и посреди партии
  let switchedAt = watch.on() ? Date.now() : -Infinity; // кто ходит, сменилось: второе касание — ещё о прежнем
  let cameAt = -Infinity, saidAt = -Infinity, askedAt = -Infinity;
  let opener = '';                          // кнопка, открывшая окно
  let replied = '';                         // чем кончился ответ соседу
  let rereading = false;                    // карту перечитывают: боты ждут
  let timer = 0;                            // пауза перед ходом бота
  // Комната: ответ ушёл, и ждём сервера; first — с него и началось ожидание then.
  let sent: { first: boolean } | null = null;
  let then: (() => void) | null = null;     // что сделать, когда ход сделан и сосед на него ответил
  let stillAt = -Infinity;                  // когда показали последнее, что пришло
  const sheet = sheetWindow(screen, does, guide.inWindow, helper, { node: watch.node, on: watch.on, shown: follow });
  const event = eventWindow(party, sheet, { closed: cardClosed, title: does.title });
  const risk = riskWindow(screen, party, sheet, { go: answer, closed: riskClosed, decided: riskDecided, title: does.title });
  const deal = dealWindow(party, sheet, { go: answer, closed: dealClosed, title: does.title, replied: (words) => { arrive(words); wait(); } });
  const order = takeWindow(party, sheet, { go: answer, taken: orderTaken, title: does.title, advised: () => (watch.on() ? helper.move() : null) });
  const check = checkWindow(screen, party, sheet, { go: answer, closed: checkClosed, title: does.title, replied: (words) => { arrive(words); wait(); } });

  // ── Ходы ──

  function become(next: Game): void {
    const before = party.game, watching = watch.on();
    party.game = next;
    taken = '';
    if (!link && waitsForMe(before)) party.decisions = decided(party, watching ? 'adviser' : 'own');
    if (watching) view.fresh = false;
    does.moved();
    // Сделал советчик — игрок этого ещё не пробовал.
    if (!watching) helper.note(next.log.slice(before.log.length));
  }

  // ── Комната ──

  const locked = (): boolean => link !== undefined && !party.game.result && (sent !== null || !link.ready());
  const lock = (): void => { screen.classList.toggle('locked', locked()); };

  // Мой ответ на вопрос партии: на одном телефоне он сделан сразу, в комнате — когда сервер скажет.
  function answer(move: RoomMove, after: After, done: () => void): void {
    if (!link) {
      become(answerHere(party, move as Move, after));
      return done();
    }
    if (locked()) return;
    sent = { first: then === null };
    then ??= done;                          // печать отдают посреди просьбы: ждёт по-прежнему она
    lock();
    link.send(move);
  }

  // Ход сделан, но его решает ещё сосед: принять ли зверя, дать ли печать, отбиваться ли от проверки.
  const unsettled = ({ ask }: Game): boolean =>
    (ask?.kind === 'consent' ? ask.from === ME || ask.from === ask.seat : ask?.kind === 'auditSeal' && ask.by === ME && ask.seat !== ME);

  function came(): void {
    if (away) return;
    if (!link!.has()) {                     // ответ не принят: вопрос прежний, окно — тоже
      if (sent?.first) then = null;
      sent = null;
      return lock();
    }
    if (sent || then) return pull();
    // Спрашивали меня, а партия пошла дальше: ответил бот. Окно и вопрос — о прошлом.
    if (waitsForMe(party.game)) {
      penalty = null;
      rereading = false;
      if (sheet.step()) sheet.close();
      answered();
      return pull();
    }
    wait();
  }

  function pull(all = false): void {
    const next = link!.take(all), { chosen: kept } = { chosen };
    if (!next) return;
    sent = null;
    lock();
    skipping = all;
    become(next);
    if (sheet.step() === 'pay') sheet.close(); // ответ о печати принят, а дальше — то, что ждало за ним
    if (then && unsettled(next)) {
      if (sheet.step()) sheet.close();
      answered();
      render();
      return whenStill(resume);             // спрашивают меня же: сосед просит печать
    }
    const done = then;
    then = null;
    if (done) done();
    else {
      // Чужой ход — не повод закрывать то, что я рассматриваю.
      const mine = waitsForMe(next), there = kept.case === null || kept.place !== null && casesAt(next, kept.place).some((c) => c.id === kept.case);
      arrive('', mine ? { place: null, case: null } : there ? kept : { place: kept.place, case: null });
    }
    wait();
  }

  const people = (): void => whenStill(() => { if (!away) render(); });

  // Поле стоит: подсказка — у своей цели, знак советчика — у своей.
  function point(): void {
    guide.point();
    map.advise(reading ? null : helper.point());
  }

  // Свой приказ раскрыли или свернули: знак — на новой кнопке, и её видно на самом низком листе.
  function handShown(): void {
    helper.settle();
    whenStill(() => {
      const id = helper.point();
      map.advise(id);
      if (id) document.getElementById(id)?.scrollIntoView?.({ block: 'nearest' });
    });
  }

  function ask(next: Question): void {
    if (!question) does.ask(() => { question = refused = null; render(); });
    question = next;
    render();
  }

  function answered(): void {
    if (!question) return;
    question = null;
    does.answered();
  }

  // Экран убирают: ни часов, ни движения, ни того, что ждало его конца.
  function quit(): void {
    watch.stop();
    window.clearTimeout(timer);
    away = true;
    still = [];
    link?.listen(null);
    map.finish();
  }

  function whenStill(run: () => void): void {
    if (away) return;
    if (map.busy()) still.push(run);
    else run();
  }

  function sign(id: number): void {
    const before = party.game;
    answer({ kind: 'sign', case: id }, 'stop', () => {
      const { points, closed } = result(before, [id]);
      if (closed) leave(before, id, 'left', points, undefined, departure(party.game, id));
      answered();
      render();
    });
  }

  // Обещанная подпись: дело — соседа, и всё, что она даёт, — тоже ему.
  function repay(id: number): void {
    const before = party.game, { to } = district(before, ME).owes!;
    answer({ kind: 'repay', case: id }, 'stop', () => {
      const gain = district(party.game, to).points - district(before, to).points;
      result(before, [], `Подпись по расписке поставлена. ${gain ? `Дело закрыто: ${chief(to, before)} ${signed(gain)}. ` : ''}`);
      answered();
      render();
    });
  }

  // ── Приказы ──

  // «Сыграть»: «Задним числом» — сразу, остальным сперва скажут, к чему их приложить.
  function startOrder(kind: OrderKind): void {
    if (kind === 'backdate') return go(() => playOrder({ kind: 'play', order: 'backdate' }))();
    chosen = { place: { seat: ME }, case: null };
    askOrder(kind === 'void' ? { kind } : kind === 'seize' ? { kind, target: null } : { kind: 'point', order: kind });
  }
  // Какому приказу сейчас указывают дело.
  const pointing = (): Pointing | null => (question?.kind === 'point' ? question.order : null);

  function askOrder(next: OrderQuestion): void {
    opener = '';
    last = refused = pointed = null;
    ask(next);
    document.getElementById('askedTitle')?.focus({ preventScroll: true });
  }

  // Дело для приказа; нельзя — причина, и выбор прежний не держится. «Конфетами» дальше просят в
  // окне переселения: там все условия рядом.
  function pointAt(order: Pointing, at: PlaceId, id: number): void {
    const g = party.game, spot = findCase(g, ME, id);
    const why = order === 'certificate' ? whyNotCertified(g, id) : spot ? whyNotCase(g, order, spot.case) : 'просят о своём деле или из зоны';
    refused = why ? { place: at, why } : null;
    chosen = { place: at, case: why ? null : id };
    if (!why && order === 'candy') return go(() => openDeal('move', id))();
    render();
  }

  // Просьбу сосед-бот решает сразу; отказал — приказ остался на руке, и сказано об этом.
  function playOrder(move: Play): void {
    const before = party.game;
    answer(move, isFavour(move) ? 'reply' : 'stop', () => {
      const added = party.game.log.slice(before.log.length), closed = closedByOrder(added)?.case.id;
      const { points, plan } = result(before, closed === undefined ? [] : [closed]);
      last = { ...last!, words: `${playedWords(party.game, added, points)}${planWords(plan)}` };
      if (closed !== undefined) leave(before, closed, 'left', points, undefined, departure(party.game, closed));
      // «Справка» и подпись соседа — у дела, на которое легли; остальное видно на своём участке.
      if (move.order !== 'certificate' && move.order !== 'trip') chosen = { place: { seat: ME }, case: null };
      answered();
      render();
    });
  }

  // Что дал мне ход без кубика — из журнала.
  function result(before: Game, cases: readonly number[], words = ''): { points: number; plan: number; closed: boolean } {
    const added = party.game.log.slice(before.log.length);
    const mine = added.flatMap((e) => (e.kind === 'points' && e.seat === ME ? [e] : []));
    const sum = (list: typeof mine) => list.reduce((all, e) => all + e.amount, 0);
    const points = sum(mine), plan = sum(mine.filter((e) => e.why === 'plan'));
    last = { cases, points, plan, words: `${words}${planWords(plan)}` };
    return { points, plan, closed: added.some((e) => e.kind === 'closed' && e.seat === ME) };
  }

  // Был на карте — место и карту дела помнит она.
  function leave(before: Game, id: number, how: Gone['how'], points = 0, to?: string, words?: string): void {
    const spot = findCase(before, ME, id);
    if (spot) gone.set(id, { was: spot.case, left: { how, points, to, words, height: 0 }, place: spot.zone === null ? { seat: ME } : { zone: spot.zone } });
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

  // Приказ взят — с него мой ход и начался: дела хода открыты только теперь.
  // Соседа, который не сдержал слово прямо перед моим ходом, заслонило окно: строка — о нём, а что
  // взято, сказано первым на листе. В наблюдении о нём уже прочли.
  function orderTaken(words: string): void {
    const suit = watch.on() ? '' : wronged;
    taken = suit && words.trim();
    last = { cases: [], points: 0, plan: 0, words: suit || words };
    arrive();
    focusField();
    wait();
  }

  function cardClosed(): void {
    rereading = false;
    if (cardWaits(party)) {
      party.read = party.game.quarter;
      does.moved();
      arrive();
      focusField();
    } else windowClosed();
    wait();
  }

  function dealClosed(done: Done | null): void {
    const no = done && refusedWords(party.game.log.slice(done.before.log.length));
    if (no) result(done.before, [], no);
    else if (done) {
      const { contracts } = district(party.game, ME);
      const { points, closed } = result(done.before, [done.case], done.deal === 'move' ? `Договор № ${contracts} заключён. ` : 'Дело переслано. ');
      leave(done.before, done.case, closed ? 'left' : 'sent', points, place(done.to, party.game));
      // Условий было два — сказано, сколько вышло: столько же, сколько стояло на кнопке.
      if (closed && party.game.rules.options.notes) last = { ...last!, words: `Договор № ${contracts} заключён: ${signed(points)}${last!.plan ? ' вместе с личным планом' : ''}. ` };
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
    if (link) wait();                       // пока было открыто окно, соседи могли уйти вперёд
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
    const owed = endQuestion(party.game);
    if (!sure && (owed || canSign(party.game))) {
      askedAt = Date.now();
      return ask({ kind: 'end' });
    }
    // Не сдержать слово можно только нарочно: второе быстрое нажатие — ещё не ответ.
    if (sure && owed && Date.now() - askedAt < GUARD_MS) return;
    finishTurn();
  }

  function finishTurn(): void {
    const before = party.game;
    answered();
    last = null;
    opener = '';
    answer({ kind: 'end' }, 'quarter', () => {
      penalty = penaltyOf(before, party.game);
      arrive();                             // вдвоём свой ход бывает и два раза подряд
      wait();
    });
  }

  function penaltyRead(): void {
    penalty = null;
    windowClosed();
    resume();                               // карта нового квартала ждала за этим окном
    wait();
  }

  // ── Наблюдение ──

  function written(): number {
    return protocol(party.game).reduce((sum, { title, lines }) => sum + title.length + lines.join('').length, 0);
  }

  // Показали новое — столько-то на него и смотреть: окно, совет или то, что сделал сосед.
  // Кубик ещё катится — итог покажут без нас. Поле бывает ещё не на странице.
  function follow(): void {
    const open = sheet.step(), all = written(), fresh = all - heard;
    if (!open) heard = all;                 // и пока играет сам: смотреть начнут не с начала года
    if (!watch.on()) return watch.follow(null, '', true);
    const said = open ? within(sheet.shade, 'windowAdvice') : within(sheetBox, 'advice');
    const words = open ? sheet.shade : said, letters = words ? words.textContent!.length : Math.max(line.textContent!.length, fresh);
    watch.follow(open === 'roll' ? null : letters, said ? [...said.children].map((part) => part.textContent).join('. ') : '', !open);
  }

  // Следующий шаг партии: ответить в окне, закрыть его, сходить за меня или за соседа.
  function takeStep(): void {
    if (map.busy()) return map.finish();
    if (sheet.step()) {
      pressing = true;
      sheet.press();
      pressing = false;
    } else if (chosen.place) pick(null, null); // смотрели другое — сперва показать ход
    else if (reading) {                     // о соседе прочли — теперь мой ход или вопрос ко мне
      reading = false;
      render();
      resume();
    }
    else if (cardWaits(party) || waitsForMe(party.game) && !isMyTurn(party.game)) resume();
    else if (isMyTurn(party.game)) perform(helper.move());
    else next();
  }

  // Ход, который показан советом: окна «что на кону» и «кому» он уже заменил.
  function perform(move: Move): void {
    opener = '';
    last = null;
    refused = pointed = null;
    switch (move.kind) {
      case 'sign': return sign(move.case);
      case 'move': return make('move', move.case, move.to, move.note ? 'note' : 'usual');
      case 'send': return make('send', move.case, move.to);
      case 'repay': return repay(move.case);
      case 'force': return risk.roll({ for: 'force', case: move.case });
      case 'meeting': return risk.roll({ for: 'meeting', cases: move.cases });
      case 'raid': return risk.roll({ for: 'raid', zone: move.zone });
      case 'folder': case 'door': case 'complaint': return check.make(move);
      case 'play': return move.order === 'candy' ? make('move', move.case, move.to, 'candy') : playOrder(move);
      case 'end': return finishTurn();
    }
  }

  function startWatching(): void {
    watch.start();
    does.moved();
    window.clearTimeout(timer);
    switchedAt = Date.now();
    pick(null, null);
  }

  // Ход, который уже идёт, доиграет сам; вопрос, который ждал советчика, ждёт теперь меня.
  function playMyself(): void {
    watch.end();
    does.moved();
    cameAt = switchedAt = Date.now();       // «Закончить ход» и «Дальше» встают туда, где палец
    const waiting = reading;
    reading = false;
    render();
    if (waiting || ANSWERS.includes(sheet.step() ?? '')) resume();
    wait();
  }

  // Боты ждут и моего ответа, и пока я читаю карту квартала. В наблюдении часы одни — его.
  // В комнате — ещё и пока открыто окно: соседи ходят, не дожидаясь меня, а показ подождёт.
  const paused = (): boolean => (link !== undefined && (!link.has() || sent !== null || sheet.step() !== null)) || watch.on() || rereading || penalty !== null || unread() || waitsForMe(party.game) || party.game.result !== null;

  // Карта квартала ждёт, пока её прочтут. В комнате соседи ещё отвечают на неё сами — итог покажут, когда
  // ответят все.
  const unread = (): boolean => cardWaits(party) && !(link && party.game.ask && !party.game.turn && !waitsForMe(party.game));

  function wait(): void {
    window.clearTimeout(timer);
    if (paused()) return;
    whenStill(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (screen.isConnected && !paused()) next(); // экран сменился — эта пауза больше ничья
      }, Math.max(0, (wronged ? SUIT_READ.look + SUIT_READ.letter * wronged.length : stirred ? AFTER_MS : PAUSE_MS) - (link ? Date.now() - stillAt : 0)));
    });
  }

  // Ход соседа.
  function next(): void {
    last = null;
    if (link) return pull();
    become(playOn(party.game, party.styles));
    // Дальше — моя очередь: сперва дать прочесть, что сделал сосед.
    reading = watch.on() && !party.game.result && (waitsForMe(party.game) || cardWaits(party));
    arrive();
    wait();
  }

  function arrive(words = '', look: Chosen = { place: null, case: null }): void {
    if (isMyTurn(party.game)) cameAt = Date.now();
    replied = words;
    gone.clear();
    chosen = look;
    staked = party.game;
    render();
    if (!reading) whenStill(resume);
  }

  // Партия остановилась на вопросе к человеку или на новой карте — окно открывается само.
  function resume(): void {
    if (penalty) return penaltyWindow(sheet, penalty, penaltyRead);
    risk.resume();
    deal.resume();
    check.resume();
    // Приказ берут, зная карту квартала: она — раньше.
    if (unread() && (isMyTurn(party.game) || myTakeAsk(party.game) || !waitsForMe(party.game))) event.open();
    else order.resume();
  }

  // ── Что можно сделать с выбранным ──

  // Окно хода, и советчику — чьё оно.
  const openBet = (bet: Bet, choice: readonly Case[] = []): void => {
    helper.opening(bet.for === 'force' ? { kind: 'force', case: bet.case } : bet.for === 'raid' ? { kind: 'raid', zone: bet.zone } : { kind: 'meeting', cases: bet.cases });
    risk.open(bet, choice);
  };
  const openDeal = (kind: Deal, id: number): void => { helper.opening({ kind, case: id }); deal.open(kind, id); };
  const openPaper = (kind: 'folder' | 'complaint', seat?: number): void => { helper.opening({ kind, target: seat }); check[kind](seat); };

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
      return special(`${kind}-${c.id}`, kind, DEAL_TEXTS[kind].button, no, () => openDeal(kind, c.id), no === VETOED);
    };
    return [{ id: `sign-${c.id}`, icon: 'sign', label: 'Подписать', main: true, why, run: () => sign(c.id) },
      special(`force-${c.id}`, 'force', RISK_TEXTS.force.button, vetoReason(g, whyNot(g, { kind: 'force', case: c.id })), () => openBet({ for: 'force', case: c.id })),
      dealt('move'), ...('zone' in at ? [dealt('send')] : []),
      ...(holds(g, 'trip') ? [{ id: `trip-${c.id}`, icon: { order: 'trip' }, label: cardOf('trip').title, why: whyNotCase(g, 'trip', c), run: () => askOrder({ kind: 'point', order: 'trip' }) } as const] : [])];
  }
  const holds = (g: Game, order: OrderKind): boolean => district(g, ME).hand.some((held) => held.order === order);

  function placeActs(g: Game, at: PlaceId): Act[] {
    const { meetingCases, meetingMaxThickness } = g.rules.numbers, turn = g.turn!;
    const paper = (id: 'folder' | 'complaint', label: string) => special(id, id, label, whyNotSpecial(g, turn, id), () => openPaper(id));
    if ('seat' in at && at.seat !== ME) {
      const { seat } = at;
      return isAutomat(seat, g.players) ? [] : [paper('complaint', 'Кляуза'),
        ...(holds(g, 'seize') ? [{ id: `seize-${seat}`, icon: { order: 'seize' }, label: 'Изъять', why: whyNot(g, { kind: 'play', order: 'seize', target: seat }), run: () => askOrder({ kind: 'seize', target: seat }) } as const] : [])];
    }
    const spot = 'zone' in at ? at.zone + 1 : 0, all = workplaces(g, ME)[spot]!;
    const fit = all.filter((c) => c.thickness <= meetingMaxThickness), ids = fit.map((c) => c.id);
    // Выбирать не из чего — дела уже отмечены.
    const bet: Bet = { for: 'meeting', cases: ids.length > meetingCases ? [] : ids };
    const why = fit.length ? vetoReason(g, whyNot(g, toMove({ for: 'meeting', cases: [ids[0]!] }))) : all.length ? 'толстое дело собранию не по силам' : 'дел здесь нет';
    return [special(`meeting-${spot}`, 'meeting', 'Собрание', why, () => openBet(bet, fit)),
      ...('zone' in at ? [special(`raid-${at.zone}`, 'raid', 'Самовывоз', vetoReason(g, whyNot(g, { kind: 'raid', zone: at.zone })), () => openBet({ for: 'raid', zone: at.zone }))]
        : [paper('folder', 'Приписать'), paper('complaint', 'Кляуза')])];
  }

  function actsNow(g: Game): Act[] {
    const { place: at, case: id } = chosen;
    if (!at || !isMyTurn(g) || watch.on()) return [];
    const c = casesAt(g, at).find((one) => one.id === id);
    if (c) return 'seat' in at && at.seat !== ME ? repayActs(g, at.seat, c) : caseActs(g, at, c);
    return id === null ? placeActs(g, at) : [];
  }

  // Чужое дело трогают только по расписке — и только у того, кому она дана.
  function repayActs(g: Game, seat: number, { id }: Case): Act[] {
    return debt(g)?.to !== seat ? []
      : [{ id: `repay-${id}`, icon: 'sign', label: 'Подпись по расписке', main: true, why: whyNot(g, { kind: 'repay', case: id }), run: go(() => repay(id)) }];
  }

  function pick(at: PlaceId | null, id: number | null): void {
    if (at) watch.pause();                  // засмотрелись на место — ход подождёт
    answered();
    refused = null;
    pointed = null;
    chosen = { place: at, case: id };
    render();
  }

  // ── Ходы с карты ──

  // Касание карты: зверь второй раз — подпись, «Вокзал» — выезд, нельзя — причина на листе,
  // остальное — выбор. Участок соседа ход не делает: зверя обратно не вернёшь, поэтому
  // первое касание только показывает, что там предложат, а отдаёт зверя жетон. Одно
  // исключение — подпись по расписке: дело кредитора подписывают касанием, как своё.
  function touch(at: PlaceId | null, id: number | null): void {
    if (watch.on()) return pick(at, id);
    const now = targets!, order = pointing();
    if (order && at) {
      if (id !== null) return pointAt(order, at, id);
      refused = null;                       // только открыть участок: выбирают на нём
      chosen = { place: at, case: null };
      return render();
    }
    if (now.gather && question?.kind === 'gather' && id !== null && at && samePlace(at, question.place)) {
      return now.gather.fit.includes(id) ? gather(question, id) : undefined; // толстое — не по силам: вкладка бледная
    }
    const aim = !at || question ? null : id !== null ? (id === chosen.case ? now.sign : null)
      : 'seat' in at ? now.seats.get(at.seat) ?? null : at.zone === STATION ? now.station : null;
    if (!aim) return pick(at, id);
    if (!aim.why && (aim === now.sign || !('seat' in at! && at.seat !== ME))) return aim.run();
    // Второе касание того же места — просто открыть его.
    const seen = refused?.place ?? (pointed === null ? null : { seat: pointed });
    if (samePlace(seen, at)) return Date.now() - saidAt < TWICE_MS ? undefined : pick(at, id);
    if (aim.why) return refuse(at!, aim);
    refused = null;
    saidAt = Date.now();
    pointed = (at as { seat: number }).seat;
    render();
  }

  // Касание жетона — то, что на нём написано; серый только называет причину.
  function press(aim: Aim): void {
    if (watch.on()) return;
    if (aim.why) refuse(aim.at, aim);
    else aim.run();
  }

  function refuse(at: PlaceId, aim: Aim): void {
    saidAt = Date.now();
    refused = { place: at, why: whyWords(at, aim) };
    pointed = null;
    render();
  }

  function whyWords(at: PlaceId, { why }: Aim): string {
    return `${'seat' in at && at.seat !== ME ? `${chief(at.seat, party.game)}: ` : ''}${why}`;
  }

  const go = (run: () => void) => () => {
    opener = '';
    last = null;
    refused = null;
    pointed = null;
    answered();
    run();
  };

  // Даром — сразу; отдаётся печать, рвётся серия вымпелов, возьмут и расписку или конфеты или это
  // второе особое, а оно стоит баллов, — сперва вопрос на листе: расписку и конфеты дают только его
  // кнопкой.
  function agree(kind: Deal, id: number, offer: Offer): void {
    if (offer.fee || offer.note?.why === null || offer.candy?.why === null || breaks(party.game) || extraFee(party.game)) {
      ask({ kind: 'deal', deal: kind, id, offer });
      return reveal();
    }
    go(() => make(kind, id, offer.to))();
  }
  // Низкий экран, карту пролистали к соседу: о ком вопрос, должно быть видно.
  function reveal(): void {
    if (question?.kind === 'deal' && conditions(question.offer).length) document.getElementById(`piece-${question.id}`)?.scrollIntoView?.({ block: 'nearest' });
  }
  // Не все ответы встали на лист — он говорит, что ниже есть ещё. У трёх условий ниже кнопок —
  // что они значат, и «Не сейчас»: это тоже надо увидеть.
  function cue(): void {
    const body = sheetBox.querySelector('.panel-body'), options = sheetBox.querySelectorAll('.option, .three, .three ~ *'), last = options[options.length - 1];
    sheetBox.classList.toggle('more', last ? last.getBoundingClientRect().bottom > body!.getBoundingClientRect().bottom + 2 : false);
  }
  const breaks = (g: Game): boolean => g.turn!.clean && district(g, ME).streak > 0;

  function make(kind: Deal, id: number, to: number, way: Way = 'usual'): void {
    const before = party.game;
    answer(dealMove(kind, id, to, way), 'reply', () => dealClosed({ deal: kind, case: id, to, before }));
  }

  function gather({ place: at, picked }: Extract<Question, { kind: 'gather' }>, id: number): void {
    const next = picked.includes(id) ? picked.filter((one) => one !== id) : [...picked, id];
    ask({ kind: 'gather', place: at, picked: next.slice(-party.game.rules.numbers.meetingCases) });
  }

  const mapDoes = {
    sign: (id: number) => go(() => sign(id))(),
    repay: (id: number) => go(() => repay(id))(),
    deal: agree,
    force: (id: number) => go(() => openBet({ for: 'force', case: id }))(),
    meeting(at: PlaceId, fit: readonly Case[]) {
      if (fit.length > party.game.rules.numbers.meetingCases) ask({ kind: 'gather', place: at, picked: [] });
      else go(() => openBet({ for: 'meeting', cases: fit.map((c) => c.id) }, fit))();
    },
    raid: (zone: number) => go(() => openBet({ for: 'raid', zone }))(),
    folder: go(() => openPaper('folder')),
    complaint: (seat: number) => go(() => openPaper('complaint', seat))(),
  };

  // Вопрос на листе; ответ — его кнопками, «Назад» или любым другим касанием карты.
  function asked(g: Game): Asked | null {
    const no = () => { answered(); render(); };
    if (question?.kind === 'gather') {
      const { picked } = question, { meetingCases } = g.rules.numbers;
      return {
        title: `Собрание: выбрано ${picked.length} из ${meetingCases}`, no,
        lines: ['Коснитесь зверей на карте или на вкладках.'],
        yes: { id: 'gatherGo', label: 'Собрать', off: !picked.length, run: go(() => openBet({ for: 'meeting', cases: [...picked] })) },
      };
    }
    if (question?.kind === 'point' && question.order !== 'certificate') {
      const { order } = question, id = chosen.case, c = id === null ? null : findCase(g, ME, id)?.case;
      // О «Конфетах» спросят в окне: здесь — только чьё дело.
      if (!c || order === 'candy') {
        return { title: `${named(order)}: ${order === 'trip' ? 'какое дело' : 'кого переселить'}?`, brief: true, no, yes: null, lines: ['Коснитесь зверя, который светится: у вас или в зоне.',
          order === 'trip' ? 'Сосед поставит на его деле подпись, а в следующий ход — ваша подпись на деле соседа.' : 'Печать и расписка не понадобятся, соседу — подарок. Действие — как у переселения.'] };
      }
      return { title: `Кто подпишет: ${caseText(g, c).name}?`, brief: true, no, lines: [tripWords(g, c)], yes: { options: tripOffers(g, c.id).map(({ to, note, why }) => ({
        id: `trip-to-${to}`, label: chief(to, g), note, off: why !== null, run: go(() => playOrder({ kind: 'play', order: 'trip', case: c.id, to })) })) } };
    }
    if (question?.kind === 'point') {
      const id = chosen.case, yes = { id: 'certifyGo', label: 'Выдать справку', off: id === null, run: go(() => playOrder({ kind: 'play', order: 'certificate', case: id! })) };
      if (id === null) return { title: `${named('certificate')}: на какое дело?`, brief: true, no, yes, lines: ['Коснитесь зверя, который светится.', 'Своё дело станет толще, чужому нужна будет ещё подпись. Чужих дел много — сперва коснитесь участка.'] };
      const { name, line: terms } = certificate(g, id);
      return { title: `Справка: ${name}`, brief: true, no, yes, lines: [terms] };
    }
    if (question?.kind === 'void') {
      const offers = voidOffers(g), run = (from: number | null) => go(() => playOrder({ kind: 'play', order: 'void', from })), [only] = offers;
      if (!only) return { title: NOTHING_TO_VOID, no, yes: { id: 'voidGo', label: 'Сыграть', off: false, run: run(null) }, lines: [sealRoom(g)] };
      if (offers.length === 1) return { title: `${only.label}?`, no, yes: { id: 'voidGo', label: 'Снять', off: false, run: run(only.from) }, lines: [only.note] };
      return { title: 'Что снять?', no, lines: [], yes: { options: offers.map(({ from, label, note }) => ({ id: `void-${from ?? 'veto'}`, label, note, run: run(from) })) } };
    }
    if (question?.kind === 'seize') {
      const { target } = question, offers = seizeOffers(g).filter((one) => target === null || one.target === target), [only] = offers;
      const run = (to: number) => go(() => playOrder({ kind: 'play', order: 'seize', target: to })), lines = [`Какой достанется, узнаете сразу после. Хозяину — ${g.rules.numbers.seizeSeals} ${plural(g.rules.numbers.seizeSeals, 'печать', 'печати', 'печатей')} из запаса.`];
      if (offers.length === 1) return { title: `${named('seize')} — ${only!.note}`, no, lines, yes: { id: 'seizeGo', label: 'Изъять', off: false, run: run(only!.target) } };
      return { title: `${named('seize')}: у кого?`, no, lines, yes: { options: offers.map((one) => ({ id: `seizeAt-${one.target}`, label: one.label, note: one.note, run: run(one.target) })) } };
    }
    if (question?.kind !== 'deal') return null;
    const { deal: kind, id, offer } = question, c = findCase(g, ME, id)!.case, { streak } = district(g, ME);
    const { now, contract, later } = moveTerms(g, ME, c), plan = planBonus(g, c), fee = extraFee(g), second = fee ? [specialsLine(g)] : [];
    const choices = conditions(offer).map((one) => ({ ...one, id: one.way === 'usual' ? 'dealGo' : `${one.way}Go`, run: go(() => make(kind, id, offer.to, one.way)) }));
    if (choices.length) {
      return {
        title: `${chief(offer.to, g)}: на каких условиях?`, no, yes: { choices, means: wayMeans(g, offer) },
        lines: [...second, ...offer.lines, `Договор № ${contract} — ещё ${signed(later)} в отчёте.${plan ? ' Личный план — уже в баллах на кнопках.' : ''}`,
          ...(breaks(g) ? [`Серия вымпелов прервётся: подряд — ${streak}.`] : [])],
      };
    }
    return {
      title: `${caseText(g, c).name} → ${chief(offer.to, g)}`, no,
      lines: [...second, ...offer.lines, ...(kind === 'move' ? [`Вам: ${signed(now + plan - fee)} сразу${plan ? ' — вместе с личным планом' : ''}, договор № ${contract} — ещё ${signed(later)} в отчёте.`] : []),
        ...(breaks(g) ? [`Серия вымпелов прервётся: подряд — ${streak}.`] : [])],
      yes: { id: 'dealGo', label: `${DEAL_TEXTS[kind].button}${offer.fee ? ' · −1 печать' : ''}`, off: false, run: go(() => make(kind, id, offer.to)) },
    };
  }

  function reread(): void {
    if (!quarterCard(party.game) || locked() || sheet.step() || unread() || waitsForMe(party.game) && !isMyTurn(party.game)) return;
    opener = 'quarterCard';
    watch.pause();
    answered();
    rereading = true;
    event.reread();
  }

  // ── Части поля ──

  function head(g: Game): void {
    const card = quarterCard(g), quarter = el('span', 'small', `Квартал ${g.quarter} из ${g.rules.quarters}`);
    quarter.id = 'quarter';
    const node = button('quarterCard', '', 'quarter-card', reread);
    node.append(...(card ? [eventPicture(artOf(g))] : []), el('span', 'card-words', quarter, el('b', (card?.title.length ?? 0) > 12 ? 'long' : '', card ? card.title : 'Карта квартала')),
      ...(card ? [el('span', 'small card-rule', card.rule)] : []));
    node.dataset.tip = 'card';
    const icon = (id: string, words: string, sign: string, run: () => void) => {
      const one = button(id, '', 'round', run), picture = el('span', 'round-sign', sign);
      picture.setAttribute('aria-hidden', 'true');
      one.append(picture, el('span', 'round-words', words));
      return one;
    };
    const held = hud.contains(document.activeElement) ? document.activeElement!.id : '';
    fill(hud, icon('leave', 'На титул', '‹', does.title), node, icon('protocol', 'Протокол', '≡', does.protocol), icon('rules', 'Правила', '?', does.rules));
    if (held) document.getElementById(held)?.focus({ preventScroll: true });
  }

  // Пока показывают чужой ход, строка — о том, кто ходит; что вышло — когда доедет.
  function told(actor: number | null): void {
    showing = actor === ME && isMyTurn(party.game) ? null : { actor };
    if (actor === null) head(party.game);
    bar(party.game);
  }

  function bar(g: Game): void {
    const held = buttons.contains(document.activeElement);
    // Смотрят — о своём ходе вслух говорит совет, строка его только повторяла бы.
    line.setAttribute('aria-live', watch.on() && isMyTurn(g) && !showing ? 'off' : 'polite');
    write(g);
    line.className = question?.kind === 'end' || line.textContent!.length > 34 ? 'turn-line long' : 'turn-line';
    // Вопрос о долге длинный, и цена в нём главное: слова — строкой над кнопками.
    row.className = question?.kind === 'end' && endQuestion(g) ? 'turn-row owed-question' : 'turn-row';
    if (held && !buttons.contains(document.activeElement)) (buttons.querySelector('.main') as HTMLElement | null)?.focus({ preventScroll: true });
  }

  const nextButton = (): HTMLButtonElement => button('next', 'Дальше', 'main', () => {
    if (paused()) return;                   // касание доиграло движение, а за ним — мой ход или карта квартала
    last = null;
    if (link) return pull(true);
    skipping = true;
    become(playToMe(party.game, party.styles));
    arrive();
    wait();                                 // новый квартал: боты ждут, пока карту не закроют
  });

  // То же самое второй раз не пишем: читалка повторила бы.
  const tell = (words: string): void => { if (line.textContent !== words) line.textContent = words; };

  // Смотрят — кнопок хода нет: их место у полосы наблюдения.
  function write(g: Game): void {
    fill(buttons);
    const rest = watch.on() && view.paused ? 'Пауза. ' : '', offer = (node: () => HTMLElement): void => { if (!watch.on()) buttons.append(node()); };
    const owed = question?.kind === 'end' ? endQuestion(g) : null;
    if (owed) {                             // один вопрос, а не два: о долге — вместо оставшихся действий
      const done = (label: string, look: string) => button('endAnyway', label, look, () => endTurn(true));
      tell(owed.words);
      buttons.append(...(owed.choice ? [done('Не поставлю', 'plain'), button('keepWorking', 'Поставлю', 'main', () => pick({ seat: owed.to }, null))] : [done('Закончить', 'main')]));
      return;
    }
    if (question?.kind === 'end') {
      tell(`Ещё действий: ${g.turn!.actions}. Закончить?`);
      buttons.append(button('endAnyway', 'Закончить', 'plain', () => endTurn(true)),
        button('keepWorking', 'Поработаю', 'main', () => { answered(); render(); }));
      return;
    }
    if (showing) {
      tell(`${rest}${replied}${showing.actor === null ? 'Новый квартал' : showing.actor === ME ? 'Ваш ход' : `Ходит ${chief(showing.actor, g)}`}`);
      if (!link || link.has()) offer(nextButton);
      return;
    }
    if (reading) {
      tell(`${rest}${wronged || replied || mover}Дальше — ${cardWaits(party) ? 'карта квартала' : isMyTurn(g) || myTakeAsk(g) ? 'ваш ход' : 'вопрос вашему участку'}`);
      return;
    }
    if (waitsForMe(g) && !isMyTurn(g)) {    // ответ — в окне поверх поля
      tell(mySealAsk(g) || mySafeAsk(g) ? 'Кубик брошен: тратить ли печать'
        : myAuditAsk(g) ? 'Ваш отчёт проверяют: тратить ли печать'
        : myRiskAsk(g) ? 'Карта квартала: рискнуть или нет?' : myTakeAsk(g) ? 'Ваш ход: сначала — приказ' : 'Сосед ждёт ответа');
      return;
    }
    if (g.result) {
      tell(`${wronged}Год закончен, отчёты сданы`);
      buttons.append(button('report', 'Годовой отчёт', 'main', does.report));
    } else if (isMyTurn(g) && watch.on()) {
      const due = debt(g);
      tell(`${rest}${last?.words || wronged}За вас ходит советчик. ${due ? debtLine(g, due.to) : `Действий: ${g.turn!.actions}`}`);
    } else if (isMyTurn(g)) {
      // О плане или папке уже сказано — полоса низкая, «Ваш ход» не повторяем. С долгом первым — он:
      // сколько осталось действий, видно по чернильницам.
      const words = last?.words || wronged, due = debt(g), extra = extraWords(g), more = extra && !words ? `. ${extra[0]!.toUpperCase()}${extra.slice(1)}` : '';
      if (due) tell(`${words}${debtLine(g, due.to)}${words ? '' : g.turn!.actions ? `. Действий: ${g.turn!.actions}` : '. Действия кончились'}${more}`);
      else tell(`${words}${canSign(g) ? `${words ? '' : 'Ваш ход. '}Действий: ${g.turn!.actions}`
        : g.turn!.actions ? `Ваш ход: ${noSign(g)}` : 'Действия кончились'}${more}`);
      buttons.append(button('endTurn', 'Закончить ход', 'main', () => endTurn(false)));
    } else {
      tell(`${rest}${wronged || replied || mover}${link && !link.has() ? awaited(g) : g.turn ? `Ходит ${chief(g.turn.seat, g)}` : 'Канцелярия совещается'}`);
      if (!link || link.has()) offer(nextButton);
    }
  }

  // Кого ждёт комната и чего.
  function awaited({ ask }: Game): string {
    if (!ask) return 'Канцелярия совещается';
    const g = party.game, who = chief(ask.seat, g), lost = GUESTS[ask.seat]?.away;
    const what = ask.kind === 'turn' || ask.kind === 'take' ? `Ходит ${who}` : ask.kind === 'consent' ? ask.seat === ask.from ? `${who}: отдать ли печать?` : `${who}: принять ли зверя?`
      : ask.kind === 'risk' ? `${who}: рискнуть ли?` : `${who}: тратить ли печать?`;
    const why = lost === 'bot' ? `${byGender(ask.seat, g, 'За него', 'За неё')} — бот` : lost ? 'Связи нет: через минуту пойдёт бот' : '';
    return why ? `${what}${what.endsWith('?') ? '' : '.'} ${why}` : what;
  }

  function render(): void {
    const g = party.game;
    const focused = screen.contains(document.activeElement) ? document.activeElement!.id : '';
    const steps = g === shown ? [] : story(shown, g);
    names.drop();                           // рисунки сейчас сменятся
    if (steps.length) refused = pointed = null;
    if (g !== shown) {
      mover = moverWords(shown, g);
      // Окно новой карты квартала закрывало строку: ответ в нём её не стирает — её ещё не прочли.
      const suits = suitWords(g, g.log.slice(shown.log.length));
      if (suits || !waitsForMe(shown) || isMyTurn(shown) || myConsentAsk(shown)) wronged = suits;
      // Ход сделан, а следующий совет — о другом: его надо видеть целиком, с «почему».
      if (helper.on() && isMyTurn(g) && !helper.about(g, chosen)) chosen = { place: null, case: null };
    }
    // Подсказки поля — только в свой ход, когда поверх ничего не ждёт.
    guide.frame(!watch.on() && !question && isMyTurn(g) && !cardWaits(party) ? g : null, chosen.case !== null);
    head(g);
    const watching = watch.on(), ways = question?.kind === 'deal' ? conditions(question.offer).length : 0;
    targets = { ...aims(party, watching || cardWaits(party) ? { place: null, case: null } : chosen, question?.kind === 'gather' ? question.picked : null, mapDoes, pointing()), pointed, ...(watching ? { ready: false } : {}), ...(watching || cardWaits(party) ? { owes: null } : {}) };
    const hint = pointed === null ? undefined : targets.seats.get(pointed);
    map.draw(g, chosen, targets);
    helper.frame(g, chosen, question && (question.kind === 'deal' ? { kind: 'deal', move: { kind: question.deal, case: question.id, to: question.offer.to } } : question));
    screen.className = `field${locked() ? ' locked' : ''}${helper.on() ? ' advised-field' : ''}${watching ? ' watching' : ''}${question?.kind === 'end' && endQuestion(g) ? ' debt-asked' : ''}${ways > 2 ? ' three-asked' : ''}`;
    const mine = chosen.place !== null && !('seat' in chosen.place && chosen.place.seat !== ME);
    const asking = asked(g), options = asking?.yes && 'options' in asking.yes;
    sheetBox.className = options ? 'panel choosing' : ways || question?.kind === 'point' && chosen.case !== null ? 'panel bargaining' : 'panel';
    fill(sheetBox, ...panel(g, { chosen, advice: { card: cardWaits(party) || reading ? [] : helper.card(), line: reading ? [] : helper.line() }, reading, taken, acts: actsNow(g),
      extra: watching ? null : extraWords(g), orders: isMyTurn(g) && !watching ? { why: (kind) => (kind === 'trip' || kind === 'candy' ? whyNotFavour(g, kind) : whyNotOrder(g, g.turn!, kind)), run: startOrder, shown: handShown } : null, trace: traces(g), trail: papers(g), gone, asked: asking, planned: last?.plan ?? 0, refused: refused?.why ?? null, promised: mine && !watching ? promised(g) : null, pick: question?.kind === 'gather' || pointing() ? touch : pick,
      gather: targets.gather, pointed: hint ? `Ход — жетоном на карте. ${chief(pointed!, g)}: ${hint.words}${hint.note ? `. ${hint.note}` : ''}.` : null }));
    fill(journal, ...news(g));
    bar(g);
    helper.settle();
    if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
    if (g !== shown) {
      const was = shown;
      shown = g;
      const tale = skipping ? lastTurn(steps) : steps;
      if (tale.some((s) => s.kind === 'quarter')) head(was);
      map.play(tale, was, told, (moved) => {
        stirred = moved;
        stillAt = Date.now();
        showing = null;
        head(party.game);
        bar(party.game);
        const waiting = still;
        still = [];
        for (const run of waiting) run();
      }, watch.haste());
      skipping = false;
    }
    Object.assign(view, { game: g, chosen });
    cue();
    whenStill(point);
    whenStill(follow);
  }

  // «Крот: +4, приказ «Выемка». » — кто из соперников сходил последним.
  function moverWords(was: Game, g: Game): string {
    const turns = [...(was.turn ? [was.turn.seat] : []), ...g.log.slice(was.log.length).flatMap((e) => (e.kind === 'turn' ? [e.seat] : []))];
    const seat = turns[turns.length - 2];   // последняя запись — тот, кто ходит сейчас
    if (seat === undefined || seat === ME || !g.turn) return '';
    const gain = district(g, seat).points - district(was, seat).points;
    const order = g.log.slice(was.log.length).flatMap((e) => (e.kind === 'played' && e.seat === seat ? [`приказ ${named(e.order)}`] : []));
    const said = [...(gain ? [signed(gain)] : []), ...order];
    return said.length ? `${chief(seat, g)}: ${said.join(', ')}. ` : '';
  }

  link?.listen({ came, people });
  render();
  whenStill(resume);
  wait();
  return screen;
}
