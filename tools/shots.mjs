// npm run shots — снимки экранов в shots/ (в репо не кладутся) при ширине 360, 390,
// 844 (телефон боком) и 1280. Заодно замер: прокрутка вбок или вылезшая надпись — код выхода 1.
import fs from 'node:fs';
import path from 'node:path';
import { EVENTS } from '../src/data/events.ts';
import { HABIT_IDS } from '../src/data/habits.ts';
import { createParty, isMyTurn, ME } from '../src/party.ts';
import { BEASTS, beastOf } from '../src/ui/beasts.ts';
import { launch, sleep } from './browser.mjs';
import { createRoom, invited, now, phone, playUntil, setNet, typeIn } from './room-play.mjs';
import { startRooms } from './room-server.mjs';
import {
  BARGAINS, askToEnd, choiceFaults, creditorHas, giveNote, largeType, toMyTurn,
  DEALS, PAPERS, QUARTERS, RISKS, ROOT, choose, endTurn, hurryOn, litPlaces, look, measure, motionOver, nowOn, openComplaint, openDeal,
  openFolder, openGame as open, openRisk, passTurns, pieceId, playByAdvice, playToReport, quietRound, readCard,resizeTo, seeStep, serve, sign, startParty, toFinalAudit, watchSteps,
  belowNow, unfoldRules,
  cardFaults, layOrders, orderAdvice, playOrder, rivalHands, takeFaults, toTake, withSeed, writeFolders,
} from './play.mjs';

const DIR    = path.join(ROOT, 'shots');
const SHOTS  = [[360, 740, true], [390, 844, true], [844, 390, true], [1280, 800, false]];
const NARROW = [[320, 640, true], ...SHOTS];  // расписки: слов много, самый узкий телефон — тоже снимком
const WIDTHS = [[320, 640, true], [360, 640, true], [740, 360, true], [800, 600, false], [768, 1024, true], [1920, 1080, false]];   // только замер
const SEED   = 7;                           // партии на снимках всегда одни и те же

const problems = [];
// Подсказки — только на своих снимках: на остальных они заслоняли бы карту.
const noHints = () => localStorage.setItem('ou_hints', '{"seen":[],"off":true}');
const openGame = (context, url, options) => open(context, url, { setup: noHints, ...options });

async function fits(game, name, width) {
  for (const what of await game.page.evaluate(measure)) problems.push(`${name}, ширина ${width}: ${what}`);
}

async function shoot(game, name, sizes = SHOTS) {
  await game.page.evaluate(() => document.fonts.ready.then(() => null));
  for (const [width, height, mobile] of WIDTHS) {
    await resizeTo(game, width, height, mobile);
    await fits(game, name, width);
  }
  for (const [width, height, mobile] of sizes) {
    await resizeTo(game, width, height, mobile);
    await game.page.evaluate(() => window.scrollTo(0, 0));
    await fits(game, name, width);
    // Страница — целиком, а поле — как есть: оно всегда ростом с экран.
    const all = await game.has('.map-box') ? height : await game.page.evaluate(() => document.documentElement.scrollHeight);
    await resizeTo(game, width, Math.max(height, all), mobile);
    await game.page.screenshot(path.join(DIR, `${name}-${width}.png`));
  }
  await resizeTo(game, 390, 844, true);
  console.log(`✓ ${name}`);
}

// Подсказка — как она видна в окне телефона, а не на странице целиком; замер — на всех ширинах.
async function shootHint(game, name) {
  await game.see('.hinted');
  for (const [width, height, mobile] of [...WIDTHS, ...SHOTS]) {
    await resizeTo(game, width, height, mobile);
    await game.see('#hint');                 // встаёт на место заново
    await fits(game, name, width);
    if (SHOTS.some(([one]) => one === width)) await game.page.screenshot(path.join(DIR, `${name}-${width}.png`));
  }
  console.log(`✓ ${name}`);
}

// Первая партия: подсказки по очереди. И «Что нового», и «Правила» — свёрнутые и раскрытые.
async function firstParty(context, url) {
  const game = await open(context, withSeed(url, SEED));
  await game.click('#news');
  await shoot(game, 'news');
  await game.click('#back');
  await game.click('#rules');
  await shoot(game, 'rules');
  await unfoldRules(game);
  await shoot(game, 'rules-open');
  await game.click('#back');
  await startParty(game, 3);
  await shootHint(game, 'hint-first');
  await game.click('#turnLine');
  for (const name of ['hint-sign', 'hint-zone']) {
    await game.click(`#${(await nowOn(game)).toSign}`);
    await shootHint(game, name);
  }
  // Два слова, которые объясняют при первой встрече, — как только до них дошло.
  for (const id of ['thick', 'special']) {
    const now = () => game.page.evaluate(() => document.getElementById('hint')?.dataset.hint);
    await playToReport(game, async () => (await now()) !== id);
    await shootHint(game, `hint-${id}`);
  }
  problems.push(...game.page.errors.map((e) => `консоль: ${e}`));
  await game.page.close();
}

// Поле посреди партии: свой ход третьего квартала, подписи — до первого убывшего.
async function field(game, bots) {
  await game.click('#newGame');
  await game.click(`#bots${bots}`);
  await game.click('#start');
  await game.see('#yard-0');
  await playToReport(game, async (now) => !now.quarter.startsWith('3'));
  await shoot(game, `field-${bots + 1}`);
  while (!(await game.has('.gone'))) {
    const { toSign } = await nowOn(game);
    if (!toSign) break;
    await sign(game, pieceId(toSign));
  }
  await sleep(1200);                        // чемодан доехал
  await shoot(game, `field-gone-${bots + 1}`);
}

