// Игра глазами прогона: открыть, прочитать, нажать. Общее для smoke.mjs и
// shots.mjs. Кнопки ищутся по id, а не по надписям: правка текста прогон не роняет.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import { OPTIONS } from '../src/data/options.ts';
import {
  answerNeighbour, createParty, isMyTurn, ME, myAuditAsk, myConsentAsk, myRiskAsk, mySafeAsk, mySealAsk, myTakeAsk, openQuarter, partyWithOrders, playOn, playToMe, waitsForMe,
} from '../src/party.ts';
import { advise } from '../src/rules/advice.ts';
import { asksFee, paysFee } from '../src/rules/bots.ts';
import { act } from '../src/rules/game.ts';
import { whyNot } from '../src/rules/moves.ts';
import { isLawful, neighbours, workplaces } from '../src/rules/state.ts';
import { handView } from '../src/rules/view.ts';
import { moveOffers } from '../src/ui/offers.ts';
import { byGender, chief, place } from '../src/ui/words.ts';
import { sleep } from './browser.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Собранная игра из dist/ — как её отдал бы сайт.
export async function serve() {
  const server = await preview({
    root: ROOT, logLevel: 'error', preview: { host: '127.0.0.1', port: 0, open: false },
  });
  return {
    url: `http://127.0.0.1:${server.httpServer.address().port}/`,
    close: () => server.close(),
  };
}

export async function openGame(context, url, { width = 390, height = 844, mobile = true, setup } = {}) {
  const page = await context.newPage({ width, height, mobile, setup });
  await page.goto(url);
  const game = {
    page,
    has:  (selector) => page.evaluate((s) => document.querySelector(s) !== null, selector),
    // У рисунка карты innerText нет — читаем подписи как есть.
    text: (selector) => page.evaluate((s) => { const el = document.querySelector(s); return el && (el.innerText ?? el.textContent).trim(); }, selector),
    all:  (selector) => page.evaluate((s) => [...document.querySelectorAll(s)].map((el) => (el.innerText ?? el.textContent).trim()), selector),
    see:  (selector) => page.waitFor(`на экране ${selector}`, (s) => document.querySelector(s) !== null, selector),

    // Нажатие мышью в середину кнопки: закрытая чем-то кнопка не нажмётся, как и у человека.
    // gone: кнопка могла уйти сама — тогда нажимать нечего, и это не ошибка.
    click: async (selector, { gone = false } = {}) => {
      const at = await page.waitFor(`можно нажать ${selector}`, (s, mayBeGone) => {
        const el = document.querySelector(s);
        if (!el && mayBeGone) return { gone: true };
        if (!el || el.disabled) return null;
        const middle = () => {
          const box = el.getBoundingClientRect();
          const free = (dx, dy) => {
            const x = box.left + box.width * dx, y = box.top + box.height * dy;
            return el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
          };
          // Место на карте загораживают фишки, стоящие на нём: человек коснётся там, где пусто, —
          // таблички или земли.
          return free(0.5, 0.5) ?? (el.classList.contains('hit') ? free(0.5, 0.94) ?? free(0.5, 0.1) ?? free(0.9, 0.5) : null);
        };
        const at = middle();
        if (at) return at;
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        const seen = middle();
        if (seen) return seen;
        // Поверх — подсказка: человек сперва закроет её касанием.
        const hint = document.querySelector('.hint.on-map p')?.getBoundingClientRect();
        return hint ? { hint: true, x: hint.left + 4, y: hint.top + 4 } : null;
      }, selector, gone);
      if (at.hint) {
        await page.mouseClick(at.x, at.y);
        return game.click(selector, { gone });
      }
      if (!at.gone) await page.mouseClick(at.x, at.y);
    },
  };
  await game.see('#newGame');
  return game;
}

// Как зовут всех в партии с этим зерном: участки раздаёт жребий.
export function called({ bots, seed }) {
  const { game } = createParty(bots + 1, seed);
  return { chief: (seat) => chief(seat, game), byGender: (seat, he, she) => byGender(seat, game, he, she), place: (seat) => place(seat, game), rivals: Array.from({ length: bots }, (_, i) => chief(i + 1, game)).join('|') };
}

// Прогон с ключом --karty: приказы — во всех партиях сразу, и в тех, где прогон ищет зерно (их
// заводит createParty по общему ключу), и в тех, что открывает страница (им их приносит адрес).
export const BUILT_WITH_ORDERS = OPTIONS.cards; // …а такими их заводит сама страница, без адреса
export const playWithOrders = () => { OPTIONS.cards = true; };
export const ordersOn = () => OPTIONS.cards;

// Партию с заданным случаем открывает адрес: ?seed=7…
const addressOf = (url, seed, cards) => `${url}?seed=${seed}${cards ? '&karty=1' : ''}`;
export const withSeed = (url, seed) => addressOf(url, seed, OPTIONS.cards);
// …а с приказами — ещё и ?karty=1.
export const withOrders = (url, seed) => addressOf(url, seed, true);
// Какой ни есть ключ прогона, адрес о приказах молчит.
export const plainAddress = (url, seed) => addressOf(url, seed, false);

// Раскрыть «Правила» целиком; orders — в этой партии есть и раздел о приказах.
export async function unfoldRules(game, orders) {
  for (const id of ['paths', 'points', 'notes', ...(orders ? ['orders'] : []), 'actions', 'die', 'map', 'end', 'faq']) await game.click(`#rules-${id} summary`);
}

// Что сейчас на поле. Выполняется в странице. Движение на карте доигрывает касанием: окно,
// которое его ждёт, открывается сразу, а не между двумя шагами прогона.
function fieldNow() {
  if (document.querySelector('.fx')?.childNodes.length) document.getElementById('turnLine').click();
  const has = (id) => document.getElementById(id) !== null;
  return {
    report: has('places'), finished: has('report'), waiting: has('next'), mine: has('endTurn'), asking: has('endAnyway'),
    // Окно, которое открылось само: просьба соседа, карта квартала, рисковая карта, проверка, приказ.
    window: ['acceptIt', 'closeCard', 'refuseRisk', 'payAudit', 'takeBlind'].find(has) ?? null,
    toSign: document.querySelector('.token.can .hit')?.id ?? null,
    quarter: document.getElementById('quarter')?.innerText.replace('Квартал ', '') ?? '',
  };
}

export const nowOn = (game) => game.page.evaluate(fieldNow);

// Мой участок на карте: счёт — на табличке, печати и чернильницы — предметами. Пока карта
// движется, счёт на ней прежний, поэтому движение сперва доигрываем.
export const mine = (game) => game.page.evaluate(() => {
  if (document.querySelector('.fx')?.childNodes.length) document.getElementById('turnLine').click();
  const yard = document.getElementById('yard-0'), count = (s) => yard.querySelectorAll(s).length;
  return { points: Number(document.getElementById('score-0').textContent.replace('−', '-')), seals: count('.stamp'), actions: count('.pen') };
});

