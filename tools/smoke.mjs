// npm run smoke — собранную игру проходит настоящий Chrome: сайтом из dist/ и
// одним файлом из dist-web/. Сборку делает команда в package.json. Ошибка в
// консоли страницы, несошедшийся шаг или зависание — код выхода 1.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './browser.mjs';
import { ROOT, measure, nowOn, openGame, playToReport, serve, withSeed } from './play.mjs';

const LIMIT_MS = 110_000;
const SEED = 7;                             // в адресе страницы: партии прогона всегда одни и те же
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
  for (const width of [320, 360, 390]) {
    await game.page.resize(width, 844, true);
    same((await game.page.evaluate(measure)).join('; '), '', `${what}, ширина ${width}`);
  }
}

// «Назад» телефона и браузера.
const goBack = () => game.page.evaluate(() => history.back());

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
    await goBack();
    await game.see('#newGame');
  });
}

// ---------- Партия ----------

const number = async (selector) => Number((await game.text(selector)).replace('−', '-'));

// До конца партии на экране нет ни слова о том, что за чужой дверью.
async function secretKept(where) {
  const leak = (await game.text('body')).match(/.*(в сейфе|в сейф легла|за ней пусто).*/i);
  check(!leak, `${where}: видно, что за дверью — «${leak?.[0]}»`);
}

async function startParty(bots) {
  await game.click('#newGame');
  await game.click(`#bots${bots}`);
  await game.click('#start');
  await game.see('#mine');
}

async function wholeParty(bots) {
  let turns = 0, farthest = 0;
  await playToReport(game, async ({ quarter }) => {
    turns++;
    await fits(`поле, ботов ${bots}, квартал ${quarter}`);
    same((await game.all('#arrivals li')).length, 2, 'новых дел в начале хода');
    await secretKept(`поле, квартал ${quarter}`);
    farthest = Math.max(farthest, await game.page.evaluate(() =>
      document.getElementById('zones').getBoundingClientRect().top - document.getElementById('mine').getBoundingClientRect().top));
  });
  same(turns, { 1: 8, 3: 7, 5: 6 }[bots], `своих ходов за партию, ботов ${bots}`);
  same((await game.all('#places li')).length, bots + 1, 'строк в годовом отчёте');
  await fits('годовой отчёт');
  return Math.round(farthest);
}

async function twoPlayers() {
  await step('«Принять участок»: поле на двоих', async () => {
    await startParty(1);
    same((await game.all('.bans li')).length, 2, 'запретов на участке');
    same((await game.all('.zone')).length, 2, 'зон');
    same((await game.all('#neighbours li')).length, 2, 'соседей: бот и «Смежник»');
    same(await game.text('#quarter'), '1 из 8', 'квартал');
  });
  await step('остались действия — один вопрос; подпись тратит действие, закрытие даёт баллы', async () => {
    await game.click('#endTurn');
    check(/Осталось действий: 3/.test(await game.text('#turnLine')), 'нет вопроса об оставшихся действиях');
    await fits('вопрос о конце хода');
    await goBack();
    await game.see('#endTurn');               // «Назад» закрыл вопрос, а не поле
    await game.click('#endTurn');
    await game.click('#keepWorking');
    let closed = 0;
    for (let left = 2; left >= 0; left--) {
      const { toSign } = await nowOn(game);
      if (!toSign) break;
      const before = await number('#points'), gone = (await game.all('.gone')).length;
      await game.click(`#${toSign}`);
      same(await number('#actionsLeft'), left, 'осталось действий после подписи');
      if ((await game.all('.gone')).length > gone) {
        closed++;
        check(await number('#points') > before, 'дело закрыто, а баллов не прибавилось');
      }
    }
    check(closed > 0, 'за ход не закрыто ни одного дела: взять другое зерно');
    await fits('поле с убывшим');
  });
  await step('ходы ботов идут сами, протокол открывается и закрывается', async () => {
    await game.click('#endTurn');
    await game.see('#next');
    await game.see('#endTurn');               // «Дальше» не нажимали
    check((await game.all('#news li')).length >= 3, 'в новостях нет своего хода, начала квартала и хода бота');
    await game.click('#protocol');
    await game.see('#back');
    check(/Квартал 1 из 8/.test(await game.text('body')), 'в протоколе нет первого квартала');
    await fits('протокол');
    await secretKept('протокол');
    await game.click('#back');
    await game.see('#mine');
  });
  await step('партия с одним ботом — до отчёта, «Ещё партия» — тот же стол', async () => {
    let turns = 0;
    await playToReport(game, async ({ quarter }) => {
      turns++;
      await fits(`поле, ботов 1, квартал ${quarter}`);
      await secretKept(`поле, квартал ${quarter}`);
    });
    same(turns, 7, 'своих ходов после первого');
    same((await game.all('#places li')).length, 2, 'строк в годовом отчёте');
    await fits('годовой отчёт');
    await game.click('#again');
    await game.see('#mine');
    same(await game.text('#quarter'), '1 из 8', 'новая партия — с первого квартала');
    same((await game.all('#neighbours li')).length, 2, 'соседей в новой партии');
    await playToReport(game);
    await game.click('#toTitle');
    await game.see('#newGame');
  });
}