// Окно поверх поля: на снимке — целиком, даже если на телефоне оно прокручивается.
async function shootWindow(game, name, sizes = SHOTS) {
  await game.page.evaluate(() => document.fonts.ready.then(() => null));
  await sleep(600);                         // чемоданы доехали, кнопки ожили
  for (const [width, height, mobile] of [...WIDTHS, ...SHOTS]) {
    await resizeTo(game, width, height, mobile);
    await fits(game, name, width);
  }
  for (const [width, height, mobile] of sizes) {
    await resizeTo(game, width, height, mobile);
    const all = await game.page.evaluate(() => document.getElementById('window').scrollHeight + 40);
    await resizeTo(game, width, Math.max(height, all), mobile);
    await game.page.screenshot(path.join(DIR, `${name}-${width}.png`));
  }
  await resizeTo(game, 390, 844, true);
  console.log(`✓ ${name}`);
}

// Рискованный ход: окно до броска, вопрос о печати (если есть) и итог.
async function risk(context, url, what, names) {
  const { seed, bots, move } = RISKS[what]();
  const game = await openGame(context, withSeed(url, seed));
  await startParty(game, bots);
  if (names.gather) {                       // кого собрать: отмечен один из зверей
    await look(game, 'place-d0');
    await game.click('#go-meeting');
    await game.click(`#piece-${move.cases[0]}`);
    await shoot(game, names.gather);
    await game.click('#mapNo');
  }
  await openRisk(game, move);
  if (names.stakes) await shootWindow(game, names.stakes);
  await game.click('#throw');
  if (names.seal) {
    await seeStep(game, 'seal');
    await shootWindow(game, names.seal);
  }
  if (names.outcome) {
    await seeStep(game, 'outcome');
    await game.page.waitFor('дела ушли', () => document.querySelector('.leaver.waiting') === null);
    await shootWindow(game, names.outcome);
  }
  if (names.after) {
    await game.click('#closeWindow');
    await sleep(1200);
    await motionOver(game);
    await shoot(game, names.after);
  }
  problems.push(...game.page.errors.map((e) => `консоль: ${e}`));
  await game.page.close();
}

// Договор: окно и поле после него.
async function deal(context, url, what, name, after) {
  const { seed, bots, move } = DEALS[what]();
  const game = await openGame(context, withSeed(url, seed));
  await startParty(game, bots);
  if (move) {
    // Главное на карте: выбран зверь — видно, куда его можно деть.
    await choose(game, move.case);
    if (after) await shoot(game, `map-${what}`);
    if (!(await litPlaces(game))) problems.push(`map-${what}: ничего не светится`);
    if (what === 'move') {                   // навели на соседа: слова на листе, жетон крупнее
      await game.click(`#place-d${move.to}`);
      await game.see('#pointed');
      await shoot(game, 'map-pointed');
      await look(game, 'place-d0');
    }
    await openDeal(game, move);
  } else {
    await endTurn(game);
    while (!(await nowOn(game)).window) await hurryOn(game);
    await seeStep(game, 'consent');
  }
  await shootWindow(game, name);
  if (after) {
    await game.click(move ? `#to-${move.to}` : '#acceptIt');
    await sleep(1200);
    await shoot(game, after);
  }
  problems.push(...game.page.errors.map((e) => `консоль: ${e}`));
  await game.page.close();
}

const openPapers = async (context, url, { seed, bots }) => {
  const game = await openGame(context, withSeed(url, seed));
  await startParty(game, bots);
  return game;
};
const closePapers = async (game) => {
  problems.push(...game.page.errors.map((e) => `консоль: ${e}`));
  await game.page.close();
};
const still = (game) => game.page.waitFor('строки сверки встали', () =>
  [...document.querySelectorAll('.check')].every((row) => getComputedStyle(row).opacity === '1'));

// Партия приписчика: окна «Приписать» и «Кляуза», поле, годовая сверка и отчёт.
async function faker(url, players) {
  const game = await openPapers(await browser.newContext(), url, PAPERS.final(players - 1));
  await writeFolders(game, 2);
  for (const what of ['folder', 'complaint']) {
    await (what === 'folder' ? openFolder(game) : openComplaint(game, 1));
    await shootWindow(game, `${what}-${players}`);
    await game.click('#notNow');
  }
  await openFolder(game);
  await game.click('#toSafe');
  await look(game, 'place-d0');
  await game.see('#papers');
  await shoot(game, `field-papers-${players}`);
  await closePapers(game);

  const year = await openPapers(await browser.newContext(), url, PAPERS.final(players - 1));
  await toFinalAudit(year);
  await still(year);
  await shootWindow(year, `final-audit-${players}`);
  await playToReport(year);
  await shoot(year, `report-papers-${players}`);
  await closePapers(year);
}

// Моя кляуза: карта проверки, а на сейф — ещё и вопрос о печати.
async function complaint(context, url, { move, turns, ...found }, name) {
  const game = await openPapers(context, url, found);
  await passTurns(game, turns);
  await openComplaint(game, move.target);
  await game.click(`#${move.safe ? 'onSafe' : 'onReport'}-${move.target}`);
  if (move.safe) {
    await seeStep(game, 'safeSeal');
    await shootWindow(game, `${name}-seal`);
    await game.click('#paySeal');
  }
  await seeStep(game, 'check');
  await shootWindow(game, name);
  await game.click('#closeWindow');
  if (move.safe) await shoot(game, `field-${name}`);
  await closePapers(game);
}

async function defence(context, url) {
  const { turns, ...found } = PAPERS.defence();
  const game = await openPapers(context, url, found);
  await writeFolders(game, turns, true);
  await seeStep(game, 'defence');
  await shootWindow(game, 'defence');
  await closePapers(game);
}

const openQuarter = async (context, url, what) => {
  const { seed, bots, ...found } = QUARTERS[what]();
  const game = await openGame(context, withSeed(url, seed));
  await startParty(game, bots, { unread: true });
  return { game, found };
};