// Выбрать место на карте; что о нём — на листе #panel.
// Пока выбран зверь, касание места значит другое, поэтому сперва возвращаемся к месту зверя.
export async function look(game, place) {
  if (await game.has('#tabPlace[aria-pressed="false"]')) await game.click('#tabPlace');
  if (!(await game.has(`#tabPlace[data-place="${place}"]`))) await game.click(`#${place}`);
  await game.page.waitFor(`лист места ${place}`, () => document.querySelector('#tabPlace[aria-pressed="true"]') !== null);
  return game.text('#panel');
}

// Выбрать зверя: касание того, кто уже выбран, — подпись, поэтому второй раз не касаемся.
export async function choose(game, id) {
  if (!(await game.has(`.chosen-token #piece-${id}`))) await game.click(`#piece-${id}`);
  await game.see(`.chosen-token #piece-${id}`);
}
// Подпись с карты: касание выбранного зверя.
export async function sign(game, id) {
  await choose(game, id);
  await game.click(`#piece-${id}`);
}
export const pieceId = (toSign) => Number(toSign.slice('piece-'.length));

// Что светится: сосед или «Вокзал».
export const litPlaces = (game) => game.page.evaluate(() => document.querySelectorAll('.lit-place').length);
// Сколько мест должно светиться: соседи, к кому зверя можно, и «Вокзал», если касание его ведёт к выезду.
export const reachable = (game) => game.page.evaluate(() =>
  [...document.querySelectorAll('.pill:not(.no) + .hit')].filter(({ id }) => /^go-(move|send)-/.test(id)).length
  + (/Коснитесь — /.test(document.getElementById('place-z0').getAttribute('aria-label')) ? 1 : 0));
export const motionOver = (game) => game.page.waitFor('движение кончилось', () => !document.querySelector('.fx')?.childNodes.length);

// «Дальше» торопит соседей, но они ходят и сами: пока палец тянется, кнопка бывает уже не нужна.
export const hurryOn = (game) => game.click('#next', { gone: true });

// Играет как человек: читает карту квартала, подписывает касанием карты первое, что можно,
// (первое касание выбирает зверя, следующее — подпись), заканчивает ход, жмёт «Дальше», соседям не отказывает, в риск не ввязывается.
// onTurn — в начале каждого своего хода; вернул false — остановиться на нём.
export async function playToReport(game, onTurn = async () => {}) {
  let turn = '';                            // квартал последнего своего хода: он в квартале один
  for (let step = 0; step < 1000; step++) {
    const now = await nowOn(game);
    if (now.report) return;
    if (now.window) await game.click(`#${now.window}`);
    else if (now.finished) await game.click('#report');
    else if (now.waiting) await hurryOn(game);
    else if (now.asking) await game.click('#endAnyway');
    else if (now.mine) {
      if (now.quarter !== turn && await onTurn(now) === false) return;
      turn = now.quarter;
      if (now.toSign) await game.click(`#${now.toSign}`);
      else {
        await game.click('#endTurn');
        // В первые полсекунды хода экран «Закончить ход» не слушает.
        if ((await nowOn(game)).mine) await sleep(50);
      }
    }
  }
  throw new Error('партия не дошла до отчёта');
}

// Партия целиком по советам: прогон касается только того, на чём стоит знак советчика, и
// закрывает окна без вопроса. onStep — перед каждым касанием: что за вопрос и чего коснёмся.
export async function playByAdvice(game, onStep = async () => {}) {
  for (let step = 0; step < 2000; step++) {
    const now = await game.page.evaluate(() => {
      if (document.querySelector('.fx')?.childNodes.length) document.getElementById('turnLine').click();
      const has = (id) => document.getElementById(id) !== null;
      const card = document.getElementById('window') ?? document;
      return {
        report: has('places'), finished: has('report'), waiting: has('next'), window: document.getElementById('window')?.dataset.step ?? null,
        close: ['closeCard', 'closeWindow'].find(has) ?? null, target: card.querySelector('.advised')?.id ?? null,
        mine: has('endTurn') || has('endAnyway'),
      };
    });
    if (now.report) return;
    if (now.target) {
      if (await onStep(now) === false) return;
      await game.click(`#${now.target}`, { gone: true });
      if (now.target === 'endTurn') await sleep(50);
    } else if (now.close) {
      if (await onStep(now) === false) return;
      await game.click(`#${now.close}`);
    } else if (now.finished) await game.click('#report');
    else if (now.waiting) await hurryOn(game);
    else if (now.window === 'roll') await sleep(30); // кубик катится
    else if (now.mine || now.window) throw new Error(`советчик молчит: ${JSON.stringify(now)}, лист: ${await game.text('#panel')}`);
    else await sleep(30);
  }
  throw new Error('партия по советам не дошла до отчёта');
}

// Что видит тот, кто смотрит. Выполняется в странице.
function watchedNow() {
  const has = (id) => document.getElementById(id) !== null, bar = document.getElementById('watchBar');
  return {
    window: document.getElementById('window')?.dataset.step ?? null, finished: has('report'), plan: document.getElementById('advice')?.innerText ?? null,
    paused: document.getElementById('watchPause').innerText === 'Продолжить', on: !bar.hidden, moving: document.querySelector('.fx').childNodes.length > 0,
    quarter: document.getElementById('quarter').innerText, line: document.getElementById('turnLine').textContent,
  };
}
export const watched = (game) => game.page.evaluate(watchedNow);

// Наблюдение по одному ходу, пока не покажут нужное; seen — на каждом шаге, вернул false — хватит.
export async function watchSteps(game, seen) {
  const until = Date.now() + 240_000;
  while (Date.now() < until) {
    const now = await watched(game);
    if (now.moving || now.window === 'roll') { await sleep(40); continue; }
    if (await seen(now) === false || now.finished) return;
    await sleep(520);                       // раньше «Один ход» не слушает: ход ещё не разглядели
    await game.click('#watchStep');
  }
  throw new Error('наблюдение не дошло до нужного');
}

// Чем кончится партия, если каждый ход — по совету.
export function endByAdvice(seed, bots, create = createParty) {
  const { game, styles } = create(bots + 1, seed);
  let g = game;
  while (g.ask) {
    if (!waitsForMe(g)) g = playToMe(g, styles);
    else {
      const { move } = advise(g, new Set());
      g = move.kind === 'consent' ? answerNeighbour({ game: g, styles }, move.answer) : act(g, move);
    }
  }
  return g;
}

// Партия, где человек слушает советчика: на каком вопросе он скажет нужное и как скоро.
const adviceFor = (what, players, wanted, limit = 12) => () => search(what, (seed) => {
  const { game, styles } = createParty(players, seed);
  let g = game;
  for (let asked = 0; g.ask && asked < limit;) {
    if (!waitsForMe(g)) g = playToMe(g, styles);
    else {
      const { move } = advise(g, new Set());
      if (wanted(g, move)) return { bots: players - 1, move };
      g = act(g, move);
      asked++;
    }
  }
  return null;
});
export const ADVICE = {
  door:      adviceFor('совет: папку в сейф', 4, (_, move) => move.kind === 'door', 30),
  complaint: adviceFor('совет: пожаловаться', 4, (_, move) => move.kind === 'complaint', 30),
  consent:   adviceFor('просьба соседа', 4, (g) => myConsentAsk(g) !== null),
  risk:      adviceFor('рисковая карта первой', 2, (g) => g.quarter === 1 && !g.log.some((e) => e.kind === 'turn') && myRiskAsk(g)),
  seal:      adviceFor('доплатить печатью', 3, (g) => mySealAsk(g) !== null),
};