async function manyPlayers(bots) {
  await step(`партия, ботов ${bots}, — до отчёта и на титул`, async () => {
    await startParty(bots);
    same((await game.all('#neighbours li')).length, bots, 'соседей');
    const farthest = await wholeParty(bots);
    if (bots === 3) check(farthest <= 844, `от участка до зон ${farthest} px — больше экрана 390 × 844`);
    await game.click('#toTitle');
    await game.see('#newGame');
  });
}

// ---------- Закрыть и продолжить ----------

const titleButtons = () => game.page.evaluate(() => [...document.querySelectorAll('.actions button')].map((b) => b.id).join());

// Что человек сверит глазами: счёт, дела с подписями, соседи.
const fieldText = () => game.page.evaluate(() => ['#quarter', '#points', '#seals', '#actionsLeft', '#mine .case', '#zones .case', '#neighbours li']
  .map((s) => [...document.querySelectorAll(s)].map((el) => `${el.innerText} ${el.querySelectorAll('.pip.signed').length}`).join('\n')).join('\n'));

async function closing(browser, address) {
  const url = withSeed(address, SEED);
  let context;
  const reopen = async () => {
    check(!game.page.errors.length, `ошибки в консоли\n  ${game.page.errors.join('\n  ')}`);
    await game.page.close();
    game = await openGame(context, url);
  };
  const leave = async () => { await game.page.close(); game = null; };
  let expected;

  await step('партия без закрытий — для сравнения', async () => {
    game = await openGame(await browser.newContext(), url);
    same(await titleButtons(), 'newGame', 'кнопки титула без начатой партии');
    await startParty(2);
    await playToReport(game);
    expected = await game.text('#places');
  });
  await leave();

  await step('закрыли посреди хода — «Продолжить» возвращает то же поле', async () => {
    context = await browser.newContext();
    game = await openGame(context, url);
    await startParty(2);
    await playToReport(game, async ({ quarter }) => !quarter.startsWith('3'));
    await game.click(`#${(await nowOn(game)).toSign}`);
    const before = await fieldText(), note = `Квартал 3 из 7, баллов ${await game.text('#points')}`;
    await reopen();
    same(await titleButtons(), 'resume,newGame', 'кнопки титула');
    same(await game.text('.button-note'), note, 'подпись под «Продолжить»');
    await fits('титул с начатой партией');
    await game.click('#resume');
    await game.see('#mine');
    same(await fieldText(), before, 'поле после «Продолжить»');
    await game.page.reload();
    await game.see('#mine');                  // браузер обновил страницу — то же поле
    same(await fieldText(), before, 'поле после обновления страницы');
  });
  await step('«Назад» и кнопка с поля — на титул; отказ от новой партии ничего не стирает', async () => {
    const before = await fieldText();
    await goBack();
    await game.see('#resume');
    await game.click('#newGame');
    same(await game.text('.question'), 'Начатая партия закроется без отчёта', 'вопрос');
    await fits('вопрос о начатой партии');
    await goBack();
    await game.see('#resume');
    await game.click('#newGame');
    await game.click('#keepParty');
    await game.click('#newGame');
    await game.click('#dropParty');
    await game.click('#back');                // передумал уже на выборе стола
    await game.click('#resume');
    await game.see('#mine');
    same(await fieldText(), before, 'поле после отказа');
    await game.click('#leave');
    await game.click('#resume');
    // Из вопроса о конце хода кнопка ведёт сразу на титул.
    if ((await nowOn(game)).toSign) {
      await game.click('#endTurn');
      await game.see('#endAnyway');
      await game.click('#leave');
      await game.click('#resume');
    }
    same(await fieldText(), before, 'поле после титула');
  });
  await step('закрыли, пока ходят боты, — партия идёт так же и кончается тем же отчётом', async () => {
    while (!(await nowOn(game)).waiting) {
      const { toSign, asking } = await nowOn(game);
      if (toSign) await game.click(`#${toSign}`);
      else await game.click(asking ? '#endAnyway' : '#endTurn');
    }
    await reopen();
    await game.click('#resume');
    await game.see('#next');
    await playToReport(game);
    same(await game.text('#places'), expected, 'отчёт партии с закрытиями');
    await reopen();
    same(await titleButtons(), 'newGame', 'кнопки титула после отчёта');
  });
  await step('новая партия вместо начатой', async () => {
    await startParty(1);
    await game.click('#leave');
    await game.click('#newGame');
    await game.click('#dropParty');
    await game.click('#bots4');
    await game.click('#start');
    await game.see('#mine');
    await reopen();
    same(await game.text('.button-note'), 'Квартал 1 из 6, баллов 0', 'сохранена последняя партия');
  });
  await step('битая запись — титул без «Продолжить», игра идёт', async () => {
    for (const record of ['{"kind":1,"val', '{"kind":1,"value":{"game":{"players":4}}}', '{"kind":99,"value":{}}']) {
      await game.page.evaluate((text) => localStorage.setItem('ou_game', text), record);
      await reopen();
      same(await titleButtons(), 'newGame', `кнопки титула при записи ${record}`);
    }
    await startParty(1);
  });
  await leave();
  await step('хранилище закрыто браузером — игра идёт', async () => {
    game = await openGame(await browser.newContext(), url, {
      setup: () => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('нет доступа', 'SecurityError'); } }),
    });
    check(await game.page.evaluate(() => { try { return !localStorage; } catch { return true; } }), 'хранилище открыто');
    same(await titleButtons(), 'newGame', 'кнопки титула');
    await startParty(1);
    await playToReport(game, async ({ quarter }) => !quarter.startsWith('2'));
    await game.click('#leave');
    await game.click('#resume');              // пока страница открыта, партия цела
    await playToReport(game);
  });
  await leave();
}

// ---------- Прогон ----------

async function run(browser, url) {
  for (const [name, address] of [['сайт', url], ['веб-файл', pathToFileURL(web).href]]) {
    console.log(`— ${name}`);
    game = await openGame(await browser.newContext(), withSeed(address, SEED));
    await newGame();
    await twoPlayers();
    await manyPlayers(5);
    if (name === 'сайт') await manyPlayers(3);
    if (name === 'веб-файл') {
      const loaded = await game.page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name));
      same(loaded.join(', '), '', 'веб-файл что-то грузит снаружи');
    }
    await game.page.close();
    game = null;
    await closing(browser, address);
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
