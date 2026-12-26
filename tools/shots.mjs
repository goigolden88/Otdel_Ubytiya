// npm run shots — снимки экранов в shots/ (в репо не кладутся) при ширине 360, 390
// и 1280. Заодно замер: прокрутка вбок или вылезшая надпись — код выхода 1.
import fs from 'node:fs';
import path from 'node:path';
import { launch } from './browser.mjs';
import { ROOT, measure, openGame, serve } from './play.mjs';

const DIR   = path.join(ROOT, 'shots');
const SIZES = [[320, 640, true], [360, 740, true], [390, 844, true], [1280, 800, false]];

const problems = [];

async function shoot(game, name) {
  for (const [width, height, mobile] of SIZES) {
    await game.page.resize(width, height, mobile);
    await game.page.evaluate(() => { window.scrollTo(0, 0); return document.fonts.ready.then(() => null); });
    for (const what of await game.page.evaluate(measure)) problems.push(`${name}, ширина ${width}: ${what}`);
    if (width > 320) await game.page.screenshot(path.join(DIR, `${name}-${width}.png`), { full: true });
  }
  console.log(`✓ ${name}`);
}

let server, browser;
try {
  fs.rmSync(DIR, { recursive: true, force: true });
  fs.mkdirSync(DIR, { recursive: true });
  server  = await serve();
  browser = await launch();
  const game = await openGame(await browser.newContext(), server.url);

  await shoot(game, 'title');
  await game.click('#newGame');
  await game.click('#bots1');
  await shoot(game, 'new-game-2');
  await game.click('#bots5');
  await game.click('#start');
  await shoot(game, 'new-game-6');

  problems.push(...game.page.errors.map((e) => `консоль: ${e}`));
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