// Закрыть карту квартала; на рисковой — отказаться.
export async function readCard(game) {
  const { window: shown } = await nowOn(game);
  if (shown) await game.click(`#${shown}`);
}

// ---------- Бросок первым же ходом ----------

// Зерно, с которым первый ход человека кончается как нужно. Ищется, а не вписано: правка
// колод и чисел прогон не роняет. wanted получает партию после хода и что добавилось в журнал.
function seedFor(bots, choose, wanted) {
  for (let seed = 1; seed <= 20_000; seed++) {
    const party = createParty(bots + 1, seed), game = toFirstTurn(party.game, party.styles);
    const move = choose(game);
    if (!move || whyNot(game, move)) continue;
    const after = act(game, move);
    if (wanted(after, after.log.slice(game.log.length))) return { seed, bots, move };
  }
  throw new Error('нужный бросок не нашёлся ни на одном зерне');
}

const anyForce = (g) => (g.districts[ME].open[0] ? { kind: 'force', case: g.districts[ME].open[0].id } : null);
// Дела собранию: участок, где подходящих ровно столько или больше.
const anyMeeting = (enough) => (g) => {
  const fit = g.districts[ME].open.filter((c) => c.thickness <= g.rules.numbers.meetingMaxThickness);
  return enough(fit.length) ? { kind: 'meeting', cases: [fit[0].id, fit[fit.length - 1].id] } : null;
};
const anyRaid = () => ({ kind: 'raid', zone: 0 });
const has = (log, kind) => log.find((e) => e.kind === kind);
const won = (_, log) => has(log, 'rollResult')?.success === true;
const nextQuiet = (g) => { const card = g.rules.events[g.deck[1]]; return card.kind === 'calm' && ['quiet', 'short'].includes(card.event); };

export const RISKS = {
  forceDone:     () => seedFor(2, anyForce, won),
  // Вето на сборы, и следующий квартал — обычный: видно, что закрыты и собрание, и самовывоз.
  court:         () => seedFor(2, anyForce, (g, log) => has(log, 'court')?.lost === false && g.districts[ME].veto.meeting && !nextQuiet(g)),
  lost:          () => seedFor(2, anyForce, (_, log) => has(log, 'court')?.lost === true),
  seal:          () => seedFor(2, anyForce, (g) => g.ask?.kind === 'rollSeal'),
  meetingDone:   () => seedFor(2, anyMeeting((n) => n >= 3), won),
  meetingFailed: () => seedFor(2, anyMeeting((n) => n === 2), (g, log) => g.rules.consequences[has(log, 'consequence')?.card]?.kind === 'thicker'),
  // …и с личным планом: у его строки чемодана быть не должно.
  raidDone:      () => seedFor(2, anyRaid, (g, log) => won(g, log) && has(log, 'planDone')?.seat === ME),
  raidFailed:    () => seedFor(2, anyRaid, (_, log) => has(log, 'raidFailed')),
};

// ---------- Договор ----------

// Дело человека, которое один сосед примет на условии ok, а у другого зверь и там «лишний».
const moveTo = (ok) => (g) => {
  for (const c of g.districts[ME].open) {
    const [to, ...more] = neighbours(g, ME).filter((seat) => isLawful(g.districts[seat], c));
    if (to !== undefined && !more.length && ok(g, to, asksFee(g, ME, to, c))) return { kind: 'move', case: c.id, to };
  }
  return null;
};
const anySend = (g) => {
  for (const c of g.zones.flat()) {
    const [to, ...more] = neighbours(g, ME).filter((seat) => !isLawful(g.districts[seat], c));
    if (to !== undefined && !more.length) return { kind: 'send', case: c.id, to };
  }
  return null;
};
const any = () => true;

// Рисковую карту первого квартала прогон пропускает — как readCard.
const toFirstTurn = (game, styles) =>
  (myRiskAsk(game) ? openQuarter(act(game, { kind: 'risk', take: false }), styles) : game);

// Бот просит человека — обычно, не под расписку — сразу после его первого «Закончить ход».
function askFor(bots, wanted) {
  for (let seed = 1; seed <= 20_000; seed++) {
    const { game, styles } = createParty(bots + 1, seed);
    let g = toFirstTurn(game, styles);
    g = act(g, { kind: 'end' });
    // Дальше первого квартала — уже карта второго.
    while (!waitsForMe(g) && g.quarter === 1) g = playOn(g, styles);
    const ask = g.quarter === 1 && myConsentAsk(g);
    if (ask && !ask.note && wanted(paysFee(g, styles[ask.from - 1]), g.districts[ask.from])) return { seed, bots };
  }
  throw new Error('нужная просьба не нашлась ни на одном зерне');
}

// Партия на четверых: после моего первого «Закончить ход» соседи ходят весь круг и меня ни о чём не просят.
export const quietRound = () => search('круг без просьб', (seed) => {
  const { game, styles } = createParty(4, seed);
  let g = act(toFirstTurn(game, styles), { kind: 'end' });
  while (!waitsForMe(g) && g.quarter === 1) g = playOn(g, styles);
  return g.quarter === 2 ? { bots: 3 } : null;
});

// Мой первый ход: на «Вокзале» два дела, и у меня есть свои.
export const fullStation = () => search('полный «Вокзал»', (seed) => {
  const { game, styles } = createParty(4, seed), g = toFirstTurn(game, styles);
  return isMyTurn(g) && g.zones[0].length === 2 && g.districts[ME].open.length ? { bots: 3 } : null;
});

export const DEALS = {
  move:     () => seedFor(3, moveTo((g, to, fee) => !fee), any),
  moveFee:  () => seedFor(3, moveTo((g, to, fee) => fee), any),
  smezhnik: () => seedFor(1, moveTo((g, to) => to === g.players), any),
  send:     () => seedFor(3, anySend, any),
  asked:    () => askFor(3, (pays) => pays),
  noDeal:   () => askFor(3, (pays) => !pays),
};

// ---------- Договор под расписку ----------

// Партия на четверых: сразу после моего первого «Закончить ход» меня просят под расписку.
function notedAsk(seed) {
  const { game, styles } = createParty(4, seed);
  let g = act(toFirstTurn(game, styles), { kind: 'end' });
  while (!waitsForMe(g) && g.quarter === 1) g = playOn(g, styles);
  const ask = g.quarter === 1 && myConsentAsk(g);
  return ask && ask.note ? { g, styles, from: ask.from } : null;
}
// …и я согласился.
const agreed = ({ g }) => act(g, { kind: 'consent', answer: 'accept' });
const cheatedMe = (g, seat) => g.log.some((e) => e.kind === 'sued' && e.seat === seat && e.to === ME);