// Карта квартала: окно (у рисковой — вопрос), итог риска и поле после неё.
async function quarter(context, url, what, names) {
  const { game, found } = await openQuarter(context, url, what);
  if (what === 'redaction') {               // карта второго квартала
    await readCard(game);
    await endTurn(game);
    while (!(await nowOn(game)).window) await hurryOn(game);
    await game.see('#closeCard');
  }
  if (names.card) await shootWindow(game, names.card);
  if (names.outcome || names.seal) {
    await game.click('#takeRisk');
    await seeStep(game, names.seal ? 'seal' : 'outcome');
    await shootWindow(game, names.seal ?? names.outcome);
    if (names.after) await game.click('#closeWindow');
  } else if (names.after) await readCard(game);
  for (const id of found.signs ?? []) await sign(game, id);
  if (names.after) {
    await sleep(1200);
    await shoot(game, names.after);
  }
  problems.push(...game.page.errors.map((e) => `консоль: ${e}`));
  await game.page.close();
}

// Советчик: партия по советам, по снимку на каждый вид вопроса и на выбранного зверя.
async function adviser(context, url) {
  const game = await openGame(context, withSeed(url, SEED)), shown = new Set();
  await startParty(game, 3, { adviser: true });
  await playByAdvice(game, async ({ window: where, target }) => {
    const name = where ?? (/^go-/.test(target) ? 'chosen' : target === 'endTurn' ? 'end' : 'field');
    if (!target || shown.has(name)) return;
    shown.add(name);
    await (where ? shootWindow : shoot)(game, `advice-${name}`);
  });
  problems.push(...game.page.errors.map((e) => `консоль: ${e}`));
  await game.page.close();
}

// Наблюдение: на паузе, с ходом на листе и в каждом окне первых трёх кварталов; первое поле — ещё и в тёмной теме.
async function watch(context, url) {
  const game = await openGame(context, withSeed(url, SEED)), shown = new Set();
  await startParty(game, 3, { watch: true });
  await game.click('#watchPause');
  await watchSteps(game, async ({ window: where, plan, quarter }) => {
    if (/^Квартал 4/.test(quarter)) return false;
    const name = where ?? (plan ? 'field' : 'rival');
    if (shown.has(name)) return;
    shown.add(name);
    await sleep(600);
    await shoot(game, `watch-${name}`);
    if (name !== 'field') return;
    await game.page.media({ 'prefers-color-scheme': 'dark' });
    await shoot(game, 'watch-dark');
    await game.page.media({ 'prefers-color-scheme': 'light' });
  });
  await closePapers(game);
}

// Движение: кадры хода соседей, без касаний; и поле в тёмной теме.
async function moving(context, url) {
  const { seed, bots } = quietRound();        // просьба соседа остановила бы круг
  const game = await openGame(context, withSeed(url, seed), { width: 360, height: 740 });
  await startParty(game, bots);
  await endTurn(game);
  for (let frame = 1; frame <= 4; frame++) {
    await game.page.waitFor('карта движется', () => document.querySelector('.fx').childNodes.length > 0);
    await sleep(700);
    await game.page.screenshot(path.join(DIR, `moving-${frame}-360.png`));
    await motionOver(game);
  }
  while (!(await nowOn(game)).mine) {
    if ((await nowOn(game)).window) await readCard(game);
    else await hurryOn(game);
  }
  await game.page.media({ 'prefers-color-scheme': 'dark' });
  await shoot(game, 'field-dark');
  await closePapers(game);
}

// Все звери на карте, и на самом узком телефоне: партия разложена руками и открыта из записи.
const PER_MAP = 8;
async function gallery(context, url) {
  let seed = 1;
  while (!isMyTurn(createParty(4, seed).game)) seed++;
  const { game: g, styles } = createParty(4, seed);
  const pairs = HABIT_IDS.flatMap((a, i) => HABIT_IDS.slice(i + 1).map((b) => [a, b]));
  let id = 0;
  const caseOf = (kind) => {
    for (;;) {
      id++;
      for (const habits of pairs) {
        const c = { id, habits, thickness: 1 + id % 3, signs: 0 };
        if (beastOf(g, c) === kind) return c;
      }
    }
  };
  const game = await openGame(context, url);
  for (let from = 0; from < BEASTS.length; from += PER_MAP) {
    const name = `beasts-${from / PER_MAP + 1}`, cases = BEASTS.slice(from, from + PER_MAP).map(caseOf);
    g.districts.forEach((d, seat) => { d.open = seat === ME ? cases.slice(0, 4) : []; });
    g.zones = [cases.slice(4, 6), cases.slice(6, 8), []];
    await game.page.evaluate((record) => localStorage.setItem('ou_game', record), JSON.stringify({ kind: 1, value: { game: g, styles, read: g.quarter } }));
    await game.page.goto(withSeed(url, from + 1)); // адрес новый — иначе это «обновить», и титула не будет
    await game.click('#resume');
    await game.see('#yard-0');
    const shown = await game.page.evaluate(() => document.querySelectorAll('.live .token').length);
    if (shown !== cases.length) problems.push(`${name}: зверей на карте ${shown} из ${cases.length}`);
    await shoot(game, name);
    await resizeTo(game, 320, 640);
    await game.page.screenshot(path.join(DIR, `${name}-320.png`));
    await game.click(`#piece-${cases[0].id}`); // имя и строка дела — на листе
    await game.page.screenshot(path.join(DIR, `${name}-sheet-320.png`));
  }
  await look(game, 'place-d1');
  await shoot(game, 'rival');
  await closePapers(game);
}

