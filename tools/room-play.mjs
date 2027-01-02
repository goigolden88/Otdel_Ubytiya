// Комната в браузере: две страницы играют партию через настоящий сервер (wrangler dev) — вход по ссылке,
// обрыв и возврат, вторая вкладка, бот за ушедшего, отчёт, ещё партия, опоздавший. Часть прогона
// `komnata` (smoke.mjs); входы в комнату нужны и снимкам (shots.mjs).
import { sleep } from './browser.mjs';
import { measure, openGame, startParty, withSeed } from './play.mjs';
import { startRooms } from './room-server.mjs';

function check(ok, what) {
  if (!ok) throw new Error(what);
}
const same = (actual, expected, what) => check(actual === expected, `${what}\n  ждали: ${expected}\n  вышло: ${actual}`);

// Выполняется в странице до её скриптов: соединения на виду, и их можно оборвать. __down — сети нет.
function wires() {
  const Real = window.WebSocket;
  window.__wires = [];
  window.__down = false;
  window.WebSocket = class extends Real {
    constructor(url) {
      super(window.__down ? 'ws://127.0.0.1:9/' : url);
      window.__wires.push(this);
    }
  };
}
export const setNet = (game, up) => game.page.evaluate((on) => {
  window.__down = !on;
  if (!on) window.__wires[window.__wires.length - 1].close();
}, up);

export const phone = (context, url, size = {}) => openGame(context, url, { setup: wires, ...size });
// По ссылке титула нет: сразу вход.
export const invited = (context, link, size = {}) => phone(context, link, { first: '#joinRoom', ...size });
export async function typeIn(game, selector, words) {
  await game.click(selector);
  await game.page.evaluate((s) => document.querySelector(s).select(), selector);
  await game.page.type(words);
}

export async function createRoom(game, name) {
  await game.click('#friends');
  await typeIn(game, '#roomName', name);
  await game.click('#createRoom');
  await game.see('#startRoom');
  return game.text('#roomLink');
}
export async function joinRoom(context, link, name, size) {
  const game = await invited(context, link, size);
  await typeIn(game, '#roomName', name);
  await game.click('#joinRoom');
  return game;
}

// Что на поле: свой участок, вопрос и можно ли ответить.
export const now = (game) => game.page.evaluate(() => {
  if (document.querySelector('.fx')?.childNodes.length) document.getElementById('turnLine')?.click();
  const has = (id) => document.getElementById(id) !== null, box = document.getElementById('window'), card = box ?? document;
  return {
    field: has('turnLine'), report: has('places'), finished: has('report'), window: box?.dataset.step ?? null,
    own: [...document.querySelectorAll('g[id^="yard-"]')].map((one) => ({ seat: Number(one.id.slice(5)), y: one.getBoundingClientRect().bottom })).sort((a, b) => b.y - a.y)[0]?.seat ?? null,
    close: ['closeCard', 'closeWindow'].find(has) ?? null, target: card.querySelector('.advised')?.id ?? null, waiting: has('next'),
    mine: has('endTurn') || has('endAnyway'), locked: document.querySelector('.field')?.classList.contains('locked') ?? false,
    line: document.getElementById('turnLine')?.textContent ?? '', quarter: document.getElementById('quarter')?.textContent ?? '',
    note: document.getElementById('roomNote').hidden ? '' : document.querySelector('#roomNote span').textContent,
  };
});

// Один шаг за человека, по совету; false — сейчас отвечать не ему.
export async function act(game) {
  const is = await now(game);
  if (!is.field || is.locked || is.report) return false;
  const go = (id) => game.click(`#${id}`, { gone: true });
  if (is.window === 'roll') return false;
  if (is.window === 'pay') await go('giveSeal');
  else if (is.target) await go(is.target);
  else if (is.close) await go(is.close);
  else if (is.finished) await go('report');
  else if (is.waiting) await go('next');
  else if (is.mine || is.window) throw new Error(`советчик молчит: ${JSON.stringify(is)}`);
  else return false;
  return true;
}

// Играют, пока не сбудется done(состояния); никто не может ходить долго — комната встала.
export async function playUntil(games, done, ms = 240_000) {
  const end = Date.now() + ms;
  let movedAt = Date.now(), was = '';
  for (;;) {
    const all = await Promise.all(games.map(now));
    if (await done(all)) return all;
    await Promise.all(games.map(act));
    // Кнопки нажимаются, а на экранах то же самое — тоже «стоит».
    const is = JSON.stringify(all);
    if (is !== was) [movedAt, was] = [Date.now(), is];
    if (Date.now() - movedAt > 20_000) throw new Error(`комната стоит: ${JSON.stringify(all)}`);
    if (Date.now() > end) throw new Error('партия в комнате не уложилась в срок');
    await sleep(25);
  }
}