// Дело, которое один сосед возьмёт и за печать, и под расписку, а у другого зверь «лишний».
function bothTerms(g, styles) {
  for (const c of g.districts[ME].open) {
    const offers = moveOffers({ game: g, styles }, c), [offer] = offers.filter(({ why }) => why === null);
    if (!offer || offers.length - 1 !== offers.filter(({ why }) => why !== null).length) continue;
    if (offer.fee && offer.usual.why === null && offer.note?.why === null) {
      return { move: { kind: 'move', case: c.id, to: offer.to }, usual: offer.usual.gain, note: offer.note.gain };
    }
  }
  return null;
}

// Расписка дана первым ходом, соседи сходили — мой второй ход, и срок в нём. wanted получает
// партию и открытые дела кредитора; bots — сколько соседей.
const owing = (what, wanted, bots = 3) => () => search(what, (seed) => {
  const { game, styles } = createParty(bots + 1, seed), first = toFirstTurn(game, styles);
  const terms = isMyTurn(first) && bothTerms(first, styles);
  if (!terms) return null;
  const given = playOn(act(first, { ...terms.move, note: true }), styles), g = toMine(act(given, { kind: 'end' }), styles);
  if (!isMyTurn(g) || g.quarter !== 2 || g.turn.actions !== 3 || g.districts[ME].branded) return null;
  const { open } = g.districts[terms.move.to], more = open.length ? wanted(g, open, styles) : null;
  return more ? { bots, ...terms, open: open.map((c) => c.id), last: open.find((c) => c.thickness - c.signs === 1)?.id ?? null, ...(more === true ? {} : more) } : null;
});
const penaltyAfter = (g) => {
  const e = act(g, { kind: 'end' }).log.slice(g.log.length).find((one) => one.kind === 'sued' && one.seat === ME);
  return e ? g.rules.penalty[e.card].kind : null;
};
const signsNeeded = (g) => workplaces(g, ME).flat().reduce((sum, c) => sum + c.thickness - c.signs, 0);

// Подписи не поставил я, а потом — мне: дальше только кончаю ходы и соседям не отказываю, как
// passTurns. Сколько таких ходов до обмана и кто обманул.
function cheatedBoth(due, styles) {
  if (penaltyAfter(due) === null) return null;
  let g = toMine(act(due, { kind: 'end' }), styles);
  for (let turns = 0; isMyTurn(g) && g.quarter < g.rules.quarters; turns++) {
    const suit = g.log.find((e) => e.kind === 'sued' && e.to === ME);
    if (suit) return { turns, rival: suit.seat };
    g = toMine(act(g, { kind: 'end' }), styles);
  }
  return null;
}

export const BARGAINS = {
  both: () => search('два условия', (seed) => {
    const { game, styles } = createParty(4, seed), found = bothTerms(toFirstTurn(game, styles), styles);
    return found && { bots: 3, ...found };
  }),
  // Одной подписи не хватает: поставлю — зверь уедет с участка кредитора.
  pay:   owing('подпись по расписке', (g, open) => open.length <= 2 && open.some((c) => c.thickness - c.signs === 1)),
  many:  (bots) => owing('много дел у кредитора', () => true, bots)(),
  cheat: owing('обман нарочно', (g) => penaltyAfter(g) === 'freeze' && signsNeeded(g) > 0),
  spent: owing('действия потрачены', (g) => penaltyAfter(g) !== null && signsNeeded(g) >= g.turn.actions && workplaces(g, ME)[0].length > 1),
  // Обманул сам и был обманут — в одной партии.
  mutual: owing('обман с обеих сторон', (g, _, styles) => cheatedBoth(g, styles)),
  // Сосед, который ходит прямо передо мной, расписку дал и подписи не поставил.
  wronged: () => search('обманули меня', (seed) => {
    const asked = notedAsk(seed);
    if (asked?.from !== 3) return null;
    const g = toMine(agreed(asked), asked.styles);
    return isMyTurn(g) && g.quarter === 2 && cheatedMe(g, 3) ? { bots: 3, from: 3 } : null;
  }),
  // …а этот во втором квартале ходит первым: после него — ещё двое, и до моего хода меня ни о чём
  // не спросят.
  wrongedEarly: () => search('обманул не последний передо мной', (seed) => {
    const asked = notedAsk(seed);
    if (asked?.from !== 1) return null;
    let g = agreed(asked);
    while (!waitsForMe(g)) g = playOn(g, asked.styles);
    // С приказами мой ход начинается с вопроса, какой взять.
    return (isMyTurn(g) || myTakeAsk(g)) && g.quarter === 2 && cheatedMe(g, asked.from) ? { bots: 3, from: asked.from } : null;
  }),
  asked: () => search('просьба под расписку', (seed) => {
    const asked = notedAsk(seed);
    return asked && paysFee(asked.g, asked.styles[asked.from - 1]) ? { bots: 3, from: asked.from } : null;
  }),
  // Советчик за партию и даёт расписку, и берёт её, и платит.
  watch: () => search('советчик с расписками', (seed) => {
    const { log } = endByAdvice(seed, 2), given = log.filter((e) => e.kind === 'moved' && e.note);
    return given.some((e) => e.seat === ME) && given.some((e) => e.to === ME) && log.some((e) => e.kind === 'repaid' && e.seat === ME) ? { bots: 2 } : null;
  }),
};

// ---------- Партия, начатая до расписок ----------

// Запись — какой её оставила бы прошлая сборка: ни ключа, ни колоды «Взыскания», ни чисел
// расписки, ни полей долга и слова. Выполняется в странице, пока о расписках в партии ещё не
// вспоминали: до первого хода обе сборки пишут одно и то же.
export function beforeNotes() {
  const record = JSON.parse(localStorage.getItem('ou_game')), { game } = record.value, { rules } = game;
  delete rules.options.notes;
  delete rules.penalty;
  for (const name of ['noteCut', 'suitFee', 'suitGain', 'suitLastFee', 'penaltyFee', 'penaltyGain', 'penaltyVetoQuarters']) delete rules.numbers[name];
  for (const d of game.districts) {
    delete d.owes;
    delete d.branded;
  }
  delete game.words;
  localStorage.setItem('ou_game', JSON.stringify(record));
}

// То же с приказами: записи, начатой до них, — ни ключа, ни колоды, ни их чисел, ни руки.
export function beforeCards() {
  const record = JSON.parse(localStorage.getItem('ou_game')), { game } = record.value, { rules } = game;
  delete rules.options.cards;
  delete rules.orders;
  for (const name of ['handLimit', 'boardSize', 'orderQuarters', 'backdateFee', 'tripSigns', 'certificateSigns', 'voidSeals', 'candyCut', 'candySeals', 'seizeSeals']) delete rules.numbers[name];
  for (const name of ['inbox', 'board', 'discard']) delete game[name];
  if (game.turn) delete game.turn.played;
  for (const d of game.districts) delete d.hand;
  localStorage.setItem('ou_game', JSON.stringify(record));
}

// ---------- Карта квартала и личный план ----------