// Договор под расписку: условия на листе и в окне, без печати, просьба соседа и его слово.
// Низкие телефоны, обычный и крупный шрифт — отдельными снимками.
async function bargain(url) {
  const low = async (game, name, ids) => {
    for (const [width, height] of [[320, 568], [360, 640]]) {
      await resizeTo(game, width, height);
      for (const large of [false, true]) {
        await largeType(game, large);
        if (ids.includes('noteGo')) {        // размер меняют до вопроса, а не под ним
          await game.click('#mapNo');
          await game.click(`#go-move-${await game.page.evaluate(() => document.querySelector('[id^="go-move-"]').id.slice(8))}`);
          await game.see('#asked');
        }
        for (const what of await game.page.evaluate(choiceFaults, ids)) problems.push(`${name}, ширина ${width}${large ? ', крупный шрифт' : ''}: ${what}`);
        await game.page.screenshot(path.join(DIR, `${name}-low-${width}${large ? '-large' : ''}.png`));
      }
      await largeType(game, false);
    }
    await resizeTo(game, 390, 844, true);
  };
  const start = async (what, options) => {
    const { seed, bots, ...found } = BARGAINS[what](), game = await openGame(await browser.newContext(), withSeed(url, seed));
    await startParty(game, bots, options);
    return { game, ...found };
  };

  const { game, move } = await start('both');
  const ask = async () => {
    await choose(game, move.case);
    await game.click(`#go-move-${move.to}`);
    await game.see('#asked');
  };
  await ask();
  await low(game, 'note-question', ['dealGo', 'noteGo']);
  await shoot(game, 'note-question', NARROW);
  await game.click('#mapNo');
  await openDeal(game, move);
  await shootWindow(game, 'note-window');
  await game.click('#notNow');
  await game.page.evaluate(() => {
    const record = JSON.parse(localStorage.getItem('ou_game'));
    record.value.game.districts[0].seals = 0;
    localStorage.setItem('ou_game', JSON.stringify(record));
  });
  await game.page.reload();
  await game.see('#yard-0');
  await choose(game, move.case);
  await shoot(game, 'note-pill');
  await ask();
  await low(game, 'note-no-seal', ['dealGo', 'noteGo']);
  await game.click('#noteGo');
  await sleep(1200);
  await shoot(game, 'note-given');
  await closePapers(game);

  // Сосед уже принял зверя: жетон и причина под бледными кнопками — в его роде.
  const taken = await start('both');
  await taken.game.page.evaluate((to) => {
    const record = JSON.parse(localStorage.getItem('ou_game'));
    record.value.game.districts[to].hosted = 1;
    localStorage.setItem('ou_game', JSON.stringify(record));
  }, taken.move.to);
  await taken.game.page.reload();
  await taken.game.see('#yard-0');
  await choose(taken.game, taken.move.case);
  await shoot(taken.game, 'note-taken-pill', NARROW);
  await openDeal(taken.game, taken.move);
  await shootWindow(taken.game, 'note-taken-window', NARROW);
  await closePapers(taken.game);

  const helped = await start('both', { adviser: true });
  await choose(helped.game, helped.move.case);
  await helped.game.click(`#go-move-${helped.move.to}`);
  await low(helped.game, 'note-adviser', ['adviceLine', 'dealGo', 'noteGo']);
  await closePapers(helped.game);

  const asked = await start('asked');
  await endTurn(asked.game);
  while (!(await nowOn(asked.game)).window) await hurryOn(asked.game);
  await seeStep(asked.game, 'consent');
  await low(asked.game, 'note-asked', ['refuseIt', 'feeIt', 'acceptIt']);
  await shootWindow(asked.game, 'note-asked');
  await asked.game.click('#acceptIt');
  await look(asked.game, `place-d${asked.from}`);
  await shoot(asked.game, 'note-word');
  await closePapers(asked.game);

  // Первая партия, первая просьба под расписку: подсказка — в окне, над ответами.
  const { seed, bots } = BARGAINS.asked(), fresh = await open(await browser.newContext(), withSeed(url, seed));
  await startParty(fresh, bots);
  await endTurn(fresh);
  while (!(await nowOn(fresh)).window) await hurryOn(fresh);
  await fresh.see('#window [data-hint="note"]');
  await low(fresh, 'hint-note', ['refuseIt', 'feeIt', 'acceptIt']);
  await shootWindow(fresh, 'hint-note', NARROW);
  await closePapers(fresh);
}

