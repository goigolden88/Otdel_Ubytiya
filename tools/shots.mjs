// npm run shots — снимки экранов в shots/ (в репо не кладутся) при ширине 360, 390
// и 1280. Заодно замер: прокрутка вбок или вылезшая надпись — код выхода 1.
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep } from './browser.mjs';
import {
  DEALS, QUARTERS, RISKS, ROOT, endTurn, hurryOn, measure, nowOn, openGame, openRisk, playToReport, readCard, seeStep, serve, startParty,
  withSeed,
} from './play.mjs';

const DIR    = path.join(ROOT, 'shots');
const SHOTS  = [[360, 740, true], [390, 844, true], [1280, 800, false]];
const WIDTHS = [[320, 640, true], [768, 1024, true], [1920, 1080, false]];   // только замер
const SEED   = 7;                           // партии на снимках всегда одни и те же

const problems = [];

async function fits(game, name, width) {
  for (const what of await game.page.evaluate(measure)) problems.push(`${name}, ширина ${width}: ${what}`);
}

async function shoot(game, name) {
  await game.page.evaluate(() => document.fonts.ready.then(() => null));
  for (const [width, height, mobile] of WIDTHS) {
    await game.page.resize(width, height, mobile);
    await fits(game, name, width);
  }
  for (const [width, height, mobile] of SHOTS) {
    await game.page.resize(width, height, mobile);
    await game.page.evaluate(() => window.scrollTo(0, 0));
    await fits(game, name, width);
    // Окно — по всей странице: панели, прижатые к краям, встают на свои места.
    const all = await game.page.evaluate(() => document.documentElement.scrollHeight);
    await game.page.resize(width, Math.max(height, all), mobile);
    await game.page.screenshot(path.join(DIR, `${name}-${width}.png`));
  }
  await game.page.resize(390, 844, true);
  console.log(`✓ ${name}`);
}

// Поле посреди партии: свой ход третьего квартала, подписи — до первого убывшего.
async function field(game, bots) {
  await game.click('#newGame');
  await game.click(`#bots${bots}`);
  await game.click('#start');
  await game.see('#mine');
  await playToReport(game, async (now) => !now.quarter.startsWith('3'));
  while (!(await game.has('.gone'))) {
    const { toSign } = await nowOn(game);
    if (!toSign) break;
    await game.click(`#${toSign}`);
  }
  await sleep(1200);                        // чемодан доехал
  await shoot(game, `field-${bots + 1}`);
}

// Окно поверх поля: на снимке — целиком, даже если на телефоне оно прокручивается.
async function shootWindow(game, name) {
  await game.page.evaluate(() => document.fonts.ready.then(() => null));
  await sleep(600);                         // чемоданы доехали, кнопки ожили
  for (const [width, height, mobile] of [...WIDTHS, ...SHOTS]) {
    await game.page.resize(width, height, mobile);
    await fits(game, name, width);
  }
  for (const [width, height, mobile] of SHOTS) {
    await game.page.resize(width, height, mobile);
    const all = await game.page.evaluate(() => document.getElementById('window').scrollHeight + 40);
    await game.page.resize(width, Math.max(height, all), mobile);
    await game.page.screenshot(path.join(DIR, `${name}-${width}.png`));
  }
  await game.page.resize(390, 844, true);
  console.log(`✓ ${name}`);
}

// Рискованный ход: окно до броска, вопрос о печати (если есть) и итог.
async function risk(context, url, what, names) {
  const { seed, bots, move } = RISKS[what]();
  const game = await openGame(context, withSeed(url, seed));
  await startParty(game, bots);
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
    await game.click(`#${move.kind}-${move.case}`);
    await seeStep(game, move.kind);
  } else {
    await endTurn(game);
    await hurryOn(game);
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
    await game.click('#next');
    await game.see('#closeCard');
  }
  if (names.card) await shootWindow(game, names.card);
  if (names.outcome || names.seal) {
    await game.click('#takeRisk');
    await seeStep(game, names.seal ? 'seal' : 'outcome');
    await shootWindow(game, names.seal ?? names.outcome);
    if (names.after) await game.click('#closeWindow');
  } else if (names.after) await readCard(game);
  for (const id of found.signs ?? []) await game.click(`#case-${id}`);
  if (names.after) {
    await sleep(1200);
    await shoot(game, names.after);
  }
  problems.push(...game.page.errors.map((e) => `консоль: ${e}`));
  await game.page.close();
}

let server, browser;
try {
  fs.rmSync(DIR, { recursive: true, force: true });
  fs.mkdirSync(DIR, { recursive: true });
  server  = await serve();
  browser = await launch();
  const game = await openGame(await browser.newContext(), withSeed(server.url, SEED));

  await shoot(game, 'title');
  await game.click('#newGame');
  await game.click('#bots1');
  await shoot(game, 'new-game-2');
  await game.click('#bots5');
  await shoot(game, 'new-game-6');
  await game.click('#back');
  await game.see('#newGame');

  for (const bots of [1, 3, 5]) {
    await field(game, bots);
    if (bots === 3) {
      // Как видно на телефоне сразу, без прокрутки.
      await game.page.evaluate(() => window.scrollTo(0, 0));
      await game.page.screenshot(path.join(DIR, 'field-4-first-look-390.png'));
      await game.click('#protocol');
      await shoot(game, 'protocol');
      await game.click('#back');
      await game.see('#mine');
      await game.click('#leave');
      await game.see('#resume');
      await shoot(game, 'title-started');
      await game.click('#newGame');
      await shoot(game, 'title-question');
      await game.click('#keepParty');
      await game.click('#resume');
      await game.see('#mine');
    }
    await playToReport(game);
    if (bots > 1) await shoot(game, `report-${bots + 1}`);
    await game.click('#toTitle');
    await game.see('#newGame');
  }

  problems.push(...game.page.errors.map((e) => `консоль: ${e}`));

  for (const [what, names] of Object.entries({
    forceDone:     { stakes: 'risk-force', outcome: 'risk-force-done' },
    seal:          { seal: 'risk-seal' },
    court:         { outcome: 'risk-court', after: 'field-veto' },
    lost:          { outcome: 'risk-lost' },
    meetingDone:   { stakes: 'risk-meeting', outcome: 'risk-meeting-done' },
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