function search(what, look) {
  for (let seed = 1; seed <= 20_000; seed++) {
    const found = look(seed);
    if (found) return { seed, ...found };
  }
  throw new Error(`${what}: не нашлось ни на одном зерне`);
}
const cardOf = (g) => (g.event === null ? null : g.rules.events[g.event]);

// Первый квартал с рисковой картой: человек ввязался; wanted получает партию после броска.
const gamble = (wanted) => () => search('рисковая карта', (seed) => {
  const { game, styles } = createParty(3, seed);
  if (!myRiskAsk(game)) return null;
  const rolled = act(game, { kind: 'risk', take: true });
  const after = openQuarter(rolled, styles);
  return wanted(rolled, after.log.slice(game.log.length)) ? { bots: 2, card: cardOf(game) } : null;
});
const botRisks = (log) => log.some((e) => e.kind === 'riskAnswer' && e.seat !== ME && e.take);
const firstCard = (event, wanted = any) => () => search(event, (seed) => {
  const { game } = createParty(3, seed), card = cardOf(game);
  return card.kind === 'calm' && card.event === event && wanted(game) ? { bots: 2 } : null;
});

export const QUARTERS = {
  // Второй квартал: мой жилец стал «лишним», а чьё-то дело — законным. Первый ход — без подписей.
  redaction: () => search('новая редакция', (seed) => {
    const { game, styles } = createParty(3, seed);
    if (!isMyTurn(game)) return null;
    const g = playToMe(act(game, { kind: 'end' }), styles);
    const changes = g.quarter === 2 ? g.log.filter((e) => e.kind === 'redaction' && e.extra.length) : [];
    const mine = changes.find((e) => e.seat === ME);
    return mine ? { bots: 2, extra: mine.extra } : null;
  }),
  risk:      gamble((g, log) => !mySealAsk(g) && has(log, 'rollResult').success && botRisks(log)),
  riskSeal:  gamble((g) => mySealAsk(g) !== null),
  riskLost:  gamble((g, log) => !mySealAsk(g) && !has(log, 'rollResult').success),
  seals:     firstCard('seals'),
  short:     firstCard('short'),
  arrivals:  firstCard('arrivals'),
  amnesty:   firstCard('amnesty'),
  jubilee:   firstCard('jubilee', (g) => workplaces(g, ME).flat().some((c) => c.thickness === 3)),
  // Двое с привычкой плана, и подписей хватает на первом же ходу.
  plan: () => search('личный план', (seed) => {
    const { game } = createParty(3, seed);
    if (!isMyTurn(game)) return null;
    const fit = workplaces(game, ME).flat().filter((c) => c.habits.includes(game.districts[ME].plan));
    const [a, b] = fit.sort((x, y) => x.thickness - y.thickness);
    return b && a.thickness + b.thickness <= game.turn.actions
      ? { bots: 2, signs: [a, b].flatMap((c) => Array.from({ length: c.thickness }, () => c.id)), fit: fit.map((c) => c.id) } : null;
  }),
};

// ---------- Приписки, кляуза и проверка ----------

const mayReply = (g) => (myConsentAsk(g) ? { kind: 'consent', answer: 'accept' } : myRiskAsk(g) ? { kind: 'risk', take: false }
  : myTakeAsk(g) ? { kind: 'take', place: null } : null);

// До своего хода или до вопроса о печати — так же, как прогон жмёт кнопки: соседям не
// отказывает, в риск не ввязывается, приказ берёт вслепую.
function toMine(game, styles) {
  let g = game;
  while (!g.result && !isMyTurn(g)) {
    const move = mayReply(g);
    if (move) g = act(g, move);
    else if (waitsForMe(g)) return g;
    else g = playOn(g, styles);
  }
  return g;
}

// Жалоба, которая кончается как нужно; до неё — turns пустых своих ходов.
const complaint = (bots, safe, wanted) => () => search('кляуза', (seed) => {
  const { game, styles } = createParty(bots + 1, seed);
  let g = toMine(game, styles);
  for (let turns = 1; turns <= 4; turns++) {
    if (!isMyTurn(g)) return null;
    g = toMine(act(g, { kind: 'end' }), styles);
    for (let target = 1; target <= bots; target++) {
      const move = { kind: 'complaint', target, safe };
      if (!isMyTurn(g) || whyNot(g, move)) continue;
      const after = playOn(act(g, move), styles);
      if (wanted(after, after.log.slice(g.log.length))) return { bots, move, turns };
    }
  }
  return null;
});

const folderTurn = (g) => (whyNot(g, { kind: 'folder' }) ? g : act(g, { kind: 'folder' }));

export const PAPERS = {
  first: () => search('первый ход', (seed) => (isMyTurn(createParty(3, seed).game) ? { bots: 2 } : null)),
  onReport: (bots) => complaint(bots, false, (_, log) => has(log, 'auditResult')?.caught === true)(),
  // Не хватило одного; доплатим — в сейфе папка.
  onSafe: complaint(3, true, (g) => mySafeAsk(g) !== null && g.districts[mySafeAsk(g).target].safe > 0),
  onEmpty: complaint(3, true, (_, log) => has(log, 'safeOpened')?.lost === 0),
  // Каждый свой ход — папка в отчёт; turns — сколько ходов до кляузы, от которой можно отбиться.
  defence: () => search('проверка с печатью', (seed) => {
    const { game, styles } = createParty(4, seed);
    let g = toMine(game, styles);
    for (let turns = 0; isMyTurn(g); turns++) {
      g = toMine(act(folderTurn(g), { kind: 'end' }), styles);
      if (myAuditAsk(g)) return myAuditAsk(g).by === null ? null : { bots: 3, turns: turns + 1 };
    }
    return null;
  }),
  // Папка в отчёт каждый ход, от проверок отбиваюсь; на самой сверке меня ни о чём не спросят.
  final: (bots) => search('годовая сверка', (seed) => {
    const { game, styles } = createParty(bots + 1, seed);
    let g = toMine(game, styles);
    while (g.quarter < g.rules.quarters) {
      g = toMine(act(...(myAuditAsk(g) ? [g, { kind: 'seal', use: true }] : [folderTurn(g), { kind: 'end' }])), styles);
    }
    const audits = g.log.slice(g.log.map((e) => e.kind).lastIndexOf('quarter')).filter((e) => e.kind === 'audit');
    return isMyTurn(g) && audits.length >= Math.min(bots + 1, 3) ? { bots } : null;
  }),
};

// ---------- Приказы ----------

// Мой ход, а у соседа на руке один открытый приказ и один закрытый, другого вида; до него — turns
// пустых своих ходов.
export const rivalHands = () => search('чужая рука', (seed) => {
  const { game, styles } = partyWithOrders(4, seed);
  let g = toMine(game, styles);
  for (let turns = 0; isMyTurn(g) && g.quarter <= 4; turns++) {
    for (let seat = 1; seat < 4; seat++) {
      const { open } = handView(g, ME, seat), [secret] = handView(g, seat, seat).secret;
      if (open.length === 1 && secret && secret !== open[0]) return { bots: 3, turns, seat, open: open[0], secret };
    }
    g = toMine(act(g, { kind: 'end' }), styles);
  }
  return null;
});