// Долг по расписке: листок и строка, участок кредитора, жетон подписи, вопрос конца хода,
// «Взыскание», клеймо — и обманутый игрок. Кадры движения — подпись и порванный листок.
async function owed(url) {
  const start = async (what, ...args) => {
    const { seed, bots, ...found } = BARGAINS[what](...args), game = await openGame(await browser.newContext(), withSeed(url, seed));
    await startParty(game, bots);
    return { game, ...found };
  };
  const frames = async (game, name) => {
    for (let frame = 1; frame <= 4; frame++) {
      await sleep(frame === 1 ? 250 : 180);
      await game.page.screenshot(path.join(DIR, `${name}-${frame}-390.png`));
    }
    await motionOver(game);
  };
  // Низкие телефоны, обычный и крупный шрифт.
  const low = async (game, name, before = async () => {}) => {
    for (const [width, height] of [[320, 568], [360, 640]]) {
      await resizeTo(game, width, height);
      for (const large of [false, true]) {
        await largeType(game, large);
        await before();
        for (const what of await game.page.evaluate(measure)) if (!large) problems.push(`${name}, ширина ${width}: ${what}`);
        await game.page.screenshot(path.join(DIR, `${name}-low-${width}${large ? '-large' : ''}.png`));
      }
      await largeType(game, false);
    }
    await resizeTo(game, 390, 844, true);
  };

  // «Правила»: переселение под расписку и раздел о ней; листок и клеймо — на снимке rules-open.
  const rules = await openGame(await browser.newContext(), withSeed(url, SEED));
  await rules.click('#rules');
  for (const id of ['actions', 'notes']) await rules.click(`#rules-${id} summary`);
  await shoot(rules, 'rules-notes', NARROW);
  await closePapers(rules);

  const window = await start('both');
  await openDeal(window.game, window.move);
  await low(window.game, 'note-window', () => window.game.page.evaluate((id) => { document.getElementById(id).scrollIntoView({ block: 'center' }); }, `note-${window.move.to}`));
  await closePapers(window.game);

  const paid = await start('pay');
  await giveNote(paid.game, paid);
  await shoot(paid.game, 'debt-field', NARROW);
  await low(paid.game, 'debt-field');
  await look(paid.game, `place-d${paid.move.to}`);
  await shoot(paid.game, 'debt-sheet');
  await choose(paid.game, paid.last);
  await shoot(paid.game, 'debt-pill');
  await paid.game.click(`#go-repay-${paid.last}`);
  await frames(paid.game, 'debt-paying');
  await shoot(paid.game, 'debt-paid');
  await closePapers(paid.game);

  for (const bots of [3, 5]) {
    const many = await start('many', bots);
    await giveNote(many.game, many);
    const ids = await creditorHas(many.game, many.move.to, 6);
    await look(many.game, `place-d${many.move.to}`);
    await choose(many.game, ids[1]);
    await shoot(many.game, `debt-many-${bots + 1}`);
    await low(many.game, `debt-many-${bots + 1}`);
    await closePapers(many.game);
  }

  const cheat = await start('cheat');
  await giveNote(cheat.game, cheat);
  await askToEnd(cheat.game);
  await shoot(cheat.game, 'debt-question');
  await low(cheat.game, 'debt-question');
  await sleep(520);
  await cheat.game.click('#endAnyway');
  await frames(cheat.game, 'debt-suit');
  await seeStep(cheat.game, 'penalty');
  await shootWindow(cheat.game, 'penalty', NARROW);
  await cheat.game.click('#closeWindow');
  await toMyTurn(cheat.game);
  await look(cheat.game, 'place-d0');
  await shoot(cheat.game, 'debt-brand');
  await closePapers(cheat.game);

  const spent = await start('spent');
  await giveNote(spent.game, spent);
  for (let left = 2; left; left--) await sign(spent.game, pieceId((await nowOn(spent.game)).toSign));
  await choose(spent.game, pieceId((await nowOn(spent.game)).toSign)).catch(() => {});
  await shoot(spent.game, 'debt-last-action');
  await closePapers(spent.game);

  const wronged = await start('wronged');
  await endTurn(wronged.game);
  while (!(await nowOn(wronged.game)).window) await hurryOn(wronged.game);
  await wronged.game.click('#acceptIt');
  await toMyTurn(wronged.game);
  await wronged.game.see('#takenOrder');    // строка — об иске, взятый приказ — на листе
  await shoot(wronged.game, 'debt-wronged', NARROW);
  await closePapers(wronged.game);

  // Обманул сам и был обманут: иски — в «Провалах» годового отчёта.
  const mutual = await start('mutual');
  await giveNote(mutual.game, mutual);
  await askToEnd(mutual.game);
  await sleep(520);
  await mutual.game.click('#endAnyway');
  await seeStep(mutual.game, 'penalty');
  await mutual.game.click('#closeWindow');
  await toMyTurn(mutual.game);
  await passTurns(mutual.game, mutual.turns);
  await playToReport(mutual.game);
  await shoot(mutual.game, 'report-suits', NARROW);
  await closePapers(mutual.game);
}