const quick = (game) => game.page.media({ 'prefers-reduced-motion': 'reduce' });
const SIZES = [[320, 568, true], [360, 640, true], [390, 844, true], [844, 390, true], [1280, 800, false]];
async function fits(game, what) {
  for (const size of SIZES) {
    await game.page.resize(...size);
    await sleep(60);
    same((await game.page.evaluate(measure)).join('; '), '', `${what}, экран ${size[0]} × ${size[1]}`);
  }
  await game.page.resize(390, 844, true);
  await sleep(60);
}
const quiet = (game) => { game.page.errors.splice(0, game.page.errors.length, ...game.page.errors.filter((e) => !/WebSocket connection/.test(e))); };

export async function roomScenes(browser, step) {
  const rooms = await startRooms();
  try {
    await scenes(browser, rooms.url, step);
  } catch (e) {
    throw new Error(`${e.message}\n${rooms.log()}`);
  } finally {
    await rooms.close();
  }
}

async function scenes(browser, url, step) {
  const home = await browser.newContext(), away = await browser.newContext();
  const lena = await phone(home, withSeed(url, 7)), games = () => [lena, oleg];
  let oleg, link, solo;
  const errors = () => {
    for (const game of games()) {
      quiet(game);
      if (game.page.errors.length) throw new Error(`ошибки в консоли: ${game.page.errors.join('\n  ')}`);
    }
  };

  await step('комната: своя партия начата, заводят комнату — код и ссылка на виду', async () => {
    await startParty(lena, 3);
    solo = await lena.page.evaluate(() => localStorage.getItem('ou_game'));
    await lena.click('#leave');
    await lena.see('#friends');
    link = await createRoom(lena, 'Лена');
    check(/#komnata=[A-Z2-9]{10}$/.test(link), `в ссылке нет кода: ${link}`);
    same(await lena.page.evaluate(() => location.hash), link.slice(link.indexOf('#')), 'код в адресе страницы');
    same((await lena.text('#code')).replace(' ', ''), link.slice(-10), 'код на экране');
    await fits(lena, 'зал хозяина');
  });
  await step('по ссылке: имя — и в зале; хозяин видит, кто пришёл', async () => {
    oleg = await invited(away, link);
    await fits(oleg, 'вход');
    await typeIn(oleg, '#roomName', 'Олег');
    await oleg.click('#joinRoom');
    await oleg.see('#waitHost');
    check(!(await oleg.has('#startRoom')), 'гость может начать партию');
    for (const game of games()) await game.page.waitFor('двое в зале', () => document.querySelectorAll('#guests li').length === 2);
    await oleg.click('#own2');
    await lena.page.waitFor('участок Олега виден и занят', () => document.getElementById('own2').disabled && /Болото/.test(document.getElementById('guests').textContent));
    await lena.click('#players3');
    await oleg.page.waitFor('участков стало три', () => /1 участок займёт бот/.test(document.getElementById('filled').textContent));
    await fits(oleg, 'зал гостя');
  });
  await step('партия началась: каждый — за своим участком, внизу карты', async () => {
    await lena.page.evaluate(() => { const box = document.getElementById('adviser'); if (!box.checked) box.click(); });
    await lena.click('#startRoom');
    for (const game of games()) await game.see('#turnLine');
    const [a, b] = await Promise.all(games().map(now));
    check(a.own !== b.own, `оба за местом ${a.own}`);
    check(a.own !== 0 || b.own !== 0, 'оба за первым местом');
    for (const game of games()) await fits(game, 'поле комнаты');
    check((await lena.all('.title')).some((words) => words.includes('Олег')), 'на карте у Лены нет имени Олега');
    errors();
  });
  await step('ходы видны обоим: квартал сыгран с движением', async () => {
    await playUntil(games(), (all) => all.every((one) => one.quarter.startsWith('Квартал 2')));
    errors();
  });
  await step('связь оборвалась посреди своего хода: кнопки закрыты, сосед это видит, вернулся — вопрос ждёт', async () => {
    for (const game of games()) await quick(game);
    const seat = (await now(oleg)).own;
    await playUntil(games(), ([, one]) => one.mine && !one.window && !one.locked);
    const before = await now(oleg);
    await setNet(oleg, false);
    await oleg.page.waitFor('строка о связи', () => /Связь пропала/.test(document.getElementById('roomNote').textContent) && !document.getElementById('roomNote').hidden);
    check((await now(oleg)).locked, 'без связи ходы не закрыты');
    await lena.page.waitFor('участок Олега отмечен', (id) => /нет связи/.test(document.getElementById(id).textContent), `yard-${seat}`);
    await setNet(oleg, true);
    await oleg.page.waitFor('связь вернулась', () => document.getElementById('roomNote').hidden && !document.querySelector('.field').classList.contains('locked'));
    const after = await now(oleg);
    same(`${after.quarter} ${after.mine}`, `${before.quarter} ${before.mine}`, 'вопрос после возврата');
    await lena.page.waitFor('отметки больше нет', (id) => !/нет связи/.test(document.getElementById(id).textContent), `yard-${seat}`);
    errors();
  });
  await step('страницу перезагрузили — та же партия и то же место', async () => {
    const before = await now(oleg);
    await oleg.page.reload();
    await oleg.see('#turnLine');
    const after = await now(oleg);
    same(`${after.own} ${after.quarter}`, `${before.own} ${before.quarter}`, 'место и квартал');
    await quick(oleg);
  });
  await step('вторая вкладка забирает место, первая говорит об этом и может вернуть', async () => {
    const other = await openGame(away, link, { setup: wires, first: '#turnLine' });
    await oleg.page.waitFor('первая вкладка уступила', () => /в другой вкладке/.test(document.body.textContent));
    await oleg.click('#againRoom');
    await oleg.see('#turnLine');
    await other.page.waitFor('вторая уступила', () => /в другой вкладке/.test(document.body.textContent));
    await other.page.close();
  });
  await step('ушёл дольше минуты — ходит бот; вернулся — сказано об этом, и место снова его', async () => {
    await playUntil(games(), ([, one]) => one.mine && !one.window && !one.locked);
    await setNet(oleg, false);
    const end = Date.now() + 110_000;
    for (;;) {
      const is = await now(lena);
      if (is.mine || is.window && !is.close && is.window !== 'roll') break; // бот сходил — очередь дошла до Лены
      if (is.close || is.waiting) await act(lena);
      if (Date.now() > end) throw new Error(`бот за Олега не пошёл: ${JSON.stringify(is)}`);
      await sleep(200);
    }
    check(/ходит бот/.test(await lena.text('.map')), 'на карте не сказано, что за Олега бот');
    await setNet(oleg, true);
    await oleg.page.waitFor('сказано о боте', () => /за вас ходил бот/.test(document.getElementById('roomNote').textContent));
    await oleg.click('#noteRead');
    await lena.page.waitFor('отметки о боте больше нет', () => !/ходит бот/.test(document.querySelector('.map').textContent));
    errors();
  });
  await step('«Правила» из партии — и обратно в неё', async () => {
    await oleg.click('#rules');
    await oleg.see('.rules-part');
    await oleg.click('#back');
    await oleg.see('#turnLine');
  });
  await step('до годового отчёта: он один на всех', async () => {
    await playUntil(games(), (all) => all.every((one) => one.report));
    const points = (game) => game.page.evaluate(() => [...document.querySelectorAll('#places .fact b')].map((b) => b.textContent).join(' '));
    same(await points(oleg), await points(lena), 'счёт в отчётах');
    check((await lena.text('#places')).includes('Олег'), 'в отчёте Лены нет Олега');
    check(!(await oleg.has('#again')), 'гость может начать ещё партию');
    for (const game of games()) await fits(game, 'отчёт комнаты');
    errors();
  });
  await step('«Ещё партия» у хозяина — поле у обоих; опоздавший садится за бота', async () => {
    await lena.click('#again');
    for (const game of games()) await game.see('#turnLine');
    const late = await joinRoom(await browser.newContext(), link, 'Ира');
    await late.see('#turnLine');
    const seats = new Set((await Promise.all([lena, oleg, late].map(now))).map((one) => one.own));
    same(seats.size, 3, 'мест у троих');
    for (const game of games()) await game.page.waitFor('Ира на карте', () => /Ира/.test(document.querySelector('.map').textContent));
    await quick(late);
    await playUntil([lena, oleg, late], (all) => all.every((one) => one.quarter.startsWith('Квартал 2')));
    await late.page.close();
  });
  await step('своя партия на телефоне цела, в комнату можно вернуться с титула', async () => {
    same(await lena.page.evaluate(() => localStorage.getItem('ou_game')), solo, 'запись своей партии');
    // У Лены может ждать окно: «Назад» закрывает его или ведёт на титул сразу.
    for (let i = 0; i < 5 && !(await lena.has('#resume')); i++) {
      await lena.page.evaluate(() => history.back());
      await sleep(200);
    }
    await lena.see('#resume');
    same(await lena.page.evaluate(() => location.hash), '', 'код в адресе титула');
    await lena.click('#resume');
    await lena.see('#yard-0');
    same((await now(lena)).own, 0, 'своё место в своей партии');
    await lena.click('#leave');
    await lena.click('#friends');
    await lena.click('#resumeRoom');
    await lena.see('#turnLine');
    check(/#komnata=/.test(await lena.page.evaluate(() => location.hash)), 'в адресе нет кода');
  });
}

if (/[\\/]room-play\.mjs$/.test(process.argv[1] ?? '')) console.error('Запускать: npm run smoke -- komnata');