// Партия с приказами, где советчик берёт и с Доски, и вслепую, а потом играет — два разных приказа.
export const orderAdvice = () => search('советчик с приказами', (seed) => {
  const log = endByAdvice(seed, 2, partyWithOrders).log.filter((e) => e.seat === ME), kinds = new Set(log.map(({ kind }) => kind));
  return kinds.has('took') && kinds.has('tookBlind') && new Set(log.flatMap((e) => (e.kind === 'played' ? [e.order] : []))).size > 1 ? { bots: 2 } : null;
});

// Кончать ходы, пока не спросят, какой приказ взять.
export async function toTake(game) {
  for (let left = 200; left; left--) {
    const now = await nowOn(game);
    if (now.window === 'takeBlind') return;
    if (now.window) await game.click(`#${now.window}`);
    else if (now.mine) await passTurn(game);
    else await hurryOn(game);
  }
  throw new Error('о приказе не спросили');
}

// Мой ход наступает сам, «Дальше» не жмут; начался он с вопроса о приказе — берём вслепую.
export async function seeMyTurn(game) {
  await game.see('#endTurn, #takeBlind');
  if (await game.has('#takeBlind')) await game.click('#takeBlind');
  await game.see('#endTurn');
}

// Что не так с окном «взять». Выполняется в странице: касание мельче 48 точек, правило длиннее
// двух строк, слово разорвано, поля над листом не видно, есть как закрыть.
export function takeFaults(lines) {
  const out = [], sheet = document.getElementById('window'), frame = sheet.getBoundingClientRect();
  for (const node of sheet.querySelectorAll('button')) {
    const box = node.getBoundingClientRect();
    if (Math.min(box.width, box.height) < 47.9) out.push(`${node.id} мельче 48: ${Math.round(box.width)} × ${Math.round(box.height)}`);
    if (!/^take/.test(node.id)) out.push(`лишняя кнопка ${node.id}`);
    const words = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text; (text = words.nextNode());) {
      for (const { index, 0: word } of text.data.matchAll(/[\p{L}\p{N}]+/gu)) {
        const range = document.createRange();
        range.setStart(text, index);
        range.setEnd(text, index + word.length);
        const at = [...range.getClientRects()].filter((r) => r.width);
        if (new Set(at.map((r) => Math.round(r.top))).size > 1) out.push(`слово «${word}» разорвано`);
        if (at.some((r) => r.left < box.left || r.right > box.right)) out.push(`слово «${word}» вылезло из кнопки`);
      }
    }
  }
  const rule = sheet.querySelector('.order-rule');
  if (rule) {
    const rows = Math.round(rule.getBoundingClientRect().height / parseFloat(getComputedStyle(rule).lineHeight));
    if (rows > lines) out.push(`правило в ${rows} строки`);
  }
  const tops = [...sheet.querySelectorAll('.order-board .order')].map((node) => Math.round(node.getBoundingClientRect().top));
  if (tops.length === 3 && new Set(tops).size === 2) out.push('карты Доски: две в ряд и одна под ними');
  if (sheet.scrollWidth > sheet.clientWidth) out.push('прокрутка вбок');
  const map = document.querySelector('.map-box').getBoundingClientRect();
  if (frame.top - map.top < 40 && frame.left - map.left < 120) out.push('поля под листом не видно');
  return out;
}

// Мой ход с такими приказами и делами: стол разложен в записи партии, её открывают заново. hands и
// open — по местам, veto — моё; в этом ходу ещё ничего не сделано. «Лишний» с привычками LOUD — у
// всех: их и дают делам. hosts — у кого такой зверь законен; refused — мне уже отказали; asks —
// ход соседа, и он просит меня приказом: { from, case, order }.
export const LOUD = ['tail', 'sleep'];
export async function layOrders(game, { hands = {}, open = {}, zone = null, veto = {}, seals = 2, hosts = [], refused = false, asks = null }) {
  await game.page.evaluate((loud, next) => {
    const record = JSON.parse(localStorage.getItem('ou_game')), { game: g } = record.value, full = (c) => ({ habits: loud, signs: 0, ...c });
    g.districts.forEach((d, seat) => {
      d.hand = (next.hands[seat] ?? []).map((order) => (typeof order === 'string' ? { order, open: false } : order));
      d.bans = next.hosts.includes(seat) ? ['whistle', 'burrow'] : [...loud];
      Object.assign(d, { owes: null, hosted: 0, branded: false, seals: 1 });
      if (next.open[seat]) d.open = next.open[seat].map(full);
    });
    Object.assign(g.districts[0], { veto: next.veto, seals: next.seals, streak: 0, plan: null });
    if (next.zone) g.zones[0] = next.zone.map(full);
    Object.assign(g.turn, { seat: 0, actions: 3, signed: 0, specials: [], clean: true, refused: next.refused, played: null });
    g.ask = { kind: 'turn', seat: 0 };
    if (next.asks) {
      g.turn.seat = next.asks.from;
      g.ask = { kind: 'consent', seat: 0, ...next.asks };
      g.queue = g.queue.filter((step) => step.seat !== next.asks.from);
    }
    localStorage.setItem('ou_game', JSON.stringify(record));
  }, LOUD, { hands, open, zone, veto, seals, hosts, refused, asks });
  await game.page.reload();
  await game.see('#yard-0');
}
// Раскрыть свой приказ и нажать «Сыграть».
export async function playOrder(game, i = 0) {
  await look(game, 'place-d0');
  await game.click(`#order-${i}`);
  await game.click(`#playOrder-${i}`);
}
// Что не так с ответами друг под другом: какие видны на листе целиком и сказано ли, что ниже есть
// ещё. Выполняется в странице.
export function optionsNow() {
  const sheet = document.querySelector('.panel-body').getBoundingClientRect(), all = [...document.querySelectorAll('.option')];
  const whole = all.filter((node) => { const box = node.getBoundingClientRect(); return box.top >= sheet.top - 1 && box.bottom <= sheet.bottom + 1; });
  return { all: all.length, whole: whole.length, more: document.getElementById('panel').classList.contains('more') };
}
// Три условия: «Не сейчас» ниже края листа — и об этом сказано. Выполняется в странице.
export function belowNow() {
  const below = document.getElementById('mapNo').getBoundingClientRect().bottom > document.querySelector('.panel-body').getBoundingClientRect().bottom + 2;
  return { below, more: document.getElementById('panel').classList.contains('more') };
}
export const gameNow = (game) => game.page.evaluate(() => JSON.parse(localStorage.getItem('ou_game')).value.game);

// Карта квартала на самой карте: касаются ли слова названия рисунка. Выполняется в странице.
export function cardFaults() {
  const card = document.querySelector('.event-card'), art = card.querySelector('.event-art').getBoundingClientRect(), all = card.getBoundingClientRect();
  return [...card.querySelectorAll('text.strong')].flatMap((node) => {
    const box = node.getBoundingClientRect();
    return [...(box.left < art.right && art.left < box.right && box.top < art.bottom && art.top < box.bottom ? [`«${node.textContent}» заходит на рисунок на ${(art.right - box.left).toFixed(1)}`] : []),
      ...(box.right > all.right - 2 ? [`«${node.textContent}» за краем карты`] : [])];
  });
}