// Приказы: окно «взять» — до выбора, с правилом, крупным шрифтом и в тёмной теме; своя и чужая рука,
// протокол. Виды, которых в пробной колоде нет, разложены руками: рисунков шесть.
async function orders(url) {
  const { seed, bots, turns, seat } = rivalHands(), game = await openGame(await browser.newContext(), withSeed(url, seed));
  const faults = async (name, lines) => {
    for (const what of await game.page.evaluate(takeFaults, lines)) problems.push(`${name}: ${what}`);
  };
  const shootTake = async (name) => {
    await sleep(500);                       // «Взять» ожила
    for (const [width, height, mobile] of [...WIDTHS, ...NARROW]) {
      await resizeTo(game, width, height, mobile);
      await fits(game, name, width);
      await faults(`${name}, ширина ${width}`, 2);
      if (NARROW.some(([one]) => one === width)) await game.page.screenshot(path.join(DIR, `${name}-${width}.png`));
    }
    await resizeTo(game, 320, 568);
    await largeType(game, true);
    await faults(`${name}, ширина 320, крупный шрифт`, 4);
    await game.page.screenshot(path.join(DIR, `${name}-large-320.png`));
    await largeType(game, false);
    await resizeTo(game, 390, 844);
    console.log(`✓ ${name}`);
  };
  const edit = async (change) => {
    await game.page.evaluate(({ board, hand }) => {
      const record = JSON.parse(localStorage.getItem('ou_game')), { game: g } = record.value;
      if (board) g.board = board;
      if (hand) g.districts[0].hand = hand;
      localStorage.setItem('ou_game', JSON.stringify(record));
    }, change);
    await game.page.reload();
    await game.see('#yard-0');
  };
  // «Правила» с титула: раздел о приказах — один, потом всё раскрыто, с предметами карты.
  await game.click('#rules');
  await game.click('#rules-orders summary');
  await shoot(game, 'rules-orders', NARROW);
  await game.click('#rules-orders summary');
  await unfoldRules(game);
  await shoot(game, 'rules-orders-all', NARROW);
  await game.click('#back');
  await game.see('#newGame');
  await startParty(game, bots);
  await toTake(game);
  await shootTake('orders-take');
  await game.click('#take-0');
  await shootTake('orders-rule');
  await game.page.media({ 'prefers-color-scheme': 'dark' });
  await game.page.screenshot(path.join(DIR, 'orders-dark-390.png'));
  await game.page.media({ 'prefers-color-scheme': 'light' });
  await edit({ board: ['trip', 'certificate', 'candy'] });
  await seeStep(game, 'take');
  for (const [width, height] of [[320, 640], [390, 844]]) {
    await resizeTo(game, width, height);
    await game.page.screenshot(path.join(DIR, `orders-rest-${width}.png`));
  }
  await game.click('#takeBlind');
  await look(game, 'place-d0');
  await shoot(game, 'orders-blind', NARROW);
  await edit({ hand: [{ order: 'void', open: true }, { order: 'backdate', open: false }] });
  await look(game, 'place-d0');
  await shoot(game, 'orders-hand', NARROW);
  await game.click('#order-1');
  await shoot(game, 'orders-own', NARROW);
  await closePapers(game);

  const rival = await openGame(await browser.newContext(), withSeed(url, seed));
  await startParty(rival, bots);
  await toMyTurn(rival);
  await passTurns(rival, turns);
  await look(rival, `place-d${seat}`);
  await shoot(rival, 'orders-rival', NARROW);
  await rival.click('#protocol');
  await shoot(rival, 'orders-protocol', NARROW);
  await closePapers(rival);

  // Сыграть: рука с «Сыграть», второе особое впереди и в окне, дело для «Справки», лишняя подпись,
  // что снять, «Изъять» и что досталось.
  const player = await openGame(await browser.newContext(), withSeed(url, seed));
  await startParty(player, 3);
  await toMyTurn(player);
  const lay = (hands, more = {}) => layOrders(player, { hands, zone: [{ id: 9031, thickness: 1 }], ...more, open: {
    0: [{ id: 9001, thickness: 1 }, { id: 9002, thickness: 2, signs: 1, extra: 1 }, { id: 9003, thickness: 3 }, { id: 9004, thickness: 2 }],
    1: [{ id: 9011, thickness: 2 }, { id: 9012, thickness: 1, extra: 1 }], 2: [{ id: 9021, thickness: 1 }, { id: 9022, thickness: 2 }, { id: 9023, thickness: 3 }, { id: 9024, thickness: 2 }], 3: [{ id: 9031, thickness: 3, signs: 1 }],
  } });
  await lay({ 0: ['backdate', { order: 'certificate', open: true }], 1: ['void'], 2: ['seize', { order: 'void', open: true }] }, { zone: null });
  await look(player, 'place-d0');
  for (const [width, height] of [[320, 568], [390, 844]]) { // каким лист встаёт сразу после касания карты
    await resizeTo(player, width, height);
    await look(player, 'place-d1');
    await look(player, 'place-d0');
    await player.click('#order-1');
    await player.page.screenshot(path.join(DIR, `orders-open-${width}.png`));
  }
  await shoot(player, 'orders-play', NARROW);
  await player.click('#playOrder-1');
  await shoot(player, 'orders-backdate', NARROW);
  await secondSpecial(player);
  await shootWindow(player, 'orders-second', NARROW);
  await lay({ 0: ['certificate'], 1: ['void'] }, { zone: null });
  await playOrder(player);
  await shoot(player, 'orders-certify', NARROW);
  await player.click('#place-d1');
  await player.click('#piece-9011');
  await shoot(player, 'orders-certify-rival', NARROW);
  await player.click('#certifyGo');
  await motionOver(player);
  await shoot(player, 'orders-extra', NARROW);
  await lay({ 0: ['void'] }, { zone: null, veto: { force: 9 } });
  await playOrder(player);
  await shoot(player, 'orders-void', NARROW);
  await lay({ 0: ['seize'], 2: ['void'] }, { zone: null });
  await look(player, 'place-d2');
  await shoot(player, 'orders-seize', NARROW);
  await player.click('#seize-2');
  await player.click('#seizeGo');
  await sleep(300);
  await player.page.screenshot(path.join(DIR, 'orders-seizing-390.png'));
  await motionOver(player);
  await shoot(player, 'orders-seized', NARROW);
  await favours(player);
  await closePapers(player);

  // Карта квартала на компьютере: длинные слова названия.
  const wide = await openGame(await browser.newContext(), withSeed(url, SEED), { width: 1920, height: 1000, mobile: false });
  await startParty(wide, 3);
  for (const [name, title] of [['card-long', 'Показательный отдел'], ['card-meeting', 'Совещание о совещаниях']]) {
    await wide.page.evaluate((next) => {
      const record = JSON.parse(localStorage.getItem('ou_game'));
      record.value.game.event = next;
      localStorage.setItem('ou_game', JSON.stringify(record));
    }, EVENTS.findIndex((card) => card.title === title));
    await wide.page.reload();
    await wide.see('.event-card');
    for (const what of await wide.page.evaluate(cardFaults)) problems.push(`${name}: ${what}`);
    await wide.page.screenshot(path.join(DIR, `${name}-1920.png`));
  }
  await closePapers(wide);
}

// Советчик о приказах: окно «взять» (и первая партия без него — с подсказкой), путь к «Сыграть»,
// обе просьбы ко мне и то же в наблюдении. Телефон — каким его видит человек, без прокрутки.
async function orderAdviser(url) {
  const { seed, bots } = orderAdvice(), PHONES = [[320, 568], [360, 640], [390, 844], [844, 390]];
  const low = async (game, name) => {
    await sleep(500);
    for (const [width, height] of PHONES) {
      await resizeTo(game, width, height);
      await fits(game, name, width);
      await game.page.screenshot(path.join(DIR, `${name}-low-${width}.png`));
    }
    await resizeTo(game, 1280, 800, false);
    await fits(game, name, 1280);
    await game.page.screenshot(path.join(DIR, `${name}-1280.png`));
    await resizeTo(game, 390, 844);
    console.log(`✓ ${name}`);
  };
  const first = await open(await browser.newContext(), withSeed(url, seed));
  await startParty(first, bots);
  await toTake(first);
  await first.see('#window [data-hint="take"]');
  await low(first, 'hint-take');
  await closePapers(first);

  const helped = await openGame(await browser.newContext(), withSeed(url, seed)), shown = new Set();
  await startParty(helped, bots, { adviser: true });
  await playByAdvice(helped, async ({ window: where, target }) => {
    const card = /Сыграйте/.test(await helped.text('#advice .advice-what') ?? '');
    const name = where === 'take' ? 'take' : card ? 'play' : /^(order|playOrder)-/.test(target ?? '') ? target.replace(/-.*/, '') : null;
    if (!name || shown.has(name)) return;
    shown.add(name);
    await low(helped, `order-advice-${name}`);
  });
  await closePapers(helped);

  const asked = await openGame(await browser.newContext(), withSeed(url, seed));
  await startParty(asked, 3, { adviser: true });
  await toMyTurn(asked);
  for (const order of ['trip', 'candy']) {
    await layOrders(asked, { hands: { 1: [order] }, hosts: [0], open: { 0: [{ id: 9041, thickness: 2, habits: ['whistle', 'stock'] }], 1: [{ id: 9051, thickness: 2 }], 2: [], 3: [] }, asks: { from: 1, case: 9051, order } });
    await seeStep(asked, 'consent');
    await low(asked, `order-advice-${order}`);
  }
  await closePapers(asked);

  const watched = await openGame(await browser.newContext(), withSeed(url, seed)), seen = new Set();
  await startParty(watched, bots, { watch: true });
  await watched.click('#watchPause');
  await watchSteps(watched, async ({ window: where, plan, line }) => {
    const name = where === 'take' ? 'take' : /^Советчик\s*Играет/.test(plan ?? '') ? 'play' : seen.has('play') && !seen.has('played') && plan ? 'played' : /приказ/i.test(line) && plan ? 'taken' : null;
    if (!name || seen.has(name)) return !seen.has('played');
    seen.add(name);
    await low(watched, `order-watch-${name}`);
    return name !== 'played';
  });
  await closePapers(watched);
}

