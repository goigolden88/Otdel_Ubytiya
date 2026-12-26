// npm run smoke — собранную игру проходит настоящий Chrome: сайтом из dist/ и
// одним файлом из dist-web/. Сборку делает команда в package.json. Ошибка в
// консоли страницы, несошедшийся шаг или зависание — код выхода 1.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './browser.mjs';
import { ROOT, measure, openGame, serve } from './play.mjs';

const LIMIT_MS = 110_000;
const web = path.join(ROOT, 'dist-web', 'otdel-ubytiya.html');

let game = null;            // открытая сейчас игра — чтобы при провале показать экран

function check(ok, what) {
  if (!ok) throw new Error(what);
}
function same(actual, expected, what) {
  check(actual === expected, `${what}\n  ждали: ${expected}\n  вышло: ${actual}`);
}

async function step(name, action) {
  const from = Date.now();
  await action();
  if (game?.page.errors.length) throw new Error(`${name}: ошибки в консоли\n  ${game.page.errors.join('\n  ')}`);
  console.log(`✓ ${name} (${((Date.now() - from) / 1000).toFixed(1)} с)`);
}

async function fits(what) {
  for (const width of [320, 390]) {
    await game.page.resize(width, 700, true);
    same((await game.page.evaluate(measure)).join('; '), '', `${what}, ширина ${width}`);
  }
}

// ---------- Титул и «Новая партия» ----------

async function newGame() {
  await step('титул влезает в экран', () => fits('титул'));
  await step('«Новая партия»: от одного бота до пяти', async () => {
    await game.click('#newGame');
    await game.see('#start');
    for (let bots = 1; bots <= 5; bots++) {
      await game.click(`#bots${bots}`);
      same((await game.all('.choice[aria-pressed="true"]')).join(), String(bots), 'выбрано ботов');
      const rows = (await game.all('#districts li')).length;
      same(rows, bots === 1 ? 3 : bots + 1, `участков при ${bots} ботах (вдвоём — ещё «Смежник»)`);
      check(/квартал.*зон.*минут/.test(await game.text('#summary')), 'нет строки о партии');
      await fits(`«Новая партия», ботов ${bots}`);
    }
  });
  await step('«Назад» телефона и кнопка ведут на титул', async () => {
    await game.click('#back');
    await game.see('#newGame');
    await game.click('#newGame');
    await game.see('#start');
    await game.page.evaluate(() => history.back());
    await game.see('#newGame');
  });
}

// ---------- Прогон ----------

async function run(browser, url) {
  for (const [name, address] of [['сайт', url], ['веб-файл', pathToFileURL(web).href]]) {
    console.log(`— ${name}`);
    game = await openGame(await browser.newContext(), address);
    await newGame();
    if (name === 'веб-файл') {
      const loaded = await game.page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name));
      same(loaded.join(', '), '', 'веб-файл что-то грузит снаружи');
    }
    await game.page.close();
    game = null;
  }
}

const from = Date.now();
let server, browser, timer;
try {
  for (const file of [path.join(ROOT, 'dist', 'index.html'), web]) {
    check(fs.existsSync(file), `нет ${path.relative(ROOT, file)} — запускать через npm run smoke`);
  }
  server  = await serve();
  browser = await launch();
  await Promise.race([
    run(browser, server.url),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`прогон не уложился в ${LIMIT_MS / 1000} с`)), LIMIT_MS); }),
  ]);
  console.log(`\n✓ Прогон в браузере пройден за ${Math.round((Date.now() - from) / 1000)} с`);
} catch (e) {
  process.exitCode = 1;
  console.error(`✗ ${e.message}`);
  if (game) {
    if (game.page.errors.length) console.error(`\nКонсоль страницы:\n  ${game.page.errors.join('\n  ')}`);
    const shown = await game.text('body').catch(() => null);
    if (shown) console.error(`\nНа экране:\n${shown.slice(0, 1200)}`);
  }
} finally {
  clearTimeout(timer);
  await browser?.close();
  server?.close();
}
process.exit();