// Закончить ход, даже если есть что подписать.
export async function passTurn(game) {
  for (;;) {
    const now = await nowOn(game);
    if (now.asking) return game.click('#endAnyway');
    if (!now.mine || now.window) return;
    await game.click('#endTurn');
    await sleep(50);
  }
}

// До своего хода: карты читает, соседям не отказывает, от проверки отбивается; asked —
// остановиться на вопросе проверки.
export async function toMyTurn(game, asked = false) {
  for (let left = 120; left; left--) {
    const { mine, window: shown } = await nowOn(game);
    if ((asked && shown === 'payAudit') || (mine && !shown)) return;
    if (shown) await game.click(`#${shown}`);
    else await hurryOn(game);
  }
  throw new Error('свой ход не наступил');
}

export async function passTurns(game, turns) {
  for (let i = 0; i < turns; i++) {
    await passTurn(game);
    await toMyTurn(game);
  }
}

// Приписать и пожаловаться — жетонами карты.
export async function openFolder(game) {
  await look(game, 'place-d0');
  await game.click('#go-folder');
  await seeStep(game, 'folder');
}
export async function openComplaint(game, seat) {
  await look(game, `place-d${seat}`);
  await game.click('#go-complaint');
  await seeStep(game, 'complaint');
}

// Свои ходы, в каждом — папка в отчёт.
export async function writeFolders(game, turns, asked = false) {
  for (let i = 0; i < turns; i++) {
    await openFolder(game);
    await game.click('#toReport');
    await passTurn(game);
    await toMyTurn(game, asked);
  }
}

// Приписчик доигрывает до карты «Годовая сверка».
export async function toFinalAudit(game) {
  for (;;) {
    const [now, , all] = (await nowOn(game)).quarter.split(' ');
    if (Number(now) === Number(all) - 1) break;
    await writeFolders(game, 1);
  }
  await openFolder(game);
  await game.click('#toReport');
  await passTurn(game);
  for (let left = 120; left; left--) {
    const { waiting, window: shown } = await nowOn(game);
    if (shown === 'closeCard' && await game.has('#checks')) return;
    if (shown) await game.click(`#${shown}`);
    else if (waiting) await hurryOn(game);
  }
  throw new Error('годовая сверка не открылась');
}

// «Закончить ход», пока не спросят об оставшихся действиях: в первые полсекунды хода
// кнопка не слушает.
export async function askToEnd(game) {
  for (let left = 40; !(await nowOn(game)).asking; left--) {
    if (!left) throw new Error('вопроса об оставшихся действиях нет');
    await game.click('#endTurn');
    await sleep(50);
  }
}

export async function endTurn(game) {
  await askToEnd(game);
  await game.click('#endAnyway');
}

// Кнопки листа — запасной путь; главный — жетоны карты.
export const OPENER = { force: (m) => `#force-${m.case}`, meeting: () => '#meeting-0', raid: (m) => `#raid-${m.zone}` };

// До первого хода; unread — остановиться на карте квартала. Новичку советчика предлагают
// сразу, а шагам прогона он нужен не всем: кому нужен — просят сами.
export async function startParty(game, bots, { unread = false, adviser = false, own = null, watch = false } = {}) {
  await game.click('#newGame');
  await game.click(`#bots${bots}`);
  if (await game.page.evaluate(() => document.getElementById('adviser').checked) !== adviser) await game.click('#adviser');
  if (watch) await game.click('#watch');
  if (own !== null) await game.click(`#own${own}`);
  await game.click('#start');
  await game.see('#yard-0');
  if (watch) await sleep(520);              // полоса встала под палец и ещё не слушает
  else if (!unread) await readCard(game);
}

// С карты — до окна «что на кону»; дела собрания выбраны.
export async function openRisk(game, move) {
  if (move.kind === 'force') {
    await choose(game, move.case);
    await game.click('#go-force');
  } else if (move.kind === 'raid') {
    await look(game, `place-z${move.zone}`);
    await game.click('#go-raid');
  } else {
    await look(game, 'place-d0');
    await game.click('#go-meeting');
    if (await game.has('#asked')) {         // подходящих больше двух — отмечаем на карте
      for (const id of move.cases) await game.click(`#piece-${id}`);
      await game.click('#gatherGo');
    }
  }
  await seeStep(game, 'stakes');
}

// Переселить или переслать с листа, через окно со списком соседей.
export async function openDeal(game, { kind, case: id }) {
  await choose(game, id);
  await game.click(`#${kind}-${id}`);
  await seeStep(game, kind);
}

// Другой экран: карта рисуется заново в следующем кадре.
export async function resizeTo(game, width, height, mobile = true) {
  await game.page.resize(width, height, mobile);
  await game.page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done(null))); }));
}

// Крупный шрифт телефона: всё, что меряно им, растёт.
export async function largeType(game, on) {
  await game.page.evaluate((size) => { document.documentElement.style.fontSize = size; }, on ? '130%' : '');
  await game.page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done(null))); }));
}

// Что не так с кнопками, между которыми выбирают: на листе — обе видны целиком и не закрывают
// зверя, в окне — все три. Выполняется в странице.
export function choiceFaults(ids) {
  const out = [], sheet = document.getElementById('window'), frame = (sheet ?? document.getElementById('panel')).getBoundingClientRect();
  for (const id of ids) {
    const node = document.getElementById(id), box = node.getBoundingClientRect(), x = box.left + box.width / 2;
    if (box.top < frame.top - 1 || box.bottom > frame.bottom + 1 || box.left < frame.left || box.right > frame.right) out.push(`${id} обрезана`);
    if (box.height < 43.9) out.push(`${id} мельче 44 px`);
    if (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1) out.push(`${id}: надпись вылезла`);
    if (![box.top + 3, box.bottom - 3].every((y) => node.contains(document.elementFromPoint(x, y)))) out.push(`${id} закрыта`);
  }
  const beast = document.querySelector('.chosen-token .card-edge')?.getBoundingClientRect(), map = document.querySelector('.map-box').getBoundingClientRect();
  if (!sheet && !beast) out.push('выбранного зверя на карте нет');
  if (!sheet && beast && (beast.top < map.top - 2 || beast.bottom > map.bottom + 2)) out.push('выбранный зверь не виден');
  return out;
}

// Дать расписку первым ходом и дойти до своего второго: срок — в нём.
export async function giveNote(game, { move }) {
  await choose(game, move.case);
  await game.click(`#go-move-${move.to}`);
  await game.click('#noteGo');
  await passTurn(game);
  await toMyTurn(game);
}
// Дел у кредитора ровно столько — в записи партии; её открывают заново. Ответ — их номера.
export async function creditorHas(game, seat, wanted) {
  const ids = await game.page.evaluate((at, n) => {
    const record = JSON.parse(localStorage.getItem('ou_game')), { open } = record.value.game.districts[at];
    open.length = Math.min(open.length, n);
    while (open.length < n) open.push({ id: 9000 + open.length, habits: ['tail', 'sleep'], thickness: 1 + open.length % 3, signs: 0 });
    localStorage.setItem('ou_game', JSON.stringify(record));
    return open.map((c) => c.id);
  }, seat, wanted);
  await game.page.reload();
  await game.see('#yard-0');
  return ids;
}