// Просьбы приказом: три условия на листе и в окне, «Командировка» — какое дело, кто подпишет и что
// вышло, и обе просьбы ко мне.
async function favours(game) {
  const HIS = ['whistle', 'stock'];
  const lay = (change) => layOrders(game, { hosts: [1], zone: [{ id: 9031, thickness: 1 }], open: {
    0: [{ id: 9001, thickness: 1 }, { id: 9002, thickness: 3, signs: 1 }], 1: [{ id: 9011, thickness: 2, habits: HIS }], 2: [], 3: [],
  }, ...change });
  await lay({ hands: { 0: ['candy'] } });
  await choose(game, 9002);
  await game.click('#go-move-1');
  await game.see('#asked');
  for (const [width, height] of [[320, 568], [360, 640]]) {
    await resizeTo(game, width, height);
    for (const large of [false, true]) {
      await largeType(game, large);
      for (const what of await game.page.evaluate(choiceFaults, ['dealGo', 'noteGo', 'candyGo'])) problems.push(`orders-three, ширина ${width}${large ? ', крупный шрифт' : ''}: ${what}`);
      const { below, more } = await game.page.evaluate(belowNow);
      if (below !== more) problems.push(`orders-three, ширина ${width}${large ? ', крупный шрифт' : ''}: «Не сейчас» ${below ? 'ниже края, а об этом не сказано' : 'видно, а сказано, что ниже есть ещё'}`);
      await game.page.screenshot(path.join(DIR, `orders-three-low-${width}${large ? '-large' : ''}.png`));
    }
    await largeType(game, false);
  }
  await resizeTo(game, 390, 844);
  await shoot(game, 'orders-three', NARROW);
  await game.click('#mapNo');
  await openDeal(game, { kind: 'move', case: 9002 });
  await shootWindow(game, 'orders-three-window', NARROW);
  await game.click('#notNow');

  await lay({ hands: { 0: [{ order: 'trip', open: true }, 'candy'] } });
  await look(game, 'place-d0');
  await game.click('#order-0');
  await shoot(game, 'orders-trip-card', NARROW);
  await game.click('#playOrder-0');
  await shoot(game, 'orders-trip-case', NARROW);
  await game.click('#piece-9002');
  await shoot(game, 'orders-trip-who', NARROW);
  await game.click('#trip-to-1');
  for (let frame = 1; frame <= 3; frame++) {
    await sleep(300);
    await game.page.screenshot(path.join(DIR, `orders-trip-moving-${frame}-390.png`));
  }
  await motionOver(game);
  await shoot(game, 'orders-trip-signed', NARROW);
  await lay({ hands: { 0: ['trip'] } });
  await choose(game, 9031);
  await shoot(game, 'orders-trip-zone', NARROW);
  for (const order of ['trip', 'candy']) {
    await lay({ hands: { 1: [order] }, hosts: [0], open: { 0: [{ id: 9041, thickness: 2, habits: HIS }], 1: [{ id: 9051, thickness: 2 }], 2: [], 3: [] }, asks: { from: 1, case: 9051, order } });
    await seeStep(game, 'consent');
    await shootWindow(game, `orders-asked-${order}`, NARROW);
  }
}
// Первое особое сделано, второе — выезд: окно с вычетом.
async function secondSpecial(game) {
  await layOrders(game, { hands: { 0: ['backdate'] }, open: { 0: [{ id: 9001, thickness: 1 }, { id: 9002, thickness: 2, signs: 1 }] }, zone: [{ id: 9032, thickness: 1 }] });
  await playOrder(game);
  await choose(game, 9032);
  await game.click('#go-send-1');
  await motionOver(game);
  await openRisk(game, { kind: 'force', case: 9001 });
}

// npm run shots -- dogovor: только договор под расписку; prikazy — только приказы; sovet — из
// приказов только советчик; komnata — только комната.
const part = process.argv[2];
let server, browser;