export const seeStep =(game, step) => game.see(`#window[data-step="${step}"]`);

// Что вылезло: прокрутка вбок, край окна, надпись шире кнопки, кнопка мельче пальца.
// Выполняется в странице.
export function measure() {
  const out  = [];
  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth) out.push(`прокрутка вбок на ${root.scrollWidth - root.clientWidth} px`);
  for (const el of document.querySelectorAll('button, p, h1, h2, h3, li, summary, th, td, .hint, .tab, .chips, .chip, .habit-chip, .gone, .fact, .side, .place-name, .button-note, .verdict, .term span, .articles span, .articles b')) {
    if (el.getClientRects().length === 0) continue;
    const box  = el.getBoundingClientRect();
    const name = `«${el.innerText.trim().slice(0, 40) || el.id}»`;
    // Вкладки зверей листают вбок: за край уходят только они.
    if (!el.closest('.tabs') && (box.left < 0 || box.right > innerWidth)) out.push(`${name} за краем окна`);
    if (el.scrollWidth > el.clientWidth + 1) out.push(`${name} шире своего места`);
    if ((el.tagName === 'BUTTON' || el.tagName === 'SUMMARY') && (el.closest('.field') ? Math.min(box.height, box.width) : box.height) < 43.9) out.push(`${name} мельче 44 px`);
    const card = el.closest('.gone, .came, .offer, .check, .papers, .places > li, .bar')?.getBoundingClientRect();
    if (card && (box.right > card.right + 1 || box.bottom > card.bottom + 1)) out.push(`${name} вылезла из своей карточки`);
  }
  // Название события: слово не рвётся посередине.
  const title = document.querySelector('.card-words b')?.firstChild;
  for (const { index, 0: word } of title?.data.matchAll(/[^\s-]+/g) ?? []) {
    const range = document.createRange();
    range.setStart(title, index);
    range.setEnd(title, index + word.length);
    if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) out.push(`название события: слово «${word}» разорвано`);
  }
  // Карта: видна целиком, подпись не мельче 12 px и не за краем, цель — не мельче пальца.
  const map = document.querySelector('.map-box .map');
  if (map) {
    const { a: scale } = map.getScreenCTM(), all = map.getBoundingClientRect(), place = map.parentNode.getBoundingClientRect();
    if (all.left < 0 || place.top < 0 || all.right > innerWidth + 1 || place.bottom > innerHeight + 1) out.push('карта не помещается в окно');
    // Листается она только на совсем низком экране.
    if (innerHeight >= innerWidth * 1.9 && all.height > place.height + 1) out.push(`карта выше своего места на ${Math.round(all.height - place.height)} px`);
    for (const el of map.querySelectorAll('text')) {
      const { a, b } = el.getScreenCTM(), size = parseFloat(getComputedStyle(el).fontSize) * Math.hypot(a, b), box = el.getBoundingClientRect();
      if (size < 11.95) out.push(`подпись карты «${el.textContent}» — ${size.toFixed(1)} px`);
      if (box.left < all.left - 1.5 || box.right > all.right + 1.5 || box.top < all.top - 2 || box.bottom > all.bottom + 2) out.push(`подпись карты «${el.textContent}» за краем`);
    }
    // Меряем не саму цель, а то, что от неё видно: закрытое другой целью не нажать. Пока на
    // карте жетоны, места под ними заслонены — тогда меряем жетоны и зверей. Открытое место выбрано:
    // его зверей берут по всей его площади, само оно — на вкладке листа.
    const open = document.getElementById('tabPlace')?.dataset.place, pills = [...map.querySelectorAll('.aims .hit')];
    const covered = document.querySelector('.shade, .hint.on-map');
    for (const el of pills.length ? [...pills, ...map.querySelectorAll('.token:not(.chosen-token) .hit')] : map.querySelectorAll('.hit')) {
      let box = el.getBoundingClientRect(), seen = box;
      if (!covered && el.id !== open) {
        if (box.top < place.top || box.bottom > place.bottom) el.scrollIntoView({ block: 'center' });
        box = el.getBoundingClientRect();
        const free = (x, y) => document.elementFromPoint(x, y) === el, step = 4;
        // Самый большой крест из видимых точек: столько у пальца по ширине и по высоте.
        seen = { width: 0, height: 0 };
        for (let y = box.top + 2; y < box.bottom; y += 8) for (let x = box.left + 2; x < box.right; x += 8) {
          if (!free(x, y)) continue;
          let [l, r, t, b] = [x, x, y, y];
          while (l - step >= box.left && free(l - step, y)) l -= step;
          while (r + step <= box.right && free(r + step, y)) r += step;
          while (t - step >= box.top && free(x, t - step)) t -= step;
          while (b + step <= box.bottom && free(x, b + step)) b += step;
          const width = Math.min(box.width, r - l + step), height = Math.min(box.height, b - t + step);
          if (Math.min(width, height) > Math.min(seen.width, seen.height)) seen = { width, height };
          if (Math.min(seen.width, seen.height) >= 43.9) { x = box.right; y = box.bottom; }
        }
      }
      if (Math.min(seen.width, seen.height) < 43.9) out.push(`цель карты ${el.id} — видно ${seen.width.toFixed(0)} × ${seen.height.toFixed(0)} из ${box.width.toFixed(0)} × ${box.height.toFixed(0)}, масштаб ${scale.toFixed(2)}`);
    }
  }
  // Подсказка не заслоняет то, о чём говорит.
  const hint = document.getElementById('hint')?.getBoundingClientRect();
  const aim = document.querySelector('.hinted')?.getBoundingClientRect();
  if (hint && aim && hint.left < aim.right && aim.left < hint.right && hint.top < aim.bottom && aim.top < hint.bottom) {
    out.push('подсказка заслоняет то, о чём говорит');
  }
  if (hint && (hint.left < 0 || hint.right > innerWidth || hint.top < 0 || hint.bottom > innerHeight)) out.push('подсказка за краем окна');
  // Окно поверх поля прокручивается вниз, но не вбок, и не выше экрана.
  const sheet = document.getElementById('window');
  if (sheet && sheet.scrollWidth > sheet.clientWidth) out.push(`окно: прокрутка вбок на ${sheet.scrollWidth - sheet.clientWidth} px`);
  if (sheet && (sheet.getBoundingClientRect().top < 0 || sheet.getBoundingClientRect().bottom > innerHeight)) out.push('окно выше экрана');
  // Кнопки одного ряда — одной высоты.
  for (const row of document.querySelectorAll('.bar-buttons, .choices, .answers, .pair')) {
    const heights = [...row.children].map((b) => Math.round(b.getBoundingClientRect().height));
    if (Math.max(...heights) - Math.min(...heights) > 1) out.push(`кнопки ряда разной высоты: ${heights.join(', ')}`);
  }
  return out;
}