async function everything() {
  const game = await openGame(await browser.newContext(), withSeed(server.url, SEED));

  await shoot(game, 'title');
  await game.click('#newGame');
  await game.click('#bots1');
  await shoot(game, 'new-game-2');
  await game.click('#bots5');
  await shoot(game, 'new-game-6');
  await game.click('#own4');
  await shoot(game, 'new-game-own');
  await game.click('#back');
  await game.see('#newGame');

  for (const bots of [1, 3, 5]) {
    await field(game, bots);
    if (bots === 3) {
      await game.click('#protocol');
      await shoot(game, 'protocol');
      await game.click('#back');
      await game.see('#yard-0');
      await game.click('#leave');
      await game.see('#resume');
      await shoot(game, 'title-started');
      await game.click('#newGame');
      await shoot(game, 'title-question');
      await game.click('#keepParty');
      await game.click('#resume');
      await game.see('#yard-0');
    }
    await playToReport(game);
    if (bots > 1) await shoot(game, `report-${bots + 1}`);
    await game.click('#toTitle');
    await game.see('#newGame');
  }

  problems.push(...game.page.errors.map((e) => `консоль: ${e}`));

  await gallery(await browser.newContext(), server.url);
  await firstParty(await browser.newContext(), server.url);
  await moving(await browser.newContext(), server.url);
  await adviser(await browser.newContext(), server.url);
  await watch(await browser.newContext(), server.url);

  for (const [what, names] of Object.entries({
    forceDone:     { stakes: 'risk-force', outcome: 'risk-force-done' },
    seal:          { seal: 'risk-seal' },
    court:         { outcome: 'risk-court', after: 'field-veto' },
    lost:          { outcome: 'risk-lost' },
    meetingDone:   { gather: 'map-gather', stakes: 'risk-meeting', outcome: 'risk-meeting-done' },
    meetingFailed: { outcome: 'risk-consequence' },
    raidDone:      { stakes: 'risk-raid', outcome: 'risk-raid-done' },
    raidFailed:    { outcome: 'risk-raid-failed' },
  })) await risk(await browser.newContext(), server.url, what, names);

  for (const [what, name, after] of [
    ['move', 'deal-move', 'field-moved'], ['moveFee', 'deal-fee'], ['smezhnik', 'deal-smezhnik'],
    ['send', 'deal-send', 'field-sent'], ['asked', 'deal-asked'],
  ]) await deal(await browser.newContext(), server.url, what, name, after);

  for (const [what, names] of Object.entries({
    redaction: { card: 'card-redaction', after: 'field-redaction' },
    risk:      { card: 'card-risk', outcome: 'card-risk-done', after: 'field-risk' },
    riskSeal:  { seal: 'card-risk-seal' },
    riskLost:  { outcome: 'card-risk-failed' },
    seals:     { card: 'card-seals', after: 'field-seals' },
    short:     { card: 'card-short', after: 'field-short' },
    arrivals:  { card: 'card-arrivals', after: 'field-arrivals' },
    amnesty:   { card: 'card-amnesty', after: 'field-amnesty' },
    jubilee:   { card: 'card-jubilee', after: 'field-jubilee' },
    plan:      { after: 'field-plan' },
  })) await quarter(await browser.newContext(), server.url, what, names);

  for (const players of [2, 6]) {
    await faker(server.url, players);
    await complaint(await browser.newContext(), server.url, PAPERS.onReport(players - 1), `check-report-${players}`);
  }
  await complaint(await browser.newContext(), server.url, PAPERS.onSafe(), 'check-safe');
  await defence(await browser.newContext(), server.url);
}

// Комната: вход, зал, поле со своего места, отошедший сосед, просьба печати, отчёт.
async function friends() {
  const rooms = await startRooms(8798);
  try {
    const first = await phone(await browser.newContext(), rooms.url);
    await first.click('#friends');
    await shoot(first, 'room-friends');
    await first.click('#back');
    const link = await createRoom(first, 'Лена');
    await shoot(first, 'room-hall-alone');
    const context = await browser.newContext(), second = await invited(context, link);
    await shoot(second, 'room-door');
    await typeIn(second, '#roomName', 'Константин Великий');
    await second.click('#joinRoom');
    await second.see('#waitHost');
    await second.click('#own4');
    await first.page.waitFor('двое', () => document.querySelectorAll('#guests li').length === 2);
    await shoot(first, 'room-hall');
    await shoot(second, 'room-hall-guest');
    await first.click('#players6');
    await first.click('#startRoom');
    for (const one of [first, second]) {
      await one.see('#turnLine');
      await one.page.media({ 'prefers-reduced-motion': 'reduce' });
    }
    const pair = [first, second], own = (await now(second)).own;
    await playUntil(pair, ([one, other]) => other.mine && !other.window && !one.window && !one.waiting);
    await shoot(first, 'room-wait');
    await shoot(second, 'room-turn');
    await setNet(second, false);
    await first.page.waitFor('отошёл', (id) => /нет связи/.test(document.getElementById(id).textContent), `yard-${own}`);
    await shoot(first, 'room-lost');
    await shoot(second, 'room-offline');
    await first.click(`#place-d${own}`);
    await shoot(first, 'room-lost-yard');
    await setNet(second, true);
    await second.page.waitFor('вернулся', () => document.getElementById('roomNote').hidden);
    const third = await openGame(context, link, { setup: undefined, first: '#turnLine' });
    await second.page.waitFor('уступила', () => document.getElementById('againRoom'));
    await third.page.close();               // вкладка сзади не рисуется
    await shoot(second, 'room-elsewhere');
    await second.click('#againRoom');
    await second.see('#turnLine');
    let asked = false;
    await playUntil(pair, async (all) => {
      const at = all.findIndex((one) => one.window === 'consent' || one.window === 'pay');
      if (at >= 0 && !asked) {
        asked = true;
        await shoot(pair[at], 'room-ask');
      }
      return all.every((one) => one.report);
    });
    await shoot(first, 'room-report');
    await shoot(second, 'room-report-guest');
    problems.push(...pair.flatMap((one) => one.page.errors.filter((e) => !/WebSocket connection/.test(e)).map((e) => `консоль: ${e}`)));
  } finally {
    await rooms.close();
  }
}

try {
  fs.rmSync(DIR, { recursive: true, force: true });
  fs.mkdirSync(DIR, { recursive: true });
  server  = await serve();
  browser = await launch();
  if (!part || part === 'komnata') await friends();
  if (!['dogovor', 'prikazy', 'sovet', 'komnata'].includes(part)) await everything();
  if (!['prikazy', 'sovet', 'komnata'].includes(part)) {
    await bargain(server.url);
    await owed(server.url);
  }
  if (!['dogovor', 'sovet', 'komnata'].includes(part)) await orders(server.url);
  if (!['dogovor', 'komnata'].includes(part)) await orderAdviser(server.url);
  if (problems.length) throw new Error(`снимки готовы, но:\n  ${problems.join('\n  ')}`);
  console.log('\n✓ Снимки — в shots/');
} catch (e) {
  process.exitCode = 1;
  console.error(`✗ ${e.message}`);
} finally {
  await browser?.close();
  server?.close();
}
process.exit();
