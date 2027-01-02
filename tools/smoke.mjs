// npm run smoke — собранную игру проходит настоящий Chrome: сайтом из dist/ и
// одним файлом из dist-web/. Сборку делает команда в package.json. Ошибка в
// консоли страницы, несошедшийся шаг или зависание — код выхода 1.
// npm run smoke -- <часть> — одна часть из parts.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EVENTS, FINAL_AUDIT } from '../src/data/events.ts';
import { ORDERS } from '../src/data/orders.ts';
import { DISTRICTS } from '../src/data/tables.ts';
import { ME } from '../src/party.ts';
import { launch, sleep } from './browser.mjs';
import { PARTS } from './parts.mjs';
import { roomScenes } from './room-play.mjs';
import {
  BARGAINS, beforeNotes, choiceFaults, creditorHas, giveNote, largeType,
  ADVICE, DEALS, called, endByAdvice, watched, watchSteps, OPENER, PAPERS, QUARTERS, RISKS, ROOT, askToEnd, choose, endTurn, hurryOn, litPlaces, look, measure, mine, motionOver, nowOn, openComplaint,
  openDeal, openFolder, openGame, openRisk, passTurn, passTurns, pieceId, playByAdvice, playToReport, reachable, readCard, resizeTo, seeStep, serve, sign, startParty as start,
  beforeCards, belowNow, fullStation, seeMyTurn, unfoldRules,
  cardFaults, gameNow, layOrders, optionsNow, orderAdvice, playOrder, rivalHands, takeFaults, toFinalAudit, toMyTurn as reachMyTurn, toTake, withSeed, writeFolders,
} from './play.mjs';

const LIMIT_MS = 1_500_000;                 // весь прогон: с приказами — 836 с, на GitHub — частями
const PART_LIMIT_MS = 450_000;              // одна часть
const SEED = 7;                             // в адресе страницы: партии прогона всегда одни и те же
const web = path.join(ROOT, 'dist-web', 'otdel-ubytiya.html');

let game = null;            // открытая сейчас игра — чтобы при провале показать экран
let passed = 0;             // сколько шагов пройдено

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
  passed++;
  console.log(`✓ ${name} (${((Date.now() - from) / 1000).toFixed(1)} с)`);
}

async function fits(what) {
  for (const [width, height] of [[320, 568], [320, 844], [360, 640], [360, 740], [360, 844], [844, 390], [740, 360], [640, 360], [592, 340], [568, 320], [533, 320], [800, 600], [390, 844]]) {
    await resizeTo(game, width, height);
    same((await game.page.evaluate(measure)).join('; '), '', `${what}, экран ${width} × ${height}`);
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
      same((await game.all('.choices [aria-pressed="true"]')).join(), String(bots), 'выбрано ботов');
      same((await game.text('#fate')).includes('Смежник'), bots === 1, `«Смежник» при ${bots} ботах`);
      check(/квартал.*зон.*минут/.test(await game.text('#summary')), 'нет строки о партии');
      await fits(`«Новая партия», ботов ${bots}`);
      for (const [width, height] of [[844, 390], [740, 360], [640, 360], [360, 640]]) {
        await resizeTo(game, width, height);
        const low = await game.page.evaluate(() => { window.scrollTo(0, 0); return Math.round(document.getElementById('start').getBoundingClientRect().bottom - innerHeight); });
        check(low <= 0, `ботов ${bots}, экран ${width} × ${height}: «Принять участок» ниже края на ${low} px`);
      }
    }
  });
  await step('участок: сначала случайный, выбирается любой — со знаком и начальником', async () => {
    const chosen = async () => (await game.all('.lands [aria-pressed="true"]')).join();
    same(await chosen(), 'Случайный', 'участок до выбора');
    same(await count('.lands .land'), DISTRICTS.length, 'участков на выбор');
    same(await count('.lands .chief-picture'), DISTRICTS.length, 'лиц начальников');
    for (const [face, name] of DISTRICTS.entries()) {
      await game.click(`#own${face}`);
      check((await chosen()).startsWith(name), `выбран не «${name}»: ${await chosen()}`);
    }
    await fits('«Новая партия», участок выбран');
    await game.click('#ownAny');
    same(await chosen(), 'Случайный', 'передумали');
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

const points = async () => (await mine(game)).points;
const seals = async () => (await mine(game)).seals;
const actions = async () => (await mine(game)).actions;
const leftTabs = async () => (await game.all('.tab.left')).length;     // убыли с выбранного места в этом ходу
const count = (selector) => game.page.evaluate((s) => document.querySelectorAll(s).length, selector);
// Ничего не выбрано — на листе новости и пришедшие.
const unselect = async () => { if (await game.has('#tabPlace')) await game.page.evaluate(() => document.querySelector('.map .ground').dispatchEvent(new MouseEvent('click', { bubbles: true }))); };
const number = async (selector) => Number((await game.text(selector)).replace('−', '-'));

// До конца партии на экране нет ни слова о том, что за чужой дверью.
async function secretKept(where) {
  const leak = (await game.text('body')).match(/.*(в сейфе|в сейф легла|за ней пусто).*/i);
  check(!leak, `${where}: видно, что за дверью — «${leak?.[0]}»`);
}

const startParty = (bots, options) => start(game, bots, options);

const myTurn = async () => { const now = await nowOn(game); return now.mine && !now.window; };

// До своего следующего хода: карты читает, другим соседям не отказывает.
const toMyTurn = () => reachMyTurn(game);

// Годовой отчёт: слагаемые каждого сходятся с итогом, путь назван, протокол не пуст.
async function reportAdds() {
  const rows = await game.page.evaluate(() => {
    const number = (el) => Number(el.innerText.replace('−', '-'));
    return [...document.querySelectorAll('#places > li')].map((li) => ({
      total: number(li.querySelector('.fact b')), sum: [...li.querySelectorAll('.articles b')].reduce((all, b) => all + number(b), 0),
      articles: li.querySelectorAll('.articles li').length,
    }));
  });
  for (const { total, sum, articles } of rows) same(`${sum}, статей ${articles}`, `${total}, статей 8`, 'слагаемые против итога');
  await says('#path', 'уть');
  check((await game.text('#myLine')).length > 10, 'не сказано, чего мне не хватило');
  const odd = (await game.all('#oddities li')).length;
  check(odd >= 3 && odd <= 5, `в протоколе нелепых дел записей — ${odd}`);
}

const says = async (selector, words) => {
  const text = await game.text(selector);
  check(text?.includes(words), `${selector}: нет слов «${words}», а есть «${text}»`);
};

async function wholeParty(bots) {
  let turns = 0;
  await playToReport(game, async ({ quarter }) => {
    turns++;
    await fits(`поле, ботов ${bots}, квартал ${quarter}`);
    same((await game.all('#arrivals li')).length, 2, 'новых дел в начале хода');
    await secretKept(`поле, квартал ${quarter}`);
    check((await look(game, 'place-d0')).includes('План: «'), 'на листе своего участка нет личного плана');
    check(await game.has('#yard-0 #plan'), 'на карте нет карточки плана');
    const [now, , all] = quarter.split(' ');
    same(/Годовая сверка/.test(await game.text('#quarterCard')), now === all, `«Годовая сверка» в квартале ${quarter}`);
    // Вся карта — на одном экране: ни участки, ни зоны искать прокруткой не надо.
    same(await game.page.evaluate(() => [...document.querySelectorAll('[id^="yard-"], [id^="zone-"]')].filter((el) => {
      const box = el.getBoundingClientRect();
      return box.top < -1 || box.left < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight;
    }).map((el) => el.id).join()), '', 'места за краем экрана');
  });
  same(turns, { 1: 8, 3: 7, 5: 6 }[bots], `своих ходов за партию, ботов ${bots}`);
  same((await game.all('#places > li')).length, bots + 1, 'строк в годовом отчёте');
  await reportAdds();
  await fits('годовой отчёт');
}

async function twoPlayers() {
  await step('«Принять участок»: поле на двоих', async () => {
    await startParty(1);
    same(await count('#yard-0 .ban'), 2, 'запретов на участке');
    same(await count('[id^="zone-"]'), 2, 'зон');
    same(await count('[id^="yard-"]') - 1, 2, 'соседей: бот и «Смежник»');
    same(await game.text('#quarter'), 'Квартал 1 из 8', 'квартал');
    await look(game, 'place-d1');
    same(await count('#panel .chief-picture'), 1, 'лицо соседа на его листе');
    await fits('лист соседа');
    await unselect();
  });
  await step('остались действия — один вопрос; подпись тратит действие, закрытие даёт баллы', async () => {
    await askToEnd(game);
    check(/Ещё действий: 3/.test(await game.text('#turnLine')), 'нет вопроса об оставшихся действиях');
    await fits('вопрос о конце хода');
    await goBack();
    await game.see('#endTurn');               // «Назад» закрыл вопрос, а не поле
    await game.click('#endTurn');
    await game.click('#keepWorking');
    let closed = 0;
    for (let left = 2; left >= 0; left--) {
      const { toSign } = await nowOn(game);
      if (!toSign) break;
      const before = await points();
      await choose(game, pieceId(toSign));
      same(await actions(), left + 1, 'действий, пока зверя только выбрали');
      await sign(game, pieceId(toSign));
      same(await actions(), left, 'осталось действий после подписи');
      if (await game.has('.gone')) {        // выбран убывший: лист говорит, что с ним стало
        closed++;
        check(/^гр\. .+убыл .+\./s.test(await game.text('.gone')), 'на листе убывшего нет имени или рассказа об отъезде');
        check(await points() > before, 'дело закрыто, а баллов не прибавилось');
      }
      if (left === 1) {
        await look(game, 'place-z0');
        await why('#raid-0', 'стоит 2 действия, осталось 1');
        check(!(await game.has('#go-raid')), 'на карте жетон хода, на который нет действий');
      }
    }
    check(closed > 0, 'за ход не закрыто ни одного дела: взять другое зерно');
    await fits('поле с убывшим');
  });
  await step('ходы ботов идут сами, протокол открывается и закрывается', async () => {
    await game.click('#endTurn');
    await game.see('#next');
    await game.see('#closeCard, #refuseRisk'); // «Дальше» не нажимали: бот сходил, квартал новый
    check(!(await game.has('#endTurn')), 'второй квартал начинает бот, а ход уже мой');
    await readCard(game);
    await seeMyTurn(game);
    check((await game.all('#news li')).length >= 3, 'в новостях нет своего хода, начала квартала и хода бота');
    await game.click('#protocol');
    await game.see('#back');
    check(/Квартал 1 из 8/.test(await game.text('body')), 'в протоколе нет первого квартала');
    await fits('протокол');
    await secretKept('протокол');
    await game.click('#back');
    await game.see('#yard-0');
  });
  await step('партия с одним ботом — до отчёта, «Ещё партия» — тот же стол', async () => {
    let turns = 0;
    await playToReport(game, async ({ quarter }) => {
      turns++;
      await fits(`поле, ботов 1, квартал ${quarter}`);
      await secretKept(`поле, квартал ${quarter}`);
    });
    same(turns, 7, 'своих ходов после первого');
    same((await game.all('#places > li')).length, 2, 'строк в годовом отчёте');
    await reportAdds();
    await fits('годовой отчёт');
    await game.click('#again');
    await game.see('#yard-0');
    same(await game.text('#quarter'), 'Квартал 1 из 8', 'новая партия — с первого квартала');
    same(await count('[id^="yard-"]') - 1, 2, 'соседей в новой партии');
    await playToReport(game);
    await game.click('#toTitle');
    await game.see('#newGame');
  });
}

async function manyPlayers(bots) {
  await step(`партия, ботов ${bots}, — до отчёта и на титул`, async () => {
    await startParty(bots);
    same(await count('[id^="yard-"]') - 1, bots, 'соседей');
    await wholeParty(bots);
    await game.click('#toTitle');
    await game.see('#newGame');
  });
}

// ---------- Рискнуть ----------

const windowGone = () => game.page.waitFor('окно закрылось', () => document.getElementById('window') === null);
const why = async (selector, reason) => {
  check(await game.has(`${selector}:disabled`), `${selector}: нажимается, хотя нельзя`);
  // В окне причина — на самой кнопке, на листе — строкой под кнопками.
  const words = await game.page.evaluate((s) => {
    const node = document.querySelector(s), row = node.closest('.acts-row');
    return row ? [...row.parentNode.querySelectorAll('.why')].map((p) => p.innerText).find((text) => text.toLowerCase().includes(node.title.toLowerCase())) ?? '' : node.innerText;
  }, selector);
  check(words.toLowerCase().includes(reason.toLowerCase()), `${selector}: не говорит «${reason}», а «${words}»`);
};

// Бросить и дождаться следующего окна — не дольше полутора секунд.
async function throwDie(step) {
  await game.click('#throw');
  const from = Date.now();
  await seeStep(game, step);
  const took = Date.now() - from;
  check(took <= 1500, `итог броска — через ${took} мс`);
  await fits(`окно «${await game.text('#windowTitle')}»`);
}

async function toField() {
  await game.click('#closeWindow');
  await windowGone();
}

async function risks(browser, address) {
  const from = async (risk, name, action, options) => {
    const { seed, bots, move } = RISKS[risk]();
    await step(`${name} (зерно ${seed})`, async () => {
      const context = await browser.newContext(), url = withSeed(address, seed);
      game = await openGame(context, url, options);
      await startParty(bots);
      await action(move, async () => {
        await game.page.close();
        game = await openGame(context, url, options);
      });
    });
    await game.page.close();
    game = null;
  };

  await from('seal', 'не хватило одного: закрыли игру на вопросе — вопрос и бросок те же, печать спасает', async (move, reopen) => {
    await openRisk(game, move);
    await throwDie('seal');
    const question = await game.text('#window'), stamps = await seals();
    await reopen();
    await game.click('#resume');
    await seeStep(game, 'seal');
    same(await game.text('#window'), question, 'вопрос после закрытия');
    await goBack();
    await game.click('#resume');              // «Назад» с вопроса — на титул, вопрос ждёт
    await seeStep(game, 'seal');
    await game.page.reload();
    await seeStep(game, 'seal');
    await game.click('#paySeal');
    await seeStep(game, 'outcome');
    check(await game.has('#windowTotal'), 'печать заплачена, а дело не закрыто');
    await goBack();                           // окно закрыл «Назад», поле осталось
    await windowGone();
    same(await seals(), stamps - 1, 'печатей после доплаты');
    await look(game, 'place-d0');
    same(await leftTabs(), 1, 'убывших на листе участка');
  });
  if (address.startsWith('file:')) return;

  await from('forceDone', 'выезд: шансы, выход без потерь, успех, второе особое закрыто', async (move) => {
    const before = await fieldText();
    await openRisk(game, move);
    same(`${await game.text('#chanceFrom')}, ${await game.text('#chancePlain')}, ${await game.text('#chanceSealed')}`, 'с 5, 33 %, 50 %', 'шансы голого выезда');
    await fits('окно выезда');
    await game.click('#notNow');
    await windowGone();
    await openRisk(game, move);
    await goBack();
    await windowGone();
    await openRisk(game, move);
    await game.page.press('Escape');
    await windowGone();
    same(await fieldText(), before, 'поле после отказа от броска');
    const promised = (await openRisk(game, move), await number('#windowGain'));
    await throwDie('outcome');
    check(/За рекордный срок/.test(await game.text('#windowTerms')), 'нет слагаемого «за рекордный срок»');
    same(await number('#windowTotal'), promised, 'баллы против обещанных');
    await toField();
    same(await actions(), 2, 'действий после выезда');
    check(await game.has('.gone.leaving'), 'на поле нет убывшего');
    for (const place of ['place-z0', 'place-z1', 'place-d0']) {
      await look(game, place);
      for (const id of await game.page.evaluate(() => [...document.querySelectorAll('[id^="raid-"], [id^="meeting-"], #folder, #complaint')].map((b) => b.id))) {
        // Дел нет или они толстые — своя причина, не хуже.
        if (!id.startsWith('meeting-') || !/не по силам|дел здесь нет/.test(await game.text('#panel'))) await why(`#${id}`, 'особое действие уже было');
      }
      check(!(await count('[id^="go-"]')), `${place}: на карте жетон второго особого действия`);
    }
    for (const id of await game.page.evaluate(() => [...document.querySelectorAll('.token.can .hit')].map((hit) => hit.id.slice(6)))) {
      await choose(game, id);
      await why(`#force-${id}`, 'особое действие уже было');
      same(await litPlaces(game), 0, 'светящихся мест после особого действия');
    }
  });

  await from('court', 'проигранный выезд: суд, вето видно на поле и закрывает собрание с самовывозом', async (move) => {
    await openRisk(game, move);
    await throwDie('outcome');
    check(/Зайцева/.test(await game.text('#verdict')), 'на суде говорит не активистка');
    check(/Вето на сборы — до конца квартала 2/.test(await game.text('#windowChanges')), 'не сказано, какое вето и до какого квартала');
    await toField();
    check(await game.has('#yard-0 .veto'), 'вето не видно на карте');
    check(/Вето на сборы/.test(await look(game, 'place-d0')), 'вето не названо на листе участка');
    await fits('поле с вето');
    await game.click('#endTurn');
    for (let left = 200; !(await game.text('#quarter')).startsWith('Квартал 2') || !(await myTurn()); left--) {
      check(left, 'второй квартал не наступил');
      const { asking, waiting, window: shown } = await nowOn(game);
      if (shown) await game.click(`#${shown}`);
      else if (asking) await game.click('#endAnyway');
      else if (waiting) await hurryOn(game);
      else await game.click('#endTurn');
    }
    await look(game, 'place-z0');
    await why('#raid-0', 'вето суда');
    if (!/не по силам|дел здесь нет/.test(await look(game, 'place-d0'))) await why('#meeting-0', 'вето суда');
    check(/выезд без бумаг не удался \(выпало \d\)/.test(await game.text('#news')), 'в новостях нет итога броска');
  });

  await from('lost', 'чистая 1: вопроса о печати нет, зверь выиграл дело', async (move) => {
    await openRisk(game, move);
    await game.click('#throw');
    await game.click('#hurry');
    // Уже на следующем шаге: нажатие остановило кубик, ждать его не пришлось.
    same(await game.page.evaluate(() => document.getElementById('window').dataset.step), 'outcome', 'шаг после «Не ждать»');
    same(await game.text('#windowTitle'), 'Зверь выиграл дело', 'итог');
    await toField();
    check(/выиграл дело и остаётся/.test(await game.text('.gone')), 'на поле зверь уехал, а он выиграл');
  });

  await from('meetingDone', 'собрание: дела выбирает человек, не больше двух', async (move) => {
    // Запасной путь: кнопка листа, дела — в окне.
    await look(game, 'place-d0');
    await game.click(OPENER.meeting(move));
    await seeStep(game, 'stakes');
    check(await game.has('#throw:disabled'), 'собрание без дел');
    for (const id of move.cases) await game.click(`#pick-${id}`);
    check(await game.has('.pick:disabled'), 'третье дело выбирается');
    await fits('окно собрания');
    await game.click('#notNow');
    await windowGone();
    // И с карты: подходящих больше двух — их отмечают касанием, третий вытесняет первого.
    await game.click('#go-meeting');
    check(await game.has('#gatherGo:disabled'), 'собрать некого, а кнопка нажимается');
    await fits('собрание: кого собрать');
    await goBack();
    await game.page.waitFor('«Назад» закрыл вопрос', () => !document.getElementById('asked'));
    await openRisk(game, move);
    const promised = await number('#windowGain');
    await throwDie('outcome');
    check(await number('#windowTotal') >= promised, 'дали меньше обещанного');
    await toField();
    same(await leftTabs(), 2, 'убывших после собрания');
  });

  await from('meetingFailed', 'собрание не удалось: карта последствия и что изменилось', async (move) => {
    await openRisk(game, move);
    await throwDie('outcome');
    check(/дело теперь/.test(await game.text('#windowChanges')), 'не сказано, что изменилось');
    await toField();
    same(await leftTabs(), 0, 'убывших после неудачного собрания');
  });

  await from('raidDone', 'самовывоз удался: дела уходят по одному', async (move) => {
    await openRisk(game, move);
    await fits('окно самовывоза');
    const promised = await number('#windowGain'), cases = (await game.all('#window .terms .term')).length;
    await throwDie('outcome');
    await game.page.waitFor('все дела ушли', () => document.querySelector('.leaver.waiting') === null);
    same(await game.page.evaluate(() => document.querySelectorAll('.leaver .suitcase').length), cases, 'чемоданов — по числу убывших');
    check((await game.all('.leaver')).some((row) => row.startsWith('Личный план')), 'нет строки личного плана');
    check(await number('#windowTotal') >= promised, 'дали меньше обещанного');
    await toField();
    const zone = await leftTabs();
    await look(game, 'place-d0');
    same(zone + await leftTabs(), cases, 'убывших после самовывоза');
    same(await actions(), 1, 'действий после самовывоза');
    same(await count('#yard-0 .token'), 0, 'дел на участке');
  });

  await from('raidFailed', 'самовывоз не удался: «Вынесли отдел», анимации в телефоне отключены', async (move) => {
    const cases = await count('#yard-0 .token');
    await openRisk(game, move);
    await game.page.waitFor('можно бросить', () => !document.getElementById('throw').disabled);
    const at = await game.page.evaluate(() => {
      document.getElementById('throw').click();
      return document.getElementById('window').dataset.step;
    });
    check(at !== 'roll', 'кубик крутится при отключённых анимациях');
    if (at === 'seal') await game.click('#skipSeal');
    await seeStep(game, 'outcome');
    same(await game.text('#windowTitle'), 'Вынесли отдел', 'итог');
    await fits('«Вынесли отдел»');
    await toField();
    same(await seals(), 0, 'печатей после провала');
    same(await count('#yard-0 .token'), cases, 'дел на участке');
    same(await count('.fx > *'), 0, 'движение на карте при отключённых анимациях');
  }, { setup: () => { window.matchMedia = (query) => ({ matches: query.includes('reduce') }); } });
}

// ---------- Договор ----------

async function deals(browser, address) {
  const from = async (deal, name, action) => {
    const { seed, bots, move } = DEALS[deal]();
    await step(`${name} (зерно ${seed})`, async () => {
      const context = await browser.newContext(), url = withSeed(address, seed);
      game = await openGame(context, url);
      await startParty(bots);
      await action(move, async () => {
        await game.page.close();
        game = await openGame(context, url);
      });
    });
    await game.page.close();
    game = null;
  };
  const open = (move) => openDeal(game, move);
  const neighbour = (seat) => look(game, `place-d${seat}`);
  await from('move', 'переселить соседу: оба соседа и итог видны заранее, «Назад» ничего не тратит', async (move) => {
    const before = await fieldText(), had = await points(), stamps = await seals();
    await open(move);
    await fits('окно переселения');
    same((await game.all('#offers .offer')).length, 2, 'соседей в окне');
    const other = [1, 3].find((seat) => seat !== move.to);
    check(await game.has(`#to-${other}:disabled`) && await game.has(`#note-${other}:disabled`), 'у соседа, где зверь «лишний», кнопки нажимаются');
    await says('#offers .why', 'Зверь и там «лишний»');
    same(await game.text(`#to-${move.to}`), `Как обычно · ${await game.text('#dealTerms .worth')}`, 'кнопка бесплатного соседа');
    await says('#offers', 'Примет: участку +1 балл');
    await says('#dealTerms', 'Договор № 1, в годовом отчёте ещё');
    await goBack();
    await windowGone();
    same(await fieldText(), before, 'поле после «Назад»');
    await open(move);
    const now = await number('#dealTerms .worth');
    await game.click(`#to-${move.to}`);
    await windowGone();
    same(await points() >= had + now, true, 'баллы после переселения — не меньше обещанных');
    same(`${await seals()}, ${await actions()}`, `${stamps}, 2`, 'печати и действия');
    await says('.gone', 'поселился');
    check(/Договоры 1\s+За них в отчёт 1/.test(await look(game, 'place-d0')), 'на листе участка нет договора');
    check(/Поселился по договору/.test(await neighbour(move.to)), 'у хозяина нет строки «Поселился»');
    await fits('поле после переселения');
    const { toSign } = await nowOn(game);
    await choose(game, pieceId(toSign));
    check(await game.has('[id^="move-"]') && !(await game.has('[id^="move-"]:not(:disabled), [id^="send-"]:not(:disabled)')), 'второе особое действие за ход нажимается');
    await why('[id^="force-"]', 'особое действие уже было');
    same(await litPlaces(game), 0, 'светящихся мест после особого действия');
  });

  await from('moveFee', 'сосед возьмёт печать: цена на кнопке, нажатие — согласие', async (move) => {
    const stamps = await seals();
    await open(move);
    const now = await game.text('#dealTerms .worth');
    same(await game.text(`#to-${move.to}`), `За печать · ${now}`, 'кнопка с ценой');
    await game.click(`#to-${move.to}`);
    await windowGone();
    same(await seals(), stamps - 1, 'печатей после сделки');
    await says('#turnLine', `Договор № 1 заключён: ${now}`);
  });

  await from('smezhnik', '«Смежник»: без печати — причина на кнопке, с печатью — принимает', async (move) => {
    const stamps = await seals();
    const setSeals = async (n) => {         // запись партии с другим числом печатей
      await game.page.evaluate((value) => {
        const record = JSON.parse(localStorage.getItem('ou_game'));
        record.value.game.districts[0].seals = value;
        localStorage.setItem('ou_game', JSON.stringify(record));
      }, n);
      await game.page.reload();
      await game.see('#yard-0');
    };
    await setSeals(0);
    await open(move);
    await why(`#to-${move.to}`, 'нужна печать, а её нет');
    await fits('«Смежник» без печати');
    await game.click('#notNow');
    await setSeals(stamps);
    await open(move);
    await game.click(`#to-${move.to}`);
    await windowGone();
    same(await seals(), stamps - 1, 'печатей после «Смежника»');
    check(/Поселился по договору/.test(await neighbour(move.to)), 'у «Смежника» нет жильца');
  });

  await from('send', 'переслать дело из зоны: только туда, где зверь «лишний»', async (move) => {
    const cases = async () => Number((await neighbour(move.to)).match(/Открытые дела (\d+)/)[1]), before = await cases();
    await open(move);
    await fits('окно пересылки');
    await why('#offers button.plain', 'законен');
    await says('#offers', 'Открытых дел там станет');
    await says('#offers', 'Вымпел');
    await game.click(`#to-${move.to}`);
    await windowGone();
    await says('.gone', 'дело переслано');
    await fits('поле после пересылки');
    same(await cases(), before + 1, 'открытых дел у соседа');
  });

  // ── То же — касанием карты ──

  await from('move', 'с карты: выбрал зверя — сосед светится, жетон у него — спросит условия, участок — только покажет; куда нельзя — сказано почему', async (move) => {
    const had = await points(), left = await actions(), other = [1, 3].find((seat) => seat !== move.to);
    await choose(game, move.case);
    same(await litPlaces(game), await reachable(game), 'светится мест');
    check(await litPlaces(game) >= 1 && await game.has('#go-force'), 'не светится сосед или нет жетона выезда');
    await fits('выбран зверь: куда можно');
    await game.click(`#place-d${other}`);
    await says('#panel [role="alert"]', 'зверь и там «лишний»');
    same(`${await points()}, ${await actions()}`, `${had}, ${left}`, 'баллы и действия после отказа');
    await fits('сосед не примет');
    await game.click(`#go-move-${other}`);
    same(`${await points()}, ${await actions()}`, `${had}, ${left}`, 'баллы и действия после серого жетона');
    await game.click(`#place-d${move.to}`);
    await says('#pointed', 'поселить +');
    check(await game.has('.chosen-token'), 'зверь перестал быть выбран');
    await fits('навели на соседа');
    same(`${await points()}, ${await actions()}`, `${had}, ${left}`, 'баллы и действия, пока только навели');
    await game.click(`#go-move-${move.to}`);
    await game.see('#asked');
    same(`${await points()}, ${await actions()}`, `${had}, ${left}`, 'баллы и действия, пока не решили, на каких условиях');
    await game.click('#dealGo');
    same(await actions(), left - 1, 'действий после переселения с карты');
    check(!(await game.has('#window')), 'переселение с карты открыло окно');
    check(await points() > had, 'баллов не прибавилось');
    await says('.gone', 'поселился');
    await motionOver(game);
    check(/Поселился по договору/.test(await neighbour(move.to)), 'у хозяина нет строки «Поселился»');
  });

  await from('moveFee', 'с карты: за печать — сперва вопрос; «Не сейчас» и «Назад» ничего не тратят', async (move) => {
    const stamps = await seals(), left = await actions();
    await choose(game, move.case);
    await game.click(`#go-move-${move.to}`);
    check(/^За печать · \+\d+$/.test(await game.text('#dealGo')), `кнопка с ценой: ${await game.text('#dealGo')}`);
    await fits('вопрос о печати на листе');
    await game.click('#mapNo');
    check(!(await game.has('#asked')), 'вопрос не закрылся');
    await game.click(`#go-move-${move.to}`);
    await game.see('#asked');
    await goBack();
    await game.page.waitFor('«Назад» закрыл вопрос', () => !document.getElementById('asked'));
    same(`${await seals()}, ${await actions()}`, `${stamps}, ${left}`, 'печати и действия, пока не решили');
    await game.click(`#go-move-${move.to}`);
    await game.click('#dealGo');
    same(`${await seals()}, ${await actions()}`, `${stamps - 1}, ${left - 1}`, 'печати и действия после сделки');
  });

  await from('send', 'с карты: переслать — жетоном у соседа, где зверь «лишний»', async (move) => {
    const cases = () => count(`#yard-${move.to} .token`), before = await cases();
    await choose(game, move.case);
    await fits('выбран зверь из зоны');
    await game.click(`#go-send-${move.to}`);
    same(await cases(), before + 1, 'фишек у соседа');
    await says('.gone', 'дело переслано');
  });

  await from('move', 'движение: ход бота виден, касание доигрывает, итог тот же, что без движения', async () => {
    const board = () => game.page.evaluate(() => document.querySelector('.map .live').innerHTML);
    await endTurn(game);
    await game.page.waitFor('карта движется', () => document.querySelector('.fx').childNodes.length > 0);
    // Пока едет чужой ход, строка, участок и табличка — о том, кто ходит, а не о том, что вышло.
    const during = await game.page.evaluate(() => ({ line: document.getElementById('turnLine').textContent,
      yard: document.querySelector('.title.moving')?.parentNode.id ?? null, moving: document.querySelector('.fx').childNodes.length > 0 }));
    if (during.moving) same(`${during.line}, ${during.yard}`, `Ходит ${called(DEALS.move()).chief(1)}, yard-1`, 'строка и участок во время хода');
    // Касание в середине движения: оно кончается сразу, и всё стоит на своих местах.
    await game.click('#turnLine');
    same(await count('.fx > *'), 0, 'движение после касания');
    same(await count('.coming'), 0, 'фишек, оставшихся невидимыми');
    const stopped = await board();
    await game.page.evaluate(() => dispatchEvent(new Event('resize')));
    same(await board(), stopped, 'карта после доигранного движения');
    await toMyTurn();
    await motionOver(game);
    same(await count('.coming'), 0, 'фишек, оставшихся невидимыми');
  });

  await from('move', 'касание цели посреди движения: место выбрано с первого раза, слой движения касаний не ловит', async () => {
    await endTurn(game);
    const at = await game.page.waitFor('карта движется', () => {
      const fx = document.querySelector('.fx');
      if (!fx.querySelector('.ghost')) return null;
      // Ни одна копия касания не перехватывает.
      const caught = [...fx.querySelectorAll('path')].some((path) => {
        const box = path.getBoundingClientRect();
        return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('.fx');
      });
      const box = document.getElementById('place-d0').getBoundingClientRect();
      return { caught, x: box.left + box.width * 0.6, y: box.top + 8 };
    });
    check(!at.caught, 'слой движения перехватывает касания');
    await game.page.mouseClick(at.x, at.y);
    same(await count('.fx > *'), 0, 'движение после касания');
    same(await game.page.evaluate(() => document.getElementById('tabPlace')?.dataset.place), 'place-d0', 'место, которого коснулись');
  });

  await from('moveFee', 'двойное касание соседа и жетона: вопрос и причина остаются; Enter — то же касание', async (move) => {
    const twice = async (id) => {
      const at = await game.page.evaluate((s) => { const box = document.querySelector(`${s}`).getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + 8 }; }, id);
      await game.page.mouseClick(at.x, at.y);
      await game.page.mouseClick(at.x, at.y);
    };
    const other = [1, 3].find((seat) => seat !== move.to);
    await choose(game, move.case);
    await twice(`#place-d${other}`);
    check(await game.has('#panel [role="alert"]'), 'причина мелькнула и пропала');
    await twice(`#place-d${move.to}`);
    check(await game.has('#pointed'), 'слова о соседе мелькнули и пропали');
    await twice(`#go-move-${move.to}`);
    check(await game.has('#dealGo'), 'вопрос мелькнул и пропал');
    await game.click('#mapNo');
    const events = await game.page.evaluate((id) => {
      let clicks = 0;
      document.querySelector('.field').addEventListener('click', () => { clicks++; }, true);
      document.getElementById(id).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return clicks;
    }, `go-move-${move.to}`);
    same(events, 1, 'касаний от Enter');
    check(await game.has('#dealGo'), 'Enter ничего не нажал');
  });

  await from('move', '«меньше движения»: ничего не едет, а кто сходил — сказано', async (move) => {
    await game.page.media({ 'prefers-reduced-motion': 'reduce' });
    await game.page.evaluate(() => {
      window.moved = 0;
      new MutationObserver((list) => { window.moved += list.filter((m) => m.target.closest?.('.fx') && m.addedNodes.length).length; })
        .observe(document.querySelector('.map-box'), { childList: true, subtree: true });
    });
    await choose(game, move.case);
    same(await game.page.evaluate(() => getComputedStyle(document.querySelector('.lit-place')).animationName), 'none', 'мерцание светящихся мест');
    await game.click(`#go-move-${move.to}`);
    await game.click('#dealGo');
    await endTurn(game);
    await game.page.waitFor('сказано, кто сходил', (names) => new RegExp(`^(${names}): .*Ходит `).test(document.getElementById('turnLine').textContent), called(DEALS.move()).rivals);
    await toMyTurn();
    same(await game.page.evaluate(() => window.moved), 0, 'движений на карте');
  });

  const hurryToAsk = async () => { while (!(await nowOn(game)).window) await hurryOn(game); };
  await from('asked', 'бот просит принять: закрыли игру — вопрос тот же; «за печать» — печать и балл', async (_, reopen) => {
    await endTurn(game);
    // Ни одного касания: соседи ходят, карта это показывает, вопрос открывается сам.
    for (let left = 200; !(await game.has('#window')); left--) {
      check(left, 'просьба соседа не открылась сама');
      await sleep(100);
    }
    await seeStep(game, 'consent');
    await fits('просьба соседа');
    const question = await game.text('#window'), had = await points(), stamps = await seals();
    check(/договоров — \d/.test(question), 'не сказано, сколько у соседа договоров');
    await reopen();
    await game.click('#resume');
    await seeStep(game, 'consent');
    same(await game.text('#window'), question, 'вопрос после закрытия');
    await goBack();
    await game.click('#resume');              // «Назад» с вопроса — на титул, вопрос ждёт
    await seeStep(game, 'consent');
    await game.click('#feeIt');
    await windowGone();
    same(`${await points()}, ${await seals()}`, `${had + 1}, ${stamps + 1}`, 'баллы и печати хозяина');
    check(/Поселился по договору/.test(await look(game, 'place-d0')), 'на своём участке нет жильца по договору');
    await toMyTurn();
    await says('#news', 'переселение за печать');
  });

  await from('asked', 'боту отказали: он ходит дальше, отказ — в протоколе', async () => {
    await endTurn(game);
    await hurryToAsk();                     // «Дальше» просьбу не проскакивает
    await seeStep(game, 'consent');
    const had = await points();
    await game.click('#refuseIt');
    await windowGone();
    same(await points(), had, 'баллы после отказа');
    await says('#turnLine', 'Вы отказали');
    await toMyTurn();
    await says('#news', 'отказ — Вы');
  });

  await from('noDeal', 'бот печати не дал: сделки нет, партия идёт', async () => {
    await endTurn(game);
    await hurryToAsk();
    await seeStep(game, 'consent');
    await game.click('#feeIt');
    await windowGone();
    await says('#turnLine', 'сделки нет');
    await toMyTurn();
    await says('#news', 'просит печать — отказ, сделки нет');
  });
}

// ---------- Договор под расписку ----------

// Строка хода выше своего места или вылезла из полосы.
const clipped = (selector) => game.page.evaluate((s) => {
  const node = document.querySelector(s), box = node.getBoundingClientRect(), bar = node.closest('.bar').getBoundingClientRect();
  return node.scrollWidth > node.clientWidth + 1 || box.top < bar.top || box.bottom > bar.bottom || box.right > innerWidth;
}, selector);

// Выполняется в странице: слова и обе кнопки вопроса о долге целы и на виду.
function questionFaults() {
  const out = [], bar = document.querySelector('.field > .bar').getBoundingClientRect();
  if (bar.bottom > innerHeight + 1) out.push('полоса за краем экрана');
  for (const node of [document.getElementById('turnLine'), ...document.querySelectorAll('.turn-row button')]) {
    const box = node.getBoundingClientRect(), name = node.id;
    if (box.top < bar.top || box.bottom > bar.bottom || box.left < 0 || box.right > innerWidth) out.push(`${name} вылезла из полосы`);
    if (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1) out.push(`${name}: слова не помещаются`);
    if (node.tagName === 'BUTTON' && box.height < 43.9) out.push(`${name} мельче 44 px`);
  }
  return out;
}

async function bargains(browser, address) {
  const from = async (what, name, action, options = {}) => {
    const found = BARGAINS[what]();
    await step(`${name} (зерно ${found.seed})`, async () => {
      const context = await browser.newContext(), url = withSeed(address, found.seed);
      game = await openGame(context, url);
      await startParty(found.bots, options);
      await action(found, async () => {
        await game.page.close();
        game = await openGame(context, url);
      });
    });
    await game.page.close();
    game = null;
  };
  const state = async () => `${await points()}, ${await seals()}, ${await actions()}`;
  // Кнопки видны целиком на самых низких телефонах, и крупным шрифтом тоже. again — задать
  // вопрос заново: размер меняют до касания, а не под открытым вопросом.
  const seen = async (what, ids, again = async () => {}) => {
    for (const [width, height] of [[320, 568], [360, 640]]) {
      await resizeTo(game, width, height);
      for (const large of [false, true]) {
        await largeType(game, large);
        await again();
        same((await game.page.evaluate(choiceFaults, ids)).join('; '), '', `${what}, ${width} × ${height}${large ? ', крупный шрифт' : ''}`);
      }
      await largeType(game, false);
    }
    await resizeTo(game, 390, 844);
  };

  const askAgain = (move) => async () => {
    await game.click('#mapNo');
    await game.click(`#go-move-${move.to}`);
    await game.see('#asked');
  };

  await from('both', 'под расписку с карты: два условия с баллами, «Назад» ничего не тратит, вышло столько, сколько на кнопке', async ({ move, usual, note, ...found }) => {
    const before = await state(), had = await points(), stamps = await seals(), left = await actions();
    await choose(game, move.case);
    await game.click(`#go-move-${move.to}`);
    same(await game.text('#asked h2'), `${called(found).chief(move.to)}: на каких условиях?`, 'вопрос');
    same(`${await game.text('#dealGo')}, ${await game.text('#noteGo')}`, `За печать · +${usual}, Под расписку · +${note}`, 'кнопки условий');
    await says('#asked', `Расписка: в следующий ход — ваша подпись на ${called(found).byGender(move.to, 'его', 'её')} деле`);
    await seen('вопрос об условиях', ['dealGo', 'noteGo'], askAgain(move));
    await fits('вопрос об условиях');
    await goBack();
    await game.page.waitFor('«Назад» закрыл вопрос', () => !document.getElementById('asked'));
    same(await state(), before, 'после «Назад»');
    await game.click(`#go-move-${move.to}`);
    await game.click('#noteGo');
    same(await state(), `${had + note}, ${stamps}, ${left - 1}`, 'баллы, печати и действия');
    await says('#turnLine', `Договор № 1 заключён: +${note}`);
    await says('.gone', `+${note}`);
  });

  await from('both', 'под расписку из окна «Кому»: у соседа обе кнопки, под бледными — причина', async ({ move, usual, note }) => {
    const had = await points(), stamps = await seals(), other = [1, 3].find((seat) => seat !== move.to);
    await openDeal(game, move);
    same(`${await game.text(`#to-${move.to}`)}, ${await game.text(`#note-${move.to}`)}`, `За печать · +${usual}, Под расписку · +${note}`, 'кнопки условий');
    check(await game.has(`#to-${other}:disabled`) && await game.has(`#note-${other}:disabled`), 'у соседа, где зверь «лишний», кнопки нажимаются');
    await says('#offers .why', 'Зверь и там «лишний»');
    await fits('окно «Кому» с расписками');
    // Окно листается: до своих кнопок человек его пролистает.
    const ids = [`to-${move.to}`, `note-${move.to}`];
    await seen('окно «Кому»', ids, () => game.page.evaluate((id) => { document.getElementById(id).scrollIntoView({ block: 'center' }); }, ids[0]));
    await game.click(`#note-${move.to}`);
    await windowGone();
    same(`${await points()}, ${await seals()}`, `${had + note}, ${stamps}`, 'баллы и печати');
  });

  await from('both', 'при советчике условия видны так же, а его строка — над ними', async ({ move }) => {
    await choose(game, move.case);
    await game.click(`#go-move-${move.to}`);
    await seen('вопрос при советчике', ['adviceLine', 'dealGo', 'noteGo'], askAgain(move));
  }, { adviser: true });

  await from('both', 'печати нет: жетон говорит «под расписку», а вопрос всё равно задан', async ({ move, note }) => {
    await game.page.evaluate(() => {
      const record = JSON.parse(localStorage.getItem('ou_game'));
      record.value.game.districts[0].seals = 0;
      localStorage.setItem('ou_game', JSON.stringify(record));
    });
    await game.page.reload();
    await game.see('#yard-0');
    await choose(game, move.case);
    const pill = () => game.page.evaluate((to) => document.getElementById(`go-move-${to}`).parentNode.textContent, move.to);
    check((await pill()).includes(`под расписку +${note}`), `жетон: «${await pill()}»`);
    for (const [width, height] of [[320, 568], [360, 640], [390, 844]]) {
      await resizeTo(game, width, height);
      await unselect();
      same((await game.page.evaluate(pillsNow)).wrong.join('; '), '', `жетоны без печати, ${width} × ${height}`);
      await unselect();
    }
    await choose(game, move.case);
    await game.click(`#go-move-${move.to}`);
    check(await game.has('#dealGo:disabled') && !(await game.has('#noteGo:disabled')), 'бледная — не та кнопка');
    await says('#asked .why', 'Нет печати');
    await seen('вопрос без печати', ['dealGo', 'noteGo'], askAgain(move));
    await fits('вопрос без печати');
    await game.click('#mapNo');
    check(!(await game.has('#asked')), 'вопрос не закрылся');
  });

  await from('asked', 'просят под расписку: закрыли игру — вопрос и кнопка те же; приняли', async ({ from: seat }, reopen) => {
    await endTurn(game);
    while (!(await nowOn(game)).window) await hurryOn(game);
    await seeStep(game, 'consent');
    same((await game.all('.answers button')).join(', '), 'Отказать, За печать, Под расписку', 'кнопки ответа');
    await says('#window', 'не поставит — вам +1');
    await says('#window', 'слово не проверено');
    same(`${await hintNow()}, ${await count('.hint')}`, 'note, 1', 'подсказка первой просьбы под расписку');
    await seen('просьба под расписку', ['refuseIt', 'feeIt', 'acceptIt']);
    await fits('просьба под расписку');
    const question = await game.text('#window'), had = await points(), stamps = await seals();
    await reopen();
    await game.click('#resume');
    await seeStep(game, 'consent');
    same(await game.text('#window'), question, 'вопрос после закрытия');
    same(await game.text('#acceptIt'), 'Под расписку', 'кнопка после закрытия');
    await game.click('#acceptIt');
    await windowGone();
    same(`${await points()}, ${await seals()}`, `${had + 1}, ${stamps}`, 'баллы и печати хозяина');
    await toMyTurn();
    await says('#news', 'переселение под расписку');
    // До моего хода он мог и сам сходить: заплатил, обманул или ещё должен.
    check(/Долж(ен|на) вам подпись|Держала? слово: 1 из 1|Клеймо: расписок не берут/.test(await look(game, `place-d${seat}`)), 'на листе соседа нет его слова');
    await fits('лист соседа, давшего расписку');
  });

  for (const [id, name] of [['feeIt', 'попросили печать вместо расписки'], ['refuseIt', 'отказали']]) {
    await from('asked', `просят под расписку: ${name}`, async ({ from: seat }) => {
      await endTurn(game);
      while (!(await nowOn(game)).window) await hurryOn(game);
      const had = await points(), stamps = await seals(), paid = id === 'feeIt' ? 1 : 0;
      await game.click(`#${id}`);
      await windowGone();
      same(`${await points()}, ${await seals()}`, `${had + paid}, ${stamps + paid}`, 'баллы и печати хозяина');
      check(!/Ещё долж(ен|на)|Долж(ен|на) вам/.test(await look(game, `place-d${seat}`)), 'расписки нет, а долг есть');
    });
  }

  // ── Долг: виден, платят касанием, обманывают нарочно ──

  const line = () => game.text('#turnLine');
  const slip = (creditor, debtor) => game.has(`#slip-${creditor}-${debtor}`);
  const rivalPoints = (seat) => number(`#score-${seat}`);

  await from('pay', 'долг виден: листок, строка, лист; подпись — касанием зверя, и уезжает он от соседа', async ({ move, last, ...found }) => {
    const who = called(found).chief(move.to);
    await giveNote(game, { move });
    check(await slip(move.to, 0), 'листка у кредитора нет');
    check((await line()).includes(`Должны подпись: ${who}`), `строка хода: «${await line()}»`);
    await fits('поле с долгом');
    await resizeTo(game, 320, 568);
    check(!await clipped('#turnLine'), 'строка о долге не умещается');
    await resizeTo(game, 390, 844);
    check(/Вы должны подпись, до конца этого хода/.test(await look(game, `place-d${move.to}`)), 'на листе кредитора нет срока');
    await fits('лист кредитора');
    const had = await points(), his = await rivalPoints(move.to), left = await actions();
    await choose(game, last);
    await game.see(`#go-repay-${last}`);
    await fits('зверь кредитора выбран');
    await game.click(`#piece-${last}`);
    same(`${await points()}, ${await actions()}`, `${had}, ${left - 1}`, 'мои баллы и действия');
    check(await rivalPoints(move.to) > his, 'баллы не прибавились соседу');
    check(!await slip(move.to, 0), 'листок остался');
    check(!await game.has(`.token[data-case="${last}"]`) && !await game.has('.gone'), 'зверь остался на карте или убыл у меня');
    check((await line()).startsWith('Подпись по расписке поставлена. Дело закрыто: '), `строка хода: «${await line()}»`);
    await fits('поле после подписи по расписке');
  });

  for (const bots of [2, 3, 5]) {
    const found = BARGAINS.many(bots), { seed, move } = found;
    await step(`шесть дел у кредитора, мест ${bots + 1}: участок открывают, зверя берут пальцем, спрятанного — с вкладки (зерно ${seed})`, async () => {
      game = await openGame(await browser.newContext(), withSeed(address, seed));
      await startParty(bots);
      await giveNote(game, found);
      for (const n of [1, 2, 4, 6]) {
        const ids = await creditorHas(game, move.to, n);
        await fits(`дел у кредитора ${n}`);
        await look(game, `place-d${move.to}`);
        await fits(`участок кредитора открыт, дел ${n}`);
        await choose(game, ids[0]);
        await fits(`зверь кредитора выбран, дел ${n}`);
        if (n < 6) continue;
        await game.click(`#tab-${ids[5]}`);
        await game.see(`.chosen-token #piece-${ids[5]}`);
        await fits('выбран спрятанный зверь кредитора');
        await game.click(`#repay-${ids[5]}`);
        await game.page.waitFor('долг погашен', () => !document.querySelector('.map .slip'));
      }
      await game.page.close();
      game = null;
    });
  }

  await from('cheat', 'обмануть нарочно: вопрос с ценой, «Взыскание», клеймо и вето; закрыли игру — иск один', async ({ move, ...found }, reopen) => {
    const who = called(found).chief(move.to);
    await giveNote(game, { move });
    await askToEnd(game);
    same(await line(), `${who} ждёт подпись. Не поставите: −3, клеймо и «Взыскание»`, 'вопрос');
    same((await game.all('.turn-row button')).join(), 'Не поставлю,Поставлю', 'кнопки вопроса');
    for (const [width, height] of [[320, 568], [360, 640], [390, 844]]) {
      await resizeTo(game, width, height);
      for (const large of [false, true]) {
        await largeType(game, large);
        same((await game.page.evaluate(questionFaults)).join('; '), '', `вопрос о долге, ${width} × ${height}${large ? ', крупный шрифт' : ''}`);
      }
      await largeType(game, false);
    }
    await fits('вопрос о долге');
    await game.click('#keepWorking');
    check(/Вы должны подпись/.test(await game.text('#panel')), '«Поставлю» не открыло участок кредитора');
    const had = await points();
    await askToEnd(game);
    await sleep(520);                         // раньше «Не поставлю» не слушает
    await game.click('#endAnyway');
    await seeStep(game, 'penalty');
    await says('#verdict', 'Выездные заморожены');
    const terms = await game.all('#windowTerms .term:not(.total) .worth'), total = await number('#windowTotal');
    same(terms.reduce((sum, one) => sum + Number(one.replace('−', '-')), 0), total, 'слагаемые против итога');
    await fits('окно «Взыскание»');
    await reopen();
    await game.click('#resume');
    await game.see('#yard-0');
    check(!await game.has('#window[data-step="penalty"]'), '«Взыскание» открылось второй раз');
    same(await points(), had + total, 'счёт после закрытия игры');
    same(await game.page.evaluate(() => JSON.parse(localStorage.getItem('ou_game')).value.game.log.filter((e) => e.kind === 'sued' && e.seat === 0).length), 1, 'исков ко мне');
    check(await game.has('#yard-0 .brand') && await game.has('#yard-0 .veto'), 'на участке нет клейма или вето');
    await toMyTurn();
    check(/Клеймо: расписок не берут, за переселение просят печать/.test(await look(game, 'place-d0')), 'клеймо не названо на листе');
    await look(game, 'place-z0');
    await why('#raid-0', 'выездные заморожены');
    await fits('поле с клеймом');
  });

  await from('spent', 'действия потрачены, а подпись обещана: одна кнопка; окно закрыли — партия идёт дальше', async ({ move }) => {
    await giveNote(game, { move });
    while (await actions()) {
      await unselect();
      await sign(game, pieceId((await nowOn(game)).toSign));
    }
    await askToEnd(game);
    same(await line(), 'Действия кончились: обещанной подписи не будет', 'вопрос');
    same((await game.all('.turn-row button')).join(), 'Закончить', 'кнопки');
    await fits('вопрос без действий');
    await sleep(520);
    await game.click('#endAnyway');
    await seeStep(game, 'penalty');
    await game.click('#closeWindow');
    await game.page.waitFor('«Взыскание» закрылось', () => document.querySelector('#window[data-step="penalty"]') === null);
    await toMyTurn();
  });

  await from('wronged', 'обманули меня: окна нет, строка — с именем и числами, на участке соседа — клеймо', async ({ from: seat, ...found }) => {
    await endTurn(game);
    while (!(await nowOn(game)).window) await hurryOn(game);
    await seeStep(game, 'consent');
    await game.click('#acceptIt');
    await toMyTurn();
    check(new RegExp(`^${called(found).chief(seat)}: подписи нет — (ей|ему) −[34], вам \\+[12]\\. `).test(await line()), `строка хода: «${await line()}»`);
    check(!await game.has('#window'), 'открылось окно');
    check(await game.has(`#yard-${seat} .brand`) && !await slip(0, seat), 'клейма нет или листок остался');
    // Мой ход начался с приказа: строка занята иском, поэтому что досталось — первым на листе.
    const { hand } = (await gameNow(game)).districts[ME];
    await says('#takenOrder', `«${titled(hand[hand.length - 1].order)}»`);
    await fits('поле, где обманули меня');
    await resizeTo(game, 320, 568);
    check(!await clipped('#turnLine'), 'строка об иске не умещается');
    check(await game.page.evaluate(() => {
      const words = document.getElementById('takenOrder').getBoundingClientRect(), sheet = document.querySelector('.panel-body').getBoundingClientRect();
      return words.top >= sheet.top - 1 && words.bottom <= sheet.bottom + 1;
    }), 'какой приказ взят — за краем листа');
  });

  // Касаний нет: карту второго квартала закрыли, дальше соседи ходят сами. Сколько строка
  // простояла, отмечает сама страница.
  await from('wrongedEarly', 'обманул не последний передо мной: следующий сосед ждёт, пока строку прочтут', async ({ from: seat, ...found }) => {
    await endTurn(game);
    while (!(await nowOn(game)).window) await hurryOn(game);
    await game.click('#acceptIt');
    while ((await nowOn(game)).window !== 'closeCard') await hurryOn(game);
    await game.page.evaluate(() => {
      window.said = [];
      const line = document.getElementById('turnLine'), note = () => {
        if (window.said.length && window.said[window.said.length - 1].words === line.textContent) return;
        window.said.push({ words: line.textContent, at: performance.now() });
      };
      new MutationObserver(note).observe(line, { childList: true, characterData: true, subtree: true });
    });
    await game.click('#closeCard');
    // Строка об иске — и та, что её сменила.
    const [suit, next] = await game.page.waitFor('после строки об иске пошёл следующий сосед', (who) => {
      const at = window.said.findIndex(({ words }) => words.startsWith(who));
      return at >= 0 && at < window.said.length - 1 ? window.said.slice(at, at + 2) : null;
    }, `${called(found).chief(seat)}: подписи нет — `);
    check(/ Ходит /.test(suit.words), `после обмана никто не ходит: «${suit.words}»`);
    const stood = Math.round(next.at - suit.at);
    check(stood >= 2500 && stood <= 6000, `строка об иске простояла ${stood} мс`);
    check(!await game.has('#window'), 'открылось окно');
  });

  await from('mutual', 'обычная партия: обманул сам и был обманут — и до отчёта, слагаемые сходятся', async ({ move, turns, rival }) => {
    await giveNote(game, { move });
    await askToEnd(game);
    await sleep(520);
    await game.click('#endAnyway');
    await seeStep(game, 'penalty');
    await game.click('#closeWindow');
    await toMyTurn();
    await passTurns(game, turns);           // соседям не отказываю: один подписи и не поставил
    const suits = () => game.page.evaluate(() => JSON.parse(localStorage.getItem('ou_game')).value.game.log.flatMap((e) => (e.kind === 'sued' && (e.seat === 0 || e.to === 0) ? [e.seat] : [])));
    same([...new Set(await suits())].sort().join(), [0, rival].join(), 'кто обманул');
    check(await game.has('#yard-0 .brand') && await game.has(`#yard-${rival} .brand`), 'клейма нет у меня или у соседа');
    await fits('поле, где клеймо у обоих');
    await playToReport(game);
    await reportAdds();
    await says('#legend', 'иски');
    const mine = await game.page.evaluate(() => [...document.querySelectorAll('#places > li.own .articles li')].map((li) => li.innerText).find((text) => text.startsWith('Провалы')));
    check(Number(mine.match(/−(\d+)/)?.[1]) >= 3, `иска в «Провалах» нет: ${mine}`);
    await fits('отчёт партии с исками');
  });
}

// ---------- Партия, начатая до расписок ----------

async function oldParty(browser, address) {
  const { seed, bots, move } = DEALS.moveFee(), url = withSeed(address, seed);
  const rules = async (where, there) => {
    await game.click('#rules');
    await game.see('#rules-goal');
    const text = await game.page.evaluate(() => document.querySelector('.rules').textContent);
    same(`${/расписк|взыскани|клейм/i.test(text)}, ${await game.has('#rules-notes')}`, `${there}, ${there}`, `${where}: «Правила» о расписках`);
    await game.click('#back');
  };
  await step(`партия, начатая до обновления: открывается, без расписок до отчёта, «Правила» о них молчат; следующая — с ними (зерно ${seed})`, async () => {
    const context = await browser.newContext();
    game = await openGame(context, url);
    await startParty(bots);
    await game.page.evaluate(beforeNotes);
    await game.page.evaluate(beforeCards);   // до расписок не было и приказов
    await game.page.close();
    game = await openGame(context, url);
    await rules('с титула — о следующей партии', true);
    await game.click('#resume');
    await game.see('#yard-0');
    await rules('из партии', false);
    await openDeal(game, move);
    same(`${await game.text(`#to-${move.to}`)}, ${await count('[id^="note-"]')}`, 'Переселить · −1 печать, 0', 'условие одно');
    await game.click('#notNow');
    await windowGone();
    await choose(game, move.case);
    await game.click(`#go-move-${move.to}`);
    same(`${await game.text('#dealGo')}, ${await count('#noteGo')}`, 'Переселить · −1 печать, 0', 'условие одно и на листе');
    await game.click('#dealGo');
    check(!/расписк/i.test(await look(game, `place-d${move.to}`)), 'на листе соседа — о расписках');
    const log = () => game.page.evaluate(() => {
      const { game: g } = JSON.parse(localStorage.getItem('ou_game')).value;
      return `${g.rules.options.notes}, ${g.log.filter((e) => e.note || ['repaid', 'noteVoid', 'sued'].includes(e.kind)).length}`;
    });
    let last = '';
    await playToReport(game, async () => { last = await log(); });
    same(last, 'false, 0', 'ключ партии и записей о расписках к последнему ходу');
    await reportAdds();
    await game.click('#again');
    await game.see('#yard-0');
    same(await log(), 'true, 0', '«Ещё партия» — с расписками');
    await readCard(game);
    await game.click('#rules');
    await game.see('#rules-notes');
    await game.page.close();
    game = null;
  });
}

// ---------- Приписки, кляуза, проверка ----------

async function papers(browser, address) {
  const from = async (found, name, action) => {
    await step(`${name} (зерно ${found.seed})`, async () => {
      const context = await browser.newContext(), url = withSeed(address, found.seed);
      game = await openGame(context, url);
      await startParty(found.bots);
      await action(found, async () => {
        await game.page.close();
        game = await openGame(context, url);
      });
    });
    await game.page.close();
    game = null;
  };
  const seen = async (seat, words) => {
    await look(game, `place-d${seat}`);
    await says('#panel', words);
  };
  const own = () => look(game, 'place-d0');
  // Всё, что на поле, — рисунок карты и лист каждого соперника.
  const wholeField = async () => {
    const seen = [await game.page.evaluate(() => document.querySelector('.map').outerHTML.replace(/ hinted/g, ''))];
    for (const seat of [1, 2, 3]) seen.push(await look(game, `place-d${seat}`));
    await unselect();
    return seen.join('\n');
  };
  // Чужая папка в записи меняется, а поле — нет.
  const secretInRecord = async () => {
    const before = await wholeField();
    const changed = await game.page.evaluate(() => {
      const record = JSON.parse(localStorage.getItem('ou_game')), { districts, log } = record.value.game;
      const shut = districts.filter((d, seat) => seat && d.doors);
      for (const d of shut) d.safe = d.safe ? 0 : 1;
      for (const e of log) if (e.kind === 'safe' && e.seat) e.folder = !e.folder;
      localStorage.setItem('ou_game', JSON.stringify(record));
      return shut.length;
    });
    check(changed, 'ни одной закрытой двери — взять другое зерно');
    await game.page.reload();
    await game.see('#yard-0');
    same(await wholeField(), before, 'поле при другом числе папок в чужом сейфе');
  };

  await from(PAPERS.first(), 'приписать в отчёт: даром, на виду; «Назад» ничего не тратит', async () => {
    const before = await fieldText();
    await own();
    await game.click('#folder');              // запасной путь — кнопка листа
    await seeStep(game, 'folder');
    await fits('окно «Приписать»');
    await says('#folderTerms', 'Эта папка в годовом отчёте прибавит');
    await says('#folderOffers', 'Закрыли дверь — положили папку в сейф или ничего: соперники видят только дверь.');
    await says('#folderOffers', 'Вскроют — все папки пропали, по −3 за каждую; сейф пуст — извиняется жалобщик.');
    await says('#folderOffers', 'ловят только на 6 — 17 %');
    await goBack();
    await windowGone();
    same(await fieldText(), before, 'поле после «Назад»');
    await openFolder(game);
    await game.click('#toReport');
    await windowGone();
    same(await actions(), 3, 'действий после папки в отчёт');
    await own();
    await says('#papers', 'В отчёте, на виду — 1');
    await says('#turnLine', 'Папка — в отчёте');
    await fits('поле с припиской');
    await why('#folder', 'особое действие уже было');
    await why('#complaint', 'особое действие уже было');
    await passTurn(game);
    await toMyTurn();
    await says('#news', 'папка в отчёт, всего — 1');
  });

  await from(PAPERS.first(), 'закрыть дверь: с папкой и впустую — свой сейф виден, действие потрачено', async () => {
    await openFolder(game);
    await game.click('#toSafe');
    await windowGone();
    same(await actions(), 2, 'действий после двери');
    await own();
    await says('#papers', 'В сейфе — 1 из 3. Соперники видят: дверь закрывали — 1');
    await fits('поле с сейфом');
    await passTurn(game);
    await toMyTurn();
    await openFolder(game);
    await game.click('#toNothing');
    await windowGone();
    await says('#turnLine', 'за ней пусто');
    await passTurn(game);
    await toMyTurn();
    await says('#news', 'за ней пусто');
  });

  await from(PAPERS.onReport(3),'кляуза на отчёт: шанс виден, поймали — карта проверки, папки изъяты', async ({ move, turns }) => {
    await passTurns(game, turns);
    const before = await points();
    await own();
    await game.click('#complaint');           // с листа — на любого
    await seeStep(game, 'complaint');
    same((await game.all('#complaintOffers .offer')).length, 3, 'соперников в окне');
    await fits('окно кляузы');
    await says('#complaintOffers', 'ловят');
    await game.click('#notNow');
    await windowGone();
    await openComplaint(game, move.target);
    same((await game.all('#complaintOffers .offer')).length, 1, 'с карты — только на выбранного');
    await game.click(`#onReport-${move.target}`);
    await seeStep(game, 'check');
    await fits('карта проверки');
    await says('#verdict', 'Поймали');
    const [, left] = (await game.text('#checkFound')).match(/Из отчёта изъято папок — \d, осталось — (\d)/) ?? [];
    check(left, `не сказано, сколько изъято: ${await game.text('#checkFound')}`);
    const gain = Number((await game.text('#checkTerms .worth')).replace('−', '-'));
    same(gain >= 2, true, 'баллы за удачную кляузу');
    await toField();
    same(await points(), before + gain, 'баллы после кляузы');
    await seen(move.target, `Папки в отчёте ${left}`);
    await why('#complaint', 'особое действие уже было');
  });

  await from(PAPERS.onSafe(), 'кляуза на сейф: не хватило одного, закрыли игру — вопрос тот же; вскрыли', async ({ move, turns }, reopen) => {
    await passTurns(game, turns);
    await secretKept('перед кляузой');
    await secretInRecord();
    await secretInRecord();                 // …и обратно: дальше — партия как была
    await openComplaint(game, move.target);
    await says('#complaintOffers', 'успех с 5 — 33 %, с вашей печатью — 50 %');
    await game.click(`#onSafe-${move.target}`);
    await seeStep(game, 'safeSeal');
    await fits('кляуза: вопрос о печати');
    const question = await game.text('#window'), stamps = await seals();
    await reopen();
    await game.click('#resume');
    await seeStep(game, 'safeSeal');
    same(await game.text('#window'), question, 'вопрос после закрытия');
    await game.click('#paySeal');
    await seeStep(game, 'check');
    const lost = (await game.text('#checkFound')).match(/Сейф вскрыт: папок изъято — ([123])/)?.[1];
    check(lost, `сейф с папкой не вскрыт: ${await game.text('#checkFound')}`);
    same(await game.text('#checkTerms .worth'), `+${3 * lost}`, 'баллы — по три за папку');
    await fits('карта проверки сейфа');
    await toField();
    same(await seals(), stamps - 1, 'печатей после доплаты');
    await seen(move.target, `папок там было — ${lost}`);
    await seen(move.target, 'Дверь закрывали 0');
  });

  await from(PAPERS.onEmpty(), 'кляуза на пустой сейф: мне −1, хозяину +1, ноль виден на поле', async ({ move, turns }) => {
    await passTurns(game, turns);
    await openComplaint(game, move.target);
    await game.click(`#onSafe-${move.target}`);
    await seeStep(game, 'check');
    await says('#verdict', 'Сейф пуст');
    same((await game.all('#checkTerms .worth')).join(), '−1,+1', 'баллы жалобщика и хозяина');
    await toField();
    await seen(move.target, 'папок там было — 0');
  });

  await from(PAPERS.defence(), 'проверяют меня: вопрос о печати мой, закрыли игру — он ждёт; отбился', async ({ turns }, reopen) => {
    await writeFolders(game, turns, true);
    await seeStep(game, 'defence');
    await fits('вопрос проверки');
    const question = await game.text('#window'), stamps = await seals();
    await reopen();
    await game.click('#resume');
    await seeStep(game, 'defence');
    same(await game.text('#window'), question, 'вопрос после закрытия');
    await says('#window', 'Отобьётесь: −1 печать, папки целы');
    await game.click('#payAudit');
    await windowGone();
    same(await seals(), stamps - 1, 'печатей после отбоя');
    await own();
    await says('#papers', `В отчёте, на виду — ${turns}`);
    await toMyTurn();
    await says('#news', 'Вы отбились печатью');
  });

  await from(PAPERS.final(1), 'годовая сверка — по участкам; последний квартал закрыт; отчёт с приписками', async (found) => {
    await toFinalAudit(game);
    await says('#windowTitle', 'Годовая сверка');
    await says('#checks', `Вы — ${called(found).place(ME)}`);
    await says('#checks', 'Осталось: в отчёте — ');
    await fits('годовая сверка');
    await toMyTurn();
    await own();
    await why('#folder', 'в последнем квартале приписок и кляуз нет');
    await why('#complaint', 'в последнем квартале приписок и кляуз нет');
    await playToReport(game);
    await reportAdds();
    await says('#places', 'Сейф открыли');
    await fits('отчёт с приписками');
  });
}

// ---------- Карта квартала и личный план ----------

async function quarters(browser, address) {
  const from = async (what, name, action) => {
    const found = QUARTERS[what]();
    await step(`${name} (зерно ${found.seed})`, async () => {
      const context = await browser.newContext(), url = withSeed(address, found.seed);
      game = await openGame(context, url);
      await startParty(found.bots, { unread: true });
      await action(found, async () => {
        await game.page.close();
        game = await openGame(context, url);
      });
    });
    await game.page.close();
    game = null;
  };

  await from('redaction', 'новая редакция: карта ждёт, на поле видно, кто стал «лишним», перечитать можно', async ({ extra, ...found }, reopen) => {
    await readCard(game);
    await endTurn(game);
    await game.click('#next');
    await game.see('#closeCard');             // «Дальше» карту не проскакивает
    same(await game.text('#windowTitle'), 'Новая редакция', 'карта второго квартала');
    await says('#cardRule', 'Один запрет сменился на 1 участке из 3');
    await says('#cardDetails', `${called(found).place(ME)} (вы): запрет «`);
    await says('#cardDetails', 'теперь «лишн');
    await fits('карта «Новая редакция»');
    const card = await game.text('#window'), quarter = await game.text('#quarter');
    await reopen();
    await game.click('#resume');
    await game.see('#closeCard');
    same(await game.text('#window'), card, 'карта после закрытия');
    await goBack();
    await game.click('#resume');              // «Назад» — на титул, карта ждёт
    await game.click('#closeCard');
    await windowGone();
    const news = async () => {
      await look(game, 'place-d0');
      await says('#panel', 'Новая редакция: запрет «');
      await says('#panel .habit-row', 'новый');
    };
    for (const id of extra) {
      await choose(game, id);
      await says('.about', 'теперь «лишний»');
    }
    await news();
    await fits('поле после новой редакции');
    await toMyTurn();
    same(await game.text('#quarter'), quarter, 'квартал тот же');
    await news();
    const before = await fieldText();
    await game.click('#quarterCard');
    await seeStep(game, 'card');
    same(await game.text('#window'), card, 'перечитанная карта');
    await goBack();
    await windowGone();
    await game.click('#quarterCard');
    await game.click('#closeCard');
    await windowGone();
    same(await fieldText(), before, 'поле после чтения карты');
    await game.page.reload();
    await game.see('#endTurn');
    check(!(await game.has('#window')), 'прочитанная карта открылась снова');
  });

  await from('risk', 'рисковая карта: «Ввязаться», бросок, награда и исход соседей', async ({ card, ...found }) => {
    await seeStep(game, 'gamble');
    await says('#cardRule', `Удастся: +${card.gain} балл`);
    await says('#cardRule', `Сорвётся: −${card.loss} балл`);
    same(`${await game.text('#chanceFrom')}, ${await game.text('#chancePlain')}, ${await game.text('#chanceSealed')}`, 'с 5, 33 %, 50 %', 'шансы риска');
    await fits('рисковая карта');
    await game.click('#takeRisk');
    await seeStep(game, 'outcome');
    same(await number('#windowTotal'), card.gain, 'награда');
    await says('#window', 'Рискуют: ');
    await fits('итог риска');
    await toField();
    same(await points(), card.gain, 'баллы после риска');
    check(new RegExp(`Рискуют: .*(${called(found).rivals}) [+−]\\d`).test(await game.text('#news')), 'в новостях нет исхода соседей');
    check(await myTurn(), 'после риска — не мой ход');
    same((await game.all('#arrivals li')).length, 2, 'дел в начале хода');
  });

  await from('riskSeal', 'риск, не хватило одного: закрыли игру — вопрос тот же, печать спасает', async ({ card }, reopen) => {
    await reopen();
    await game.click('#resume');
    await seeStep(game, 'gamble');            // ответа за меня нет и после закрытия
    await game.click('#takeRisk');
    await seeStep(game, 'seal');
    const question = await game.text('#window'), stamps = await seals();
    await reopen();
    await game.click('#resume');
    await seeStep(game, 'seal');
    same(await game.text('#window'), question, 'вопрос после закрытия');
    await game.click('#paySeal');
    await seeStep(game, 'outcome');
    await toField();
    same(`${await points()}, ${await seals()}`, `${card.gain}, ${stamps - 1}`, 'баллы и печати');
  });

  await from('riskLost', 'отказ от риска ничего не стоит; карту с исходами можно перечитать', async () => {
    const stamps = await seals();
    await game.click('#refuseRisk');
    await windowGone();
    same(`${await points()}, ${await seals()}`, `0, ${stamps}`, 'баллы и печати');
    await game.click('#quarterCard');
    await seeStep(game, 'card');
    await says('#cardDetails', 'Отказ: Вы');
    await game.click('#closeCard');
    await windowGone();
  });

  // Лист мест по очереди — пока не найдётся нужное слово.
  const onSheets = async (places, words) => {
    for (const place of places) if ((await look(game, place)).includes(words)) return true;
    return false;
  };
  for (const [what, words] of [
    ['short', 'действия −1'], ['seals', 'печати +1'], ['arrivals', 'Прислали дело: '], ['amnesty', 'Зона опустела: '], ['jubilee', 'толстое +1'],
  ]) {
    await from(what, `карта «${what}» видна на поле`, async () => {
      await readCard(game);
      await windowGone();
      if (what === 'jubilee') {
        const thick = await game.page.evaluate(() => [...document.querySelectorAll('.token.can')]
          .filter((one) => one.querySelectorAll('.case-folder').length === 3).map((one) => Number(one.dataset.case)));
        check(thick.length, 'толстых дел нет: взять другое зерно');
        for (const id of thick) {
          await choose(game, id);
          await says('.about .mark', words);
        }
      } else check(await onSheets(what === 'amnesty' ? ['place-z0', 'place-z1', 'place-z2'] : ['place-d0'], words), `на листе нет слов «${words}»`);
      if (what === 'short') same(await actions(), 2, 'действий на ход');
      await fits(`поле, карта ${what}`);
    });
  }

  await from('plan', 'личный план: дела отмечены, выполнен — +3 и новый план', async ({ signs, fit }) => {
    await readCard(game);
    const plan = async (words) => { await look(game, 'place-d0'); await says('#panel', words); };
    await plan('убыли 0 из 2, даст +3');
    same(await game.page.evaluate(() => [...document.querySelectorAll('.token')].filter((one) => one.querySelector('.star')).map((one) => Number(one.dataset.case)).sort().join()),
      fit.sort().join(), 'дела, отмеченные планом');
    for (const seat of [1, 2]) check(!/план/i.test(await look(game, `place-d${seat}`)), 'виден чужой план');
    same(await count('[id^="yard-"] .plan-card'), 1, 'карточек плана на карте');
    for (const id of signs.slice(0, -1)) await sign(game, id);
    await plan('убыли 1 из 2');
    const had = await points();
    const place = () => game.page.evaluate(() => JSON.stringify(['.map', '#panel', '#endTurn'].map((s) => document.querySelector(s).getBoundingClientRect())));
    await choose(game, signs[signs.length - 1]);
    const stood = await place();
    await sign(game, signs[signs.length - 1]);
    same(await place(), stood, 'карта, лист и кнопка под пальцем не съезжают');
    await says('#turnLine', 'Личный план выполнен: +3');
    check(await points() >= had + 5, 'за план не дали трёх баллов');
    await plan('План +3. Новый: «');
    await plan('0 из 2');
    await fits('поле с выполненным планом');
  });
}

// ---------- Подсказки первой партии и «Правила» ----------

const hintNow = () => game.page.evaluate(() => document.getElementById('hint')?.dataset.hint ?? null);
// Подсказка — на поле, у того, что подсвечено: видна вся и смотрит на существующее место.
const atTarget = async () => {
  await game.page.waitFor('подсказка у цели', () => document.querySelector('.hint.on-map') && document.querySelector('.hinted'));
  const far = await game.page.evaluate(() => {
    const hint = document.getElementById('hint').getBoundingClientRect(), aim = document.querySelector('.hinted').getBoundingClientRect();
    const middle = aim.left + aim.width / 2;
    return hint.top < 0 || hint.bottom > innerHeight || middle < hint.left || middle > hint.right || Math.min(Math.abs(hint.bottom - aim.top), Math.abs(hint.top - aim.bottom)) > 12;
  });
  check(!far, `подсказка «${await hintNow()}» не у своей цели`);
};

// Следит за подсказками в странице: какие закрывали и не показали ли закрытую снова.
function watchHints() {
  window.hintsClosed = [];
  window.hintsAgain = [];
  const now = () => document.getElementById('hint')?.dataset.hint;
  addEventListener('click', () => { if (now()) window.hintsClosed.push(now()); }, true);
  // Подсказку поля показали, а цели нет на карте или она закрыта самой подсказкой.
  window.hintsLost = [];
  new MutationObserver(() => {
    if (document.querySelector('.hint.on-map') && !document.querySelector('.hinted')) window.hintsLost.push(now());
    if (window.hintsClosed.includes(now())) window.hintsAgain.push(now());
  }).observe(document, { childList: true, subtree: true });
}

async function readRules(where) {
  await game.see('#rules-goal');
  same((await game.all('details.rules-part[open]')).length, 0, `${where}: раскрытых частей`);
  await says('#rules-goal', 'набрать за год больше баллов, чем соседи');
  await says('#rules-example', 'Итого за ход');
  await says('#rules-turn', 'одно за ход');
  await fits(`«Правила», ${where}`);
  await unfoldRules(game);
  same((await game.all('#rules-map .item-picture')).length, 19, 'предметов карты с рисунками');
  same((await game.all('#rules-orders tbody tr td:first-child b')).join(), ORDERS.map(({ title }) => title).join(), 'приказы в таблице');
  same((await game.all('#rules-actions tbody tr')).length, 9, 'действий в таблице');
  await says('#rules-paths', '0, 3, 5, 7, дальше по 8');
  await says('#rules-notes', 'должнику −3 балла, соседу +1');
  await fits(`«Правила» раскрытые, ${where}`);
}

async function hints(browser, address) {
  const context = await browser.newContext(), url = withSeed(address, SEED);
  game = await openGame(context, url, { setup: watchHints });

  await step('«Правила» с титула и назад', async () => {
    await game.click('#rules');
    await readRules('с титула');
    check(!(await game.has('#hintsBack')), 'возвращать ещё нечего');
    await game.click('#back');
    await game.see('#newGame');
  });
  await step('«Что нового» с титула: непрочитанное помечено один раз', async () => {
    await says('#news', 'есть непрочитанное');
    await game.click('#news');
    await game.see('.news');
    same((await game.all('.news-mark')).length, 1, 'помеченных записей');
    await fits('«Что нового»');
    await game.click('#back');
    await game.see('#newGame');
    check(!(await game.text('#news')).includes('непрочитанное'), 'пометка осталась после чтения');
  });
  await step('первая партия: подсказка на своём месте, уходит с любым нажатием и не возвращается', async () => {
    await startParty(1);
    await game.page.waitFor('дело подсвечено', () => document.querySelector('#yard-0 .token .hinted') !== null);
    same(await hintNow(), 'extra', 'первая подсказка');
    await atTarget();
    check(await game.has('#hintsOff'), 'в первой подсказке нет «Без подсказок»');
    await fits('поле с первой подсказкой');
    await game.click('#turnLine');
    same(await hintNow(), null, 'подсказка после нажатия');
    check(!(await game.has('.hinted')), 'подсветка осталась');
    await game.click(`#${(await nowOn(game)).toSign}`);
    await game.see('#hint');
    same(await hintNow(), 'sign', 'вторая подсказка');
    await atTarget();
    check(!(await game.has('#hintsOff')), '«Без подсказок» не только в первой');
    await fits('поле со второй подсказкой');
  });
  await step('«Правила» из партии — и назад на то же место', async () => {
    await game.page.resize(390, 844, true);
    const before = await fieldText();
    await game.click('#rules');
    await readRules('из партии');
    await game.click('#back');
    await game.see('#yard-0');
    same(await fieldText(), before, 'поле после «Правил»');
    // …и выбранный зверь выбран, и листаемая карта стоит, где стояла.
    await game.page.resize(320, 568, true);
    await sleep(100);
    await choose(game, pieceId((await nowOn(game)).toSign));
    const place = () => game.page.evaluate(() => `${document.querySelector('.map-box').scrollTop}, ${document.querySelector('.chosen-token')?.dataset.case}`);
    await game.page.evaluate(() => { document.querySelector('.map-box').scrollTop = 20; });
    await sleep(100);
    const at = await place();
    check(at.startsWith('20,'), `карта не пролисталась: ${at}`);
    await game.click('#rules');
    await game.see('#rules-goal');
    await goBack();
    await game.see('#yard-0');
    await sleep(100);
    same(await place(), at, 'поле на том же месте');
    await game.page.resize(390, 844, true);
  });
  await step('первая партия — до отчёта: каждая подсказка один раз', async () => {
    await playToReport(game);
    const seen = await game.page.evaluate(() => ({ closed: [...new Set(window.hintsClosed)], again: window.hintsAgain, lost: window.hintsLost }));
    same(seen.again.join(), '', 'подсказки, показанные снова');
    same(seen.lost.join(), '', 'подсказки без цели на карте');
    for (const id of ['extra', 'sign', 'thick', 'zone', 'special', 'folders']) check(seen.closed.includes(id), `не было подсказки ${id}: ${seen.closed}`);
    check(seen.closed.length <= 13, `подсказок больше, чем их есть, — 13: ${seen.closed}`);
  });
  await step('вторая партия — без подсказок, в том числе после закрытия игры', async () => {
    await game.click('#again');
    await game.see('#yard-0');
    await readCard(game);
    same(await hintNow(), null, 'подсказка во второй партии');
    await playToReport(game, async () => { same(await hintNow(), null, 'подсказка во второй партии'); });
    await game.page.close();
    game = await openGame(context, url);
    await startParty(2);
    same(await hintNow(), null, 'подсказка после нового запуска');
  });
  await step('вернуть подсказки в «Правилах»; «Без подсказок» отключает их сразу', async () => {
    await game.click('#rules');
    await game.click('#hintsBack');
    await says('.rules', 'Подсказки вернулись');
    await game.click('#back');
    await game.see('#yard-0');
    await atTarget();
    same(await hintNow(), 'extra', 'подсказка после возврата');
    await game.click('#hintsOff');
    same(await hintNow(), null, 'после «Без подсказок»');
    await game.click(`#${(await nowOn(game)).toSign}`);
    same(await hintNow(), null, 'после подписи');
    await game.click('#rules');
    check(await game.has('#hintsBack'), 'отключённые подсказки не вернуть');
  });
  await game.page.close();
  game = null;
}

// ---------- Жетоны ходов: где стоят, что нажимают ----------

// Выполняется в странице: каждый зверь и каждое место выбраны по разу; у жетонов — касания
// середины и четырёх краёв. Что не так — списком.
function pillsNow() {
  const wrong = [], seen = { pills: 0, no: 0, move: 0, force: 0, sign: 0, tokens: 0 };
  const press = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const cross = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const box = document.querySelector('.map-box').getBoundingClientRect();
  const look = (what) => {
    // Карта выше места листается: смотрим жетон там, где его видно.
    for (const hit of document.querySelectorAll('.aims .hit')) {
      const shape = hit.parentNode.querySelector('.pill-outline');
      if (shape.getBoundingClientRect().top < box.top || shape.getBoundingClientRect().bottom > box.bottom) hit.scrollIntoView({ block: 'center' });
      const at = shape.getBoundingClientRect(), touch = hit.getBoundingClientRect(), name = `${what}, ${hit.id} «${hit.parentNode.textContent}»`;
      const middle = (at.top + at.bottom) / 2, center = (at.left + at.right) / 2;
      seen.pills++;
      if (hit.id.startsWith('go-move') || hit.id.startsWith('go-send')) seen.move++;
      if (hit.id === 'go-force') seen.force++;
      if (hit.id.startsWith('go-sign')) seen.sign++;
      if (hit.parentNode.querySelector('.no')) seen.no++;
      for (const [x, y, side] of [[center, middle, 'середина'], [at.left + 2, middle, 'левый край'], [at.right - 2, middle, 'правый край'], [center, at.top + 2, 'верх'], [center, at.bottom - 2, 'низ']]) {
        const got = document.elementFromPoint(x, y);
        if (got !== hit) wrong.push(`${name}: ${side} нажимает ${got?.id || got?.getAttribute('class')} (${Math.round(x)}, ${Math.round(y)})`);
      }
      if (touch.width < 43.9) wrong.push(`${name}: шириной ${touch.width.toFixed(1)}`);
      if (at.left < 0 || at.right > document.documentElement.clientWidth) wrong.push(`${name}: за краем`);
      const beast = document.querySelector('.chosen-token .card-edge')?.getBoundingClientRect();
      if (beast && cross(at, beast) > 6) wrong.push(`${name}: закрывает выбранного зверя на ${Math.round(100 * cross(at, beast) / (beast.width * beast.height))}%`);
      // На чужом участке — только его жетон: иначе он читается как ход туда.
      for (const yard of document.querySelectorAll('[id^="place-d"]')) {
        const seat = yard.id.slice('place-d'.length), share = cross(at, yard.getBoundingClientRect()) / (at.width * at.height);
        if (seat !== '0' && !hit.id.endsWith(`-${seat}`) && !hit.id.startsWith('go-sign') && !(what === yard.id) && share > 0.25) wrong.push(`${name}: на участке ${seat} на ${Math.round(share * 100)}%`);
      }
    }
  };
  const ids = (s) => [...document.querySelectorAll(s)].map((el) => el.id);
  for (const id of ids('.token.can .hit')) { press(document.getElementById(id)); look(id); }
  for (const id of ids('.map .hit[id^="place-"]')) {
    press(document.getElementById('tabPlace'));
    press(document.getElementById(id));
    look(id);
  }
  // Чужая фишка — часть участка: касание по ней — касание места.
  for (const token of document.querySelectorAll('[id^="yard-"]:not(#yard-0) .token')) {
    token.scrollIntoView({ block: 'center' });
    const at = token.querySelector('.card-edge').getBoundingClientRect(), got = document.elementFromPoint((at.left + at.right) / 2, (at.top + at.bottom) / 2);
    if (!/^(go|place)-/.test(got?.id ?? '')) wrong.push(`фишка на ${token.closest('[id^="yard-"]').id} нажимает ${got?.id || got?.getAttribute('class')}`);
    seen.tokens++;
  }
  return { wrong, seen };
}

async function pills(browser, address) {
  const all = {};
  for (let bots = 1; bots <= 5; bots++) {
    await step(`жетоны ходов, мест ${bots + 1}: стоят у своего места, нажимаются целиком, зверя не закрывают`, async () => {
      for (const seed of [16, 23, 24]) {
        game = await openGame(await browser.newContext(), withSeed(address, seed), { setup: () => localStorage.setItem('ou_hints', '{"seen":[],"off":true}') });
        await startParty(bots);
        // Второй квартал: у соседей есть дела, у меня — больше.
        await passTurns(game, 1);
        await motionOver(game);
        for (const [width, height, mobile] of [[320, 568, true], [360, 640, true], [390, 844, true], [844, 390, true], [1280, 800, false]]) {
          await resizeTo(game, width, height, mobile);
          await unselect();
          same((await game.page.evaluate(measure)).join('; '), '', `зерно ${seed}, ${width}×${height}, ничего не выбрано`);
          const { wrong, seen } = await game.page.evaluate(pillsNow);
          for (const [key, n] of Object.entries(seen)) all[key] = (all[key] ?? 0) + n;
          check(!wrong.length, `зерно ${seed}, ${width}×${height}:\n  ${wrong.slice(0, 12).join('\n  ')}`);
        }
        await game.page.close();
        game = null;
      }
    });
  }
  for (const [key, n] of Object.entries(all)) check(n > (key === 'no' ? 3 : 40), `жетонов «${key}» проверено всего ${n}`);
}

// Каждое событие колоды в шапке — на каждом размере: слова целы, ничего не вылезло.
// ---------- Подсказки под мышью (У-33) ----------

// Середина предмета с этим ключом; null — не нарисован. Выполняется в странице.
function thingAt(key) {
  const one = [...document.querySelectorAll('[data-tip]')].find((el) => el.dataset.tip === key), r = one?.getBoundingClientRect();
  return r?.width ? { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 } : null;
}

// Что не так с открытой подсказкой: за краем экрана или закрыла кнопку. Выполняется в странице.
function tipFaults() {
  const tip = document.getElementById('tip');
  if (!tip) return ['нет подсказки'];
  const r = tip.getBoundingClientRect(), wrong = [];
  if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) wrong.push('за краем экрана');
  if (tip.scrollWidth > tip.clientWidth + 1) wrong.push('слова не влезли');
  for (const one of document.querySelectorAll('.pill, button')) {
    const b = one.getBoundingClientRect();
    if (Math.min(b.right, r.right) - Math.max(b.left, r.left) > 1 && Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top) > 1) wrong.push(`закрыла «${one.id || one.textContent}»`);
  }
  return wrong;
}

async function names(browser, address) {
  const context = await browser.newContext(), url = withSeed(address, SEED);
  const setup = () => { localStorage.setItem('ou_hints', '{"seen":[],"off":true}'); };
  const tipNow = () => game.page.evaluate(() => document.querySelector('#tip b')?.textContent ?? null);
  const over = async (key) => {
    const at = await game.page.evaluate(thingAt, key);
    check(at, `на карте нет ${key}`);
    await game.page.hover(at.x, at.y);
    return at;
  };
  const read = async (key) => { const at = await over(key); await game.see('#tip'); return at; };
  await step('мышь над любым предметом карты: подсказка есть, на экране целиком, кнопок не закрывает — 1280, 1920 и 360', async () => {
    game = await openGame(context, url, { width: 1280, height: 800, mobile: false, setup });
    await startParty(3);
    await playToReport(game, async ({ quarter }) => !quarter.startsWith('4'));
    const kinds = new Set();
    for (const [width, height] of [[1280, 800], [1920, 1080], [360, 740]]) {
      await resizeTo(game, width, height, false);
      // Выбран зверь — стоят и жетоны ходов.
      if (!await game.has('.pill')) await choose(game, pieceId((await nowOn(game)).toSign));
      await game.page.evaluate(() => { document.querySelector('.map-box').scrollTop = 0; });
      const keys = await game.page.evaluate(() => {
        const seen = {}, box = document.querySelector('.map-box').getBoundingClientRect();
        for (const el of document.querySelectorAll('[data-tip]')) {
          const r = el.getBoundingClientRect(), kind = el.dataset.tip.split('-')[0];
          // Каждый вид — у своего участка и у соседа.
          if (r.width && r.bottom <= box.bottom && !(seen[kind] ??= []).includes(el.dataset.tip) && seen[kind].length < 2) seen[kind].push(el.dataset.tip);
        }
        return Object.values(seen).flat();
      });
      check(keys.some((key) => key.startsWith('go-')), `${width}: жетонов хода нет`);
      for (const key of keys) {
        await read(key);
        same((await game.page.evaluate(tipFaults)).join('; '), '', `${width} × ${height}, ${key}`);
        kinds.add(key.split('-')[0]);
      }
    }
    for (const kind of ['yard', 'zone', 'case', 'ban', 'pawn', 'track', 'safe', 'seals', 'pens', 'plan', 'cases', 'events', 'die', 'huts', 'card', 'go'])
      check(kinds.has(kind), `не наведено на ${kind}: ${[...kinds]}`);
    same(await game.page.evaluate(() => document.querySelectorAll('#tip').length), 1, 'открытых подсказок');
  });
  await step('подсказка уходит с нажатием и с мышью, а клавиатуре называет предмет и всё вокруг него', async () => {
    await resizeTo(game, 1280, 800, false);
    const at = await read('safe-0');
    same(await tipNow(), 'Сейф', 'под мышью');
    await game.page.hover(1, 1);
    await sleep(50);
    same(await tipNow(), null, 'мышь ушла');
    await read('safe-0');
    await game.page.mouseClick(at.x, at.y);
    await sleep(500);
    same(await tipNow(), null, 'после нажатия');
    await game.page.evaluate(() => { document.getElementById('place-d1').focus(); });
    await game.page.press('ArrowRight');
    await sleep(50);
    const first = await tipNow();
    check(first, 'стрелка молчит');
    await game.page.press('ArrowRight');
    await sleep(50);
    check(await tipNow() && await tipNow() !== first, `вторая стрелка — то же самое: ${first}`);
    same((await game.page.evaluate(tipFaults)).join('; '), '', 'подсказка с клавиатуры');
    await game.page.press('Escape');
    same(await tipNow(), null, 'после Escape');
    await sleep(100);
    check(await game.has('#yard-0'), 'Escape закрыл не подсказку, а поле');
  });
  await step('выключатель в «Правилах» действует и помнится, в «Новой партии» — тот же', async () => {
    await game.click('#rules');
    await says('#tipsSwitch', 'Убрать подсказки');
    await game.click('#tipsSwitch');
    await says('#tipsSwitch', 'Включить подсказки');
    await game.click('#back');
    await game.see('#yard-0');
    await over('safe-0');
    await sleep(500);
    same(await tipNow(), null, 'подсказка выключена');
    await game.page.close();
    game = await openGame(context, url, { width: 1280, height: 800, mobile: false, setup });
    await game.click('#newGame');
    await game.click('#dropParty');
    await game.see('#tips');
    check(!await game.page.evaluate(() => document.getElementById('tips').checked), 'галочка забыла выбор');
    // Помнится сразу, и новой партии для этого не нужно.
    await game.click('#tips');
    await game.click('#back');
    await game.click('#resume');
    await game.see('#yard-0');
    await read('safe-0');
    same(await tipNow(), 'Сейф', 'после галочки');
  });
  await step('на телефоне касание подсказки не вызывает, а зверь выбирается', async () => {
    await game.page.close();
    game = await openGame(await browser.newContext(), url, { width: 390, height: 844, mobile: true, setup });
    await startParty(3);
    const beast = (await nowOn(game)).toSign;
    const at = await game.page.evaluate((id) => { const r = document.getElementById(id).getBoundingClientRect(); return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }; }, beast);
    await game.page.tap(at.x, at.y);
    await sleep(500);
    same(await tipNow(), null, 'подсказка от касания');
    check(await game.has('.chosen-token'), 'зверь от касания не выбран');
  });
  await game.page.close();
  game = null;
}

async function titles(browser, address) {
  await step('названия всех событий в шапке: слова не рвутся', async () => {
    game = await openGame(await browser.newContext(), withSeed(address, SEED), { width: 640, height: 360 });
    await startParty(3);
    for (const [width, height] of [[320, 568], [360, 640], [390, 844], [533, 320], [576, 360], [592, 340], [640, 360], [740, 360], [800, 600], [844, 390]]) {
      await resizeTo(game, width, height);
      for (const { title } of [...EVENTS, FINAL_AUDIT]) {
        await game.page.evaluate((words) => { const b = document.querySelector('.card-words b'); b.textContent = words; b.className = words.length > 12 ? 'long' : ''; }, title);
        same((await game.page.evaluate(measure)).filter((one) => /событи|шире|краем окна/.test(one)).join('; '), '', `«${title}», экран ${width} × ${height}`);
      }
    }
    await game.page.close();
    game = null;
  });
}

// В странице: любой зверь, которого можно выбрать, выбирается — кто бы ни был выбран до него.
function gripsNow() {
  const wrong = [], seen = { beasts: 0, cramped: 0 };
  const chosen = () => document.querySelector('.chosen-token')?.dataset.case ?? null;
  const card = (id) => document.querySelector(`.live .token[data-case="${id}"] .card-edge`);
  const place = document.querySelector('.map-box').getBoundingClientRect();
  const under = (id, dx = 0, dy = 0) => {
    let box = card(id).getBoundingClientRect();
    if (box.top < place.top + 2 || box.bottom > place.bottom - 2) { card(id).scrollIntoView({ block: 'center' }); box = card(id).getBoundingClientRect(); }
    return document.elementFromPoint(box.left + box.width * (0.5 + dx), box.top + box.height * (0.5 + dy));
  };
  const press = (id) => under(id)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const clear = () => { if (document.getElementById('tabPlace')) document.querySelector('.map .ground').dispatchEvent(new MouseEvent('click', { bubbles: true })); };
  const beasts = (s) => [...document.querySelectorAll(`${s} .token`)].map((el) => el.dataset.case);
  // Место закрыто — первое касание вправе только открыть его; дальше — ровно этот зверь.
  const take = (id, after) => {
    const before = chosen();
    press(id);
    if (chosen() !== id && !document.getElementById('window') && chosen() === null) { seen.cramped++; press(id); }
    seen.beasts++;
    if (document.getElementById('window') || document.getElementById('asked') || chosen() !== id) {
      wrong.push(`${after}: зверь ${id} — вышло «${document.getElementById('window')?.innerText.slice(0, 30) ?? `выбран ${chosen()} после ${before}`}»`);
      return false;
    }
    return true;
  };
  const zones = [...document.querySelectorAll('.live [id^="zone-"]')].map((el) => `#${el.id}`), mine = beasts('#yard-0').filter((id) => card(id));
  for (const spot of [...zones, '#yard-0']) {
    const all = beasts(spot);
    for (const id of all) {
      clear();
      if (!take(id, `${spot}, ничего не выбрано`)) return { wrong, seen };
      for (const other of all) {
        if (other === id) continue;
        for (const [dx, dy] of [[-0.35, 0], [0.35, 0], [0, -0.35], [0, 0.35]]) {
          const got = under(other, dx, dy);
          if (got?.closest('.aims')) wrong.push(`${spot}: выбран ${id}, на звере ${other} — жетон ${got.id}`);
        }
        if (!take(other, `${spot}, выбран ${id}`)) return { wrong, seen };
        clear();
        take(id, spot);
      }
      if (spot !== '#yard-0' && mine.length) {
        clear();
        take(mine[0], 'свой');
        if (!take(id, `${spot}, выбран свой`)) return { wrong, seen };
      }
    }
  }
  clear();
  return { wrong, seen };
}

// Во всех зонах — по два дела: теснее на карте не бывает.
async function grips(browser, address) {
  let beasts = 0, cramped = 0;
  for (let bots = 2; bots <= 5; bots++) {
    await step(`полные зоны, мест ${bots + 1}: зверь под пальцем выбирается, а не ходит`, async () => {
      game = await openGame(await browser.newContext(), withSeed(address, 5), { setup: () => localStorage.setItem('ou_hints', '{"seen":[],"off":true}') });
      await startParty(bots);
      await game.page.evaluate(() => {
        const record = JSON.parse(localStorage.getItem('ou_game')), { zones } = record.value.game;
        zones.forEach((zone, z) => { while (zone.length < 2) zone.push({ id: 9000 + z * 10 + zone.length, habits: ['tail', 'sleep'], thickness: zone.length + 1, signs: 0 }); });
        localStorage.setItem('ou_game', JSON.stringify(record));
      });
      await game.page.reload();
      await game.see('#yard-0');
      for (const [width, height] of [[390, 664], [360, 640], [320, 568], [844, 390], [568, 320]]) {
        await resizeTo(game, width, height);
        const { wrong, seen } = await game.page.evaluate(gripsNow);
        beasts += seen.beasts;
        cramped += seen.cramped;
        check(!wrong.length, `${width}×${height}:\n  ${wrong.slice(0, 8).join('\n  ')}`);
      }
      await game.page.close();
      game = null;
    });
  }
  check(beasts > 300 && cramped > 20, `зверей проверено ${beasts}, в тесных зонах — ${cramped}`);
}

// Полный «Вокзал» на низком экране: зверя на нём берут пальцем и тогда, когда выбран свой.
async function station(browser, address) {
  const { seed, bots } = fullStation();
  await step(`тесный «Вокзал»: выбран свой зверь — касание открывает зону, второе берёт зверя (зерно ${seed})`, async () => {
    game = await openGame(await browser.newContext(), withSeed(address, seed), { width: 360, height: 640 });
    await startParty(bots);
    await motionOver(game);
    const tap = async (selector) => {
      const at = await game.page.evaluate((s) => { const box = document.querySelector(s).getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; }, selector);
      await game.page.mouseClick(at.x, at.y);
      await sleep(100);
    };
    const beast = '#zone-0 .token .card-edge';
    same((await game.all('#zone-0 .token')).length, 2, 'зверей на «Вокзале»');
    check(!await game.has('#zone-0 .token .hit'), 'зона не тесная: проверять нечего');
    await tap('#yard-0 .token .card-edge');
    check(await game.has('#yard-0 .chosen-token'), 'свой зверь не выбран');
    check(/Выехать/.test(await game.text('#panel')), 'на листе нет выезда');
    // Касание зоны её только откроет, поэтому светятся одни соседи, а выезд — жетоном.
    same(await litPlaces(game), await reachable(game), 'светится мест, куда касанием не сходить');
    check(!/Коснитесь — /.test(await game.page.evaluate(() => document.getElementById('place-z0').getAttribute('aria-label'))), 'тесный «Вокзал» обещает выезд');
    check(await game.has('#go-force'), 'нет жетона выезда');
    await tap(beast);
    check(!await game.has('#window'), 'вместо зверя на «Вокзале» открылся выезд чужого');
    await tap(beast);
    const [taken, first] = await game.page.evaluate(() => [document.querySelector('.chosen-token')?.dataset.case, document.querySelector('#zone-0 .token').dataset.case]);
    same(taken, first, 'выбранный зверь');
    await game.page.close();
    game = null;
  });
}

// Узкое окно компьютера, полоса прокрутки обычная: карта не перерисовывается по кругу.
async function scrollbars(_, address) {
  await step('узкое окно с полосой прокрутки: карта стоит на месте', async () => {
    const other = await launch({ scrollbars: true });
    try {
      game = await openGame(await other.newContext(), withSeed(address, SEED), { width: 500, height: 836, mobile: false });
      await startParty(3);
      // Уже 480 рост карты идёт от ширины: тут полоса её и раскачивала бы.
      for (const [width, height] of [[500, 600], [500, 700], [500, 830], [500, 836], [500, 840], [470, 812], [470, 817], [470, 822], [470, 827]]) {
        await resizeTo(game, width, height, false);
        await motionOver(game);
        const drawn = await game.page.evaluate(() => new Promise((done) => {
          let n = 0;
          new MutationObserver((list) => { n += list.length; }).observe(document.querySelector('.map-box'), { childList: true });
          setTimeout(() => done(n), 500);
        }));
        check(drawn <= 1, `окно ${width}×${height}: за полсекунды карта перерисована раз: ${drawn}`);
      }
      await game.page.close();
      game = null;
    } finally {
      await other.close();
    }
  });
}

// ---------- Закрыть и продолжить ----------

const titleButtons = () => game.page.evaluate(() => [...document.querySelectorAll('.actions button')].map((b) => b.id).join());

// Что человек сверит глазами: счёт, дела с подписями, соседи. Рисунок и имена целей — всё на карте.
const fieldText = async () => {
  await unselect();
  return game.page.evaluate(() => [document.getElementById('quarter').innerText,
    ...[...document.querySelectorAll('.map .hit')].map((hit) => hit.getAttribute('aria-label')),
    ...[...document.querySelectorAll('[id^="yard-"], [id^="zone-"]')].map((el) => `${el.id}: ${['.stamp', '.pen', '.signed', '.token', '.ban', '.veto', '.pennant'].map((s) => el.querySelectorAll(s).length)}`)].join('\n'));
};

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
    same(await titleButtons(), 'newGame,friends,rules,news', 'кнопки титула без начатой партии');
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
    await sign(game, pieceId((await nowOn(game)).toSign));
    const before = await fieldText(), note = `Квартал 3 из 7, баллов ${await game.text('#score-0')}`;
    await reopen();
    same(await titleButtons(), 'resume,newGame,friends,rules,news', 'кнопки титула');
    same(await game.text('.button-note'), note, 'подпись под «Продолжить»');
    await fits('титул с начатой партией');
    await game.click('#resume');
    await game.see('#yard-0');
    same(await fieldText(), before, 'поле после «Продолжить»');
    await game.page.reload();
    await game.see('#yard-0');                  // браузер обновил страницу — то же поле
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
    await game.see('#yard-0');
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
    same(await titleButtons(), 'newGame,friends,rules,news', 'кнопки титула после отчёта');
  });
  await step('новая партия вместо начатой', async () => {
    await startParty(1);
    await game.click('#leave');
    await game.click('#newGame');
    await game.click('#dropParty');
    await game.click('#bots4');
    await game.click('#start');
    await game.see('#yard-0');
    await reopen();
    same(await game.text('.button-note'), 'Квартал 1 из 6, баллов 0', 'сохранена последняя партия');
  });
  await step('битая запись — титул без «Продолжить», игра идёт', async () => {
    for (const record of ['{"kind":1,"val', '{"kind":1,"value":{"game":{"players":4}}}', '{"kind":99,"value":{}}']) {
      await game.page.evaluate((text) => localStorage.setItem('ou_game', text), record);
      await reopen();
      same(await titleButtons(), 'newGame,friends,rules,news', `кнопки титула при записи ${record}`);
    }
    await startParty(1);
  });
  await leave();
  await step('хранилище закрыто браузером — игра идёт', async () => {
    game = await openGame(await browser.newContext(), url, {
      setup: () => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('нет доступа', 'SecurityError'); } }),
    });
    check(await game.page.evaluate(() => { try { return !localStorage; } catch { return true; } }), 'хранилище открыто');
    same(await titleButtons(), 'newGame,friends,rules,news', 'кнопки титула');
    await startParty(1);
    same(await hintNow(), 'extra', 'подсказка без хранилища');
    await playToReport(game, async ({ quarter }) => !quarter.startsWith('2'));
    await game.click('#leave');
    await game.click('#resume');              // пока страница открыта, партия цела
    await playToReport(game);
  });
  await leave();
}

// ---------- Советчик ----------

// Выполняется в странице: что не так с советом на экране — списком. Лист, карта и полоса
// друг друга не закрывают; начало совета видно без прокрутки; знак — на виду.
function adviceFaults() {
  const out = [], box = (s) => document.querySelector(s)?.getBoundingClientRect();
  const parts = ['.map-box', '#panel', '.field > .bar', '.hud'].map((s) => [s, box(s)]);
  for (const [i, [a, p]] of parts.entries()) {
    for (const [b, q] of parts.slice(i + 1)) {
      if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) out.push(`${a} и ${b} друг на друге`);
    }
  }
  const inWindow = document.getElementById('window') !== null, panel = box('#panel');
  const marks = (document.getElementById('window') ?? document).querySelectorAll('.advised').length; // под окном поле ждёт со своим
  if (marks !== 1) out.push(`знаков советчика — ${marks}`);
  const said = document.querySelector(inWindow ? '#windowAdvice' : '#advice, #adviceLine');
  if (!said) out.push('совета не видно');
  else if (!inWindow) {
    const words = (said.querySelector('.advice-what') ?? said).getBoundingClientRect();
    if (words.top < panel.top - 1 || words.bottom > panel.bottom + 1) out.push('начало совета за краем листа');
  }
  const aim = document.querySelector('.map .advised')?.getBoundingClientRect(), map = box('.map-box');
  if (aim && !inWindow && (aim.top < map.top - 2 || aim.bottom > map.bottom + 2) && aim.height < map.height) out.push('цель совета за краем карты');
  if (aim && !document.querySelector('.arrow')) out.push('у цели нет стрелки');
  return out;
}

// Выполняется в странице: в окне не видны кнопка со знаком или сам совет.
function hiddenInWindow() {
  const out = [], sheet = document.getElementById('window'), frame = sheet.getBoundingClientRect();
  const seen = (el) => {
    const box = el.getBoundingClientRect(), x = box.left + box.width / 2;
    return [box.top + 3, box.top + box.height / 2, box.bottom - 3].every((y) => y > frame.top && y < frame.bottom && el.contains(document.elementFromPoint(x, y)));
  };
  const button = sheet.querySelector('.advised');
  if (!button) out.push('знака нет');
  else if (!seen(button)) out.push(`не видна кнопка ${button.id}`);
  if (!seen(document.getElementById('windowAdvice'))) out.push('не виден совет');
  return out;
}

async function adviser(browser, address, whole) {
  await step('новичку советчика предлагают сразу; при нём подсказки первой партии молчат', async () => {
    game = await openGame(await browser.newContext(), withSeed(address, SEED));
    await game.click('#newGame');
    check(await game.page.evaluate(() => document.getElementById('adviser').checked), 'советчик не предложен');
    await game.click('#start');
    await game.see('#yard-0');
    await readCard(game);
    await game.see('.advised');
    check(await game.has('#advice') && !await game.has('#hint'), 'вместо совета — подсказка');
    await fits('поле с советом');
    // «Подробнее» — нужный раздел «Правил», и назад к тому же совету.
    const said = await game.text('#advice');
    await game.click('#adviceMore');
    await game.see('details.rules-part[open]');
    check(await game.page.evaluate(() => document.querySelector('details.rules-part[open] summary').getBoundingClientRect().top < innerHeight / 2), 'раздел не на виду');
    await fits('«Правила» от советчика');
    await game.click('#back');
    await game.see('#advice');
    same(await game.text('#advice'), said, 'совет после «Правил»');
    await game.click('#adviserOff');
    await game.see('#hint');
    check(!await game.has('.advised'), 'советчика отпустили, а знак остался');
    await game.click('#adviserOn');
    await game.see('.advised');
    check(!await game.has('#hint'), 'подсказка при советчике');
  });
  for (const [width, height] of whole ? [[390, 844], [320, 640], [844, 390], [568, 320]] : []) {
    for (const [what, name] of Object.entries({ door: 'папка в сейф', complaint: 'кляуза', consent: 'просьба соседа' })) {
      const { seed, bots } = ADVICE[what]();
      await step(`окно «${name}», ${width} × ${height}: кнопка из совета и сам совет видны без прокрутки (зерно ${seed})`, async () => {
        const other = game;
        game = await openGame(await browser.newContext(), withSeed(address, seed), { width, height });
        await startParty(bots, { unread: true, adviser: true });
        const wanted = { door: ['folder', 'toSafe'], complaint: ['complaint', 'on'], consent: ['consent', ''] }[what];
        let met = false;
        await playByAdvice(game, async ({ window: shown, target }) => {
          if (!shown || !target) return true;
          await sleep(100);
          same((await game.page.evaluate(hiddenInWindow)).join('; '), '', `${shown} → ${target}`);
          met = shown === wanted[0] && target.startsWith(wanted[1]);
          return !met;
        });
        check(met, 'до нужного окна партия не дошла');
        await game.page.close();
        game = other;
      });
    }
  }
  if (whole) await step('вопрос открылся вместе с полем — новая партия, перезагрузка: знак на кнопке стоит', async () => {
    const other = game;
    for (const what of ['risk', 'seal', 'consent']) {
      const { seed, bots } = ADVICE[what](), kind = { risk: 'gamble', seal: 'seal', consent: 'consent' }[what];
      game = await openGame(await browser.newContext(), withSeed(address, seed));
      await startParty(bots, { unread: true, adviser: true });
      const mark = () => game.page.evaluate(() => document.querySelector('#window .advised')?.id ?? 'знака нет');
      if (what === 'risk') {
        await seeStep(game, kind);
        check(await mark() !== 'знака нет', 'новая партия, рисковая карта: кнопка без знака');
      } else await playByAdvice(game, async ({ window: shown }) => shown !== kind);
      const was = await mark();
      check(was !== 'знака нет', `${kind}: знака нет`);
      await game.page.reload();
      await seeStep(game, kind);
      same(await mark(), was, `${kind}: после перезагрузки`);
      await game.page.close();
    }
    game = other;
  });
  if (whole) await step('партия целиком по советам, касаниями того, на чём знак: телефон, 320, боком, компьютер', async () => {
    const sizes = [[390, 844, true], [320, 568, true], [844, 390, true], [1920, 1080, false]], seen = new Set();
    let steps = 0;
    await playByAdvice(game, async ({ window: shown, target }) => {
      const quarter = Number((await game.text('#quarter')).split(' ')[1]), [width, height, mobile] = sizes[quarter % sizes.length];
      const { innerWidth: now } = await game.page.evaluate(() => ({ innerWidth }));
      if (now !== width) await resizeTo(game, width, height, mobile);
      steps++;
      if (!target) return;                  // окно без вопроса
      const where = `${shown ?? 'поле'} → ${target}, ${width} × ${height}`;
      seen.add(`${shown ?? target.replace(/\d+/g, '')} ${width}`);
      same((await game.page.evaluate(adviceFaults)).join('; '), '', where);
      same((await game.page.evaluate(measure)).join('; '), '', where);
    });
    check(steps > 40 && seen.size > 20, `касаний ${steps}, разных вопросов ${seen.size}`);
    await game.page.resize(390, 844, true);
    await reportAdds();
    // Выбор живёт дольше партии.
    await game.click('#again');
    await game.see('#yard-0');
    await readCard(game);
    await game.see('#advice');
  });
  await game.page.close();
  game = null;
}

// ---------- Наблюдение ----------

// Замок экрана — подставной: в настоящем нечего спросить, взят ли он.
const countLocks = () => {
  window.locks = 0;
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => {
    window.locks++;
    return Object.assign(new EventTarget(), { release: async () => { window.locks--; } });
  } } });
};
// Выполняется в странице: полоса наблюдения на виду, даже под окном; кнопки — под палец; окно её не накрывает.
function watchFaults() {
  const out = [], bar = document.getElementById('watchBar').getBoundingClientRect(), sheet = document.getElementById('window')?.getBoundingClientRect();
  for (const id of ['watchPause', 'watchStep', 'watchPace', 'watchSelf']) {
    const node = document.getElementById(id), box = node.getBoundingClientRect();
    if (box.height < 44 || box.width < 44) out.push(`${id} мельче пальца: ${Math.round(box.width)} × ${Math.round(box.height)}`);
    if (!node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))) out.push(`${id} не нажать`);
  }
  if (bar.bottom > innerHeight + 1) out.push('полоса за краем экрана');
  if (sheet && Math.min(bar.right, sheet.right) - Math.max(bar.left, sheet.left) > 1 && Math.min(bar.bottom, sheet.bottom) - Math.max(bar.top, sheet.top) > 1) out.push('окно на полосе');
  const panel = document.getElementById('panel').getBoundingClientRect();
  // Ход — всегда, причина — везде, кроме самых низких телефонов боком: там её листают на паузе.
  for (const node of sheet ? [] : [...document.querySelectorAll('#advice > *')].slice(0, innerWidth > innerHeight && innerHeight < 340 ? 1 : 2)) {
    const at = node.getBoundingClientRect();
    if (at.top < panel.top - 1 || at.bottom > panel.bottom + 1) out.push(`на листе не видно: «${node.innerText.slice(0, 40)}»`);
  }
  if (sheet && document.getElementById('windowAdvice') && document.querySelector('#window .advised')) {
    const at = document.querySelector('#window .advised').getBoundingClientRect();
    if (at.top < sheet.top || at.bottom > sheet.bottom) out.push('ответа не видно в окне');
  }
  return out;
}

async function watching(browser, address, whole) {
  await step('наблюдение: ход виден, потом происходит сам; пауза, касание карты, один ход, перезагрузка', async () => {
    game = await openGame(await browser.newContext(), withSeed(address, SEED), { setup: countLocks });
    await startParty(3, { watch: true });
    // Каждое «Смотреть» — с обычного режима; прогону некогда.
    const hurry = () => game.click('#watchPace');
    const locks = () => game.page.evaluate(() => window.locks), log = () => game.page.evaluate(() => JSON.parse(localStorage.getItem('ou_game')).value.game.log.length);
    await hurry();
    same(await locks(), 1, 'экран удержан');
    await game.page.waitFor('ход показан', () => document.getElementById('advice') && document.querySelector('.map .advised') && document.querySelector('.arrow'));
    await game.click('#watchPause');
    same(await locks(), 0, 'на паузе экран гаснет как обычно');
    await motionOver(game);
    if ((await watched(game)).plan === null) await watchSteps(game, ({ plan, window: shown }) => plan === null || shown !== null);
    const said = (await watched(game)).plan, before = await log();
    await fits('наблюдение на паузе');
    for (const [width, height] of [[320, 568], [360, 740], [844, 390], [640, 360], [533, 320], [1920, 1080], [390, 844]]) {
      await resizeTo(game, width, height, width < 1000);
      same((await game.page.evaluate(watchFaults)).join('; '), '', `наблюдение, ${width} × ${height}`);
    }
    await game.click('#place-d1');
    await game.see('#tabPlace');
    check(!await game.has('.act, .pill, #endTurn'), 'в наблюдении есть чем ходить');
    await game.click('#adviceLine');
    same((await watched(game)).plan, said, 'вернулись к ходу');
    await sleep(1500);
    same(await log(), before, 'на паузе и от касаний карты партия стоит');
    await game.page.reload();
    await game.see('#watchBar');
    same(`${(await watched(game)).paused}, ${(await watched(game)).plan}`, `true, ${said}`, 'после перезагрузки — пауза и тот же ход');
    await sleep(520);
    await game.page.evaluate(() => { document.getElementById('watchStep').click(); document.getElementById('watchStep').click(); });
    const after = await log();
    check(after > before, 'один ход не сделан');
    await sleep(1500);
    same(await log(), after, 'двойное нажатие — один ход, дальше пауза');
    // Страницу скрыли — часы стоят.
    const hide = (hidden) => game.page.evaluate((on) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: on });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await motionOver(game);
    await hurry();
    await game.click('#watchPause');
    await hide(true);
    await motionOver(game);
    const stood = await log();
    await sleep(2000);
    same(await log(), stood, 'страница скрыта — партия стоит');
    await hide(false);
    await game.page.waitFor('вернулись — идёт дальше', (n) => JSON.parse(localStorage.getItem('ou_game')).value.game.log.length > n, stood);
    // Забрали: полосы нет, кнопка хода есть, сама партия за меня больше не ходит.
    await game.click('#watchSelf');
    check(!(await watched(game)).on, 'полоса наблюдения осталась');
    await toMyTurn();
    const mine = await log();
    await sleep(1500);
    same(await log(), mine, 'мой ход ждёт меня');
    await unselect();
    await game.click('#watchOn');
    check((await watched(game)).on, '«Смотреть» посреди партии');
    await sleep(520);
    await says('#watchPace', 'Режим: обычный');
    await hurry();
    await game.page.waitFor('снова ходит советчик', (n) => JSON.parse(localStorage.getItem('ou_game')).value.game.log.length > n, mine);
    await game.page.close();
    game = null;
  });
  if (!whole) return;
  for (const [what, shown, other] of [['risk', 'gamble', 'refuseRisk'], ['seal', 'seal', 'skipSeal'], ['consent', 'consent', 'refuseIt']]) {
    const { seed, bots } = ADVICE[what]();
    await step(`«Играть самому» в окне «${shown}»: вопрос остался мой, отвечаю сам (зерно ${seed})`, async () => {
      game = await openGame(await browser.newContext(), withSeed(address, seed));
      await game.page.media({ 'prefers-reduced-motion': 'reduce' }); // движение проверено выше
      await startParty(bots, { watch: true });
      await game.click('#watchPause');
      await watchSteps(game, ({ window: now }) => now !== shown);
      await sleep(450);
      for (const [width, height] of [[320, 640], [844, 390], [1920, 1080], [390, 844]]) {
        await resizeTo(game, width, height, width < 1000);
        same((await game.page.evaluate(watchFaults)).join('; '), '', `окно ${shown}, ${width} × ${height}`);
      }
      const answer = () => game.page.evaluate((id) => { const box = document.getElementById(id).getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; }, other);
      const at = await answer();
      await game.page.mouseClick(at.x, at.y);
      check((await watched(game)).window === shown, 'ответил человек, пока смотрел');
      await game.click('#watchSelf');
      await sleep(520);                     // второе касание подряд — ещё о полосе
      check(await game.page.evaluate((id) => !document.getElementById(id).closest('[inert]'), other), 'кнопка ответа не ожила');
      await game.click(`#${other}`);
      await game.page.waitFor('ответ принят', (was) => document.getElementById('window')?.dataset.step !== was, shown);
      await game.page.close();
      game = null;
    });
  }
  // За партию советчик и предложит расписку, и ответит на чужую, и заплатит.
  const { seed, bots } = BARGAINS.watch();
  await step(`партия целиком сама, с расписками: итог — тот же, что ходы по совету подряд; отчёт говорит, что вы смотрели (зерно ${seed})`, async () => {
    const end = endByAdvice(seed, bots);
    game = await openGame(await browser.newContext(), withSeed(address, seed));
    await game.page.media({ 'prefers-reduced-motion': 'reduce' });
    await startParty(bots, { watch: true });
    await game.click('#watchPace');
    const sizes = [[390, 844, true], [320, 568, true], [844, 390, true], [1920, 1080, false]];
    let was = '';
    const ahead = new Set();                // «Дальше — ваш ход», «Дальше — карта квартала»
    for (const until = Date.now() + 240_000; ;) {
      const now = await watched(game), next = now.line.match(/Дальше.*$/)?.[0];
      if (next) ahead.add(next);
      if (now.finished) break;
      check(Date.now() < until, 'партия сама не доиграла');
      if (now.quarter !== was) await resizeTo(game, ...sizes[Number(now.quarter.split(' ')[1]) % sizes.length]);
      was = now.quarter;
      same((await game.page.evaluate(watchFaults)).join('; '), '', `${now.window ?? 'поле'}, ${now.quarter}`);
      await sleep(150);
    }
    check(ahead.size > 0 && [...ahead].every((words) => /^Дальше — (ваш ход|карта квартала|вопрос вашему участку)$/.test(words)), `что дальше: ${[...ahead].join(' | ')}`);
    await resizeTo(game, 390, 844);
    check(!(await watched(game)).on, 'год закончен, а полоса осталась');
    await game.click('#report');
    await game.see('#places');
    same((await game.all('#places .fact:first-child b')).join(), end.result.order.map((seat) => String(end.districts[seat].points).replace('-', '−')).join(), 'счёт');
    await says('#watchedLine', 'вы смотрели');
    await reportAdds();
    await fits('отчёт после наблюдения');
    await game.click('#again');
    await game.see('#yard-0');
    check((await watched(game)).on, '«Ещё партия» — снова смотрим');
    await game.page.close();
    game = null;
  });
}

// ---------- Приказы ----------

async function orders(browser, address) {
  const titleOf = (kind) => ORDERS.find((card) => card.kind === kind).title;
  const partyNow = () => game.page.evaluate(() => JSON.parse(localStorage.getItem('ou_game')).value.game);
  const names = () => game.all('.order-board .order');
  const close = async () => { await game.page.close(); game = null; };
  const takeFits = async (what) => {
    for (const [width, height, large] of [[320, 568], [320, 568, true], [360, 640], [360, 740, true], [390, 844], [768, 1024], [844, 390], [568, 320], [533, 320], [1280, 800], [1920, 1080]]) {
      await resizeTo(game, width, height, width < 1000);
      await largeType(game, large === true);
      same((await game.page.evaluate(takeFaults, large ? 4 : 2)).join('; '), '', `${what}, экран ${width} × ${height}${large ? ', крупный шрифт' : ''}`);
    }
    await largeType(game, false);
    await resizeTo(game, 390, 844);
  };
  const url = withSeed(address, SEED);
  let context;

  await step('приказ с Доски: касание — правило, «Взять» — на руке; отказаться нельзя, «Назад» — титул, а вопрос ждёт', async () => {
    context = await browser.newContext();
    game = await openGame(context, url);
    await startParty(3);
    check(!await game.has('#takeBlind'), 'о приказе спросили в первом квартале');
    await toTake(game);
    same((await game.text('#quarter')).slice(0, 9), 'Квартал 2', 'когда спросили');
    const board = await names(), { board: kinds } = await partyNow();
    same(board.join(), kinds.map(titleOf).join(), 'карты Доски');
    await takeFits('приказ не выбран');
    await fits('окно «взять»');
    check(await count('[id^="takeIt-"]') === 0, '«Взять» раньше выбора');
    // Правило каждого вида, который бывает в этой партии: Доска разложена руками, потом — прежняя.
    const lay = async (cards) => {
      await game.page.evaluate((next) => {
        const record = JSON.parse(localStorage.getItem('ou_game'));
        record.value.game.board = next;
        localStorage.setItem('ou_game', JSON.stringify(record));
      }, cards);
      await game.page.reload();
      await seeStep(game, 'take');
    };
    const every = (await partyNow()).rules.orders.map(({ kind }) => kind);
    same(every.length, ORDERS.length, 'видов в колоде');
    for (let from = 0; from < every.length; from += 3) { // по три, как и лежат
      const three = every.slice(from, from + 3);
      await lay(three);
      for (const [place, kind] of three.entries()) {
        await game.click(`#take-${place}`);
        await game.see(`#takeIt-${place}`);
        await takeFits(`правило «${titleOf(kind)}»`);
      }
      await fits('окно «взять», правило');
    }
    await lay(kinds);
    // Мимо окна не нажать: поле под ним только видно.
    await game.page.mouseClick(195, 60);
    check(await game.has('#takeBlind'), 'окно закрылось касанием мимо');
    await goBack();
    await game.see('#resume');
    await game.click('#resume');
    await seeStep(game, 'take');
    await game.page.reload();
    await seeStep(game, 'take');
    await game.page.close();
    game = await openGame(context, url);
    await game.click('#resume');
    await seeStep(game, 'take');
    same((await names()).join(), board.join(), 'Доска после закрытия');
    await game.click('#take-0');
    await game.click('#takeIt-0');
    await windowGone();
    await says('#turnLine', `«${board[0]}»`);
    same((await game.all('#arrivals li')).length, 2, 'новых дел после приказа');
  });
  await step('свой участок: приказ с Доски и тайный — с пометкой; касание — правило и шутка', async () => {
    await toTake(game);
    same((await game.text('#quarter')).slice(0, 9), 'Квартал 4', 'второй раз');
    await game.click('#takeBlind');
    await windowGone();
    await look(game, 'place-d0');
    const { districts: [{ hand }] } = await partyNow();
    same(hand.map(({ open }) => open).join(), 'true,false', 'открытый и закрытый');
    same(await count('#hand .order'), 2, 'приказов на листе');
    await says('#order-0', titleOf(hand[0].order));
    check(!(await game.text('#order-0')).includes('видите только вы'), 'открытый назван тайным');
    await says('#order-1', titleOf(hand[1].order));
    await says('#order-1', 'видите только вы');
    await game.click('#order-1');
    const card = ORDERS.find(({ kind }) => kind === hand[1].order);
    await says('#orderAbout', card.text);
    check(await game.page.evaluate(() => {
      const sheet = document.querySelector('.panel-body').getBoundingClientRect();
      return ['#orderAbout .order-rule', '#orderAbout .order-play'].every((part) => {
        const box = document.querySelector(part).getBoundingClientRect();
        return box.top >= sheet.top - 1 && box.bottom <= sheet.bottom + 1;
      });
    }), 'правило и «Сыграть» раскрылись за краем листа');
    await fits('свой участок с приказами');
    await game.click('#order-1');
    check(await game.page.evaluate(() => document.getElementById('orderAbout').getClientRects().length === 0), 'второе касание не свернуло');
    await game.click('#protocol');
    await game.see('#back');
    const said = await game.text('.screen');
    check(/Вы: взяли с Доски «/.test(said), 'в протоколе нет взятого с Доски');
    await fits('протокол с приказами');
    await game.click('#back');
  });
  await step('партия с приказами доходит до отчёта, «Ещё партия» — снова с ними', async () => {
    await playToReport(game);
    await reportAdds();
    await game.click('#again');
    await game.see('#yard-0');
    same((await partyNow()).rules.options.cards, true, 'приказы в новой партии');
  });
  await close();

  await beforeOrders(browser, address);
  await playing(browser, url);
  await favours(browser, url);
  await step('карта квартала на компьютере: слова названия рисунка не касаются — на всех картах', async () => {
    game = await openGame(await browser.newContext(), withSeed(address, SEED), { width: 1920, height: 1000, mobile: false });
    await startParty(3);
    for (let card = 0; card < EVENTS.length; card++) {
      await game.page.evaluate((next) => {
        const record = JSON.parse(localStorage.getItem('ou_game'));
        record.value.game.event = next;
        localStorage.setItem('ou_game', JSON.stringify(record));
      }, card);
      await game.page.reload();
      await game.see('#yard-0');
      same((await game.page.evaluate(cardFaults)).join('; '), '', EVENTS[card].title);
    }
    await close();
  });

  const found = rivalHands();
  await step(`чужая рука: открытый — по имени, закрытый — числом, и нигде больше (зерно ${found.seed})`, async () => {
    game = await openGame(await browser.newContext(), withSeed(address, found.seed));
    await startParty(found.bots);
    await toMyTurn();
    await passTurns(game, found.turns);
    await look(game, `place-d${found.seat}`);
    same(await game.text('#rivalHand'), `Приказы: «${titleOf(found.open)}» и один закрытый`, 'строка на листе');
    check(!(await game.page.evaluate(() => document.getElementById('panel').outerHTML)).includes(titleOf(found.secret)), 'закрытый приказ виден на листе');
    await fits('чужой участок с приказами');
    await close();
  });

  const advised = orderAdvice();
  await step(`с советчиком: знак доводит и до взятого приказа, и до сыгранного — почему, сказано; партия по советам не встаёт (зерно ${advised.seed})`, async () => {
    game = await openGame(await browser.newContext(), withSeed(address, advised.seed));
    await startParty(advised.bots, { adviser: true });
    const met = new Set();
    let narrow = false;
    await playByAdvice(game, async ({ window: shown, target }) => {
      const touched = target?.replace(/-.*/, '');
      if (shown !== 'take' && !/^(order|playOrder|certifyGo|voidGo|void|seizeGo|seizeAt|trip|candyGo|candy)$/.test(touched ?? '')) return;
      met.add(touched);
      if (shown === 'take') check(/Советчик\s*Возьмите приказ .+\n.+/s.test(await game.text('#windowAdvice')), `в окне — ${await game.text('#windowAdvice')}`);
      narrow = !narrow;                     // через одно касание — на самом узком телефоне
      const [width, height] = narrow ? [320, 568] : [390, 844];
      await resizeTo(game, width, height);
      same((await game.page.evaluate(adviceFaults)).join('; '), '', `${shown ?? 'поле'} → ${target}, ${width} × ${height}`);
    });
    for (const what of ['take', 'takeIt', 'takeBlind', 'order', 'playOrder']) check(met.has(what), `не коснулись ${what}: ${[...met].join()}`);
    await reportAdds();
    await close();
  });
  await step('наблюдение: приказ взят сам, и видно какой', async () => {
    game = await openGame(await browser.newContext(), url);
    await game.page.media({ 'prefers-reduced-motion': 'reduce' });
    await startParty(3, { watch: true });
    await game.click('#watchPause');
    let asked = false;
    await watchSteps(game, async ({ window: shown }) => {
      if (shown === 'take') {
        asked = true;
        for (const [width, height] of [[320, 568], [844, 390], [1920, 1080], [390, 844]]) {
          await resizeTo(game, width, height, width < 1000);
          same((await game.page.evaluate(watchFaults)).join('; '), '', `окно «взять» в наблюдении, ${width} × ${height}`);
        }
      }
      return !(asked && shown === null);
    });
    same((await partyNow()).districts[ME].hand.length, 1, 'приказов на руке');
    await close();
  });
}

// Партия, начатая до обновления с приказами, — сайтом и одним файлом: идёт по своим правилам, а титул,
// «Ещё партия» и «Новая партия» — уже о новых.
async function beforeOrders(browser, address) {
  await step('партия, начатая до приказов: до отчёта — без них, «Правила» из неё молчат, с титула — нет; «Ещё партия» и «Новая партия» — с приказами', async () => {
    const shelf = await browser.newContext(), url = withSeed(address, SEED), cards = async () => (await gameNow(game)).rules.options.cards;
    game = await openGame(shelf, url);
    await startParty(3);
    await game.page.evaluate(beforeCards);
    await game.page.close();
    game = await openGame(shelf, url);
    const speaks = async (where, there) => {
      await game.see('#rules-goal');
      const text = await game.page.evaluate(() => document.querySelector('.rules').textContent);
      same(`${await game.has('#rules-orders')}, ${/приказ/i.test(text)}`, `${there}, ${there}`, `${where}: «Правила» о приказах`);
    };
    const rules = async (where, there) => {
      await game.click('#rules');
      await speaks(where, there);
      await game.page.reload();             // откуда пришли, помнит и обновлённая страница
      await speaks(`${where}, после обновления страницы`, there);
      await game.click('#back');
    };
    await rules('с титула', true);
    await game.click('#resume');
    await game.see('#yard-0');
    await rules('из партии', false);
    await game.see('#yard-0');
    let last = null;
    await playToReport(game, async () => {
      last = await gameNow(game);
      check(!await game.has('#hand') && !await game.has('.hand-mark'), 'на поле — приказы');
      await look(game, 'place-d0');
      check(!await game.has('#hand') && !/приказ/i.test(await game.text('body')), 'на поле — о приказах');
    });
    same(`${last.rules.options.cards}, ${last.board.length + last.inbox.length}, ${last.log.filter(({ kind }) => ['took', 'tookBlind', 'played'].includes(kind)).length}`, 'false, 0, 0', 'ключ, колода и приказы к последнему ходу');
    await reportAdds();
    await game.click('#again');
    await game.see('#yard-0');
    same(await cards(), true, '«Ещё партия» — с приказами');
    await readCard(game);
    await rules('из новой партии', true);
    // «Новая партия» поверх начатой старой.
    await game.see('#yard-0');
    await game.page.evaluate(beforeCards);
    await game.page.close();
    game = await openGame(shelf, url);
    await game.click('#newGame');
    await game.click('#dropParty');
    await game.see('#start');
    await game.click('#start');
    await game.see('#yard-0');
    same(await cards(), true, '«Новая партия» — с приказами');
    await game.page.close();
    game = null;
  });
}

// Сыграть четыре приказа, которым согласие соседа не нужно: касанием — на обычном и на самом узком
// телефоне, а потом с клавиатуры.
async function playing(browser, url) {
  const mineOpen = [{ id: 9001, thickness: 1 }, { id: 9002, thickness: 2, signs: 1 }, { id: 9003, thickness: 3 }];
  const rivals = { 1: [{ id: 9011, thickness: 2 }, { id: 9012, thickness: 1, extra: 1 }], 2: [{ id: 9021, thickness: 1 }, { id: 9022, thickness: 1 }, { id: 9023, thickness: 3 }, { id: 9024, thickness: 2 }, { id: 9025, thickness: 2 }], 3: [] };
  const lay = (change) => layOrders(game, { open: { 0: mineOpen, ...rivals }, ...change });
  const lit = (id) => game.page.evaluate((s) => document.querySelector(s).closest('.token').classList.contains('owed-token'), `#piece-${id}`);
  // Условия «Справки» и кнопки под ними видны сразу, без прокрутки листа.
  const seen = () => game.page.evaluate(() => {
    const words = document.querySelector('#asked p').getBoundingClientRect(), row = document.querySelector('#asked .bar-buttons').getBoundingClientRect(), sheet = document.querySelector('.panel-body').getBoundingClientRect();
    return words.top >= sheet.top - 1 && words.bottom <= row.top + 4 && row.bottom <= sheet.bottom + 1;
  });
  const sizes = [[390, 844], [320, 568]];
  const each = async (run) => { for (const [width, height] of sizes) { await resizeTo(game, width, height); await run(`, экран ${width} × ${height}`); } await resizeTo(game, 390, 844); };
  const closed = async () => check(!await game.has('#asked'), 'вопрос не закрылся');

  await step('«Задним числом» касанием: цена второго особого — до него, в окне и в счёте; приписка закрыта', async () => {
    game = await openGame(await browser.newContext(), url);
    await startParty(3);
    await toMyTurn();
    await each(async (where) => {
      await lay({ hands: { 0: ['backdate'] }, zone: [{ id: 9031, thickness: 1 }] });
      await playOrder(game);
      await says('#turnLine', 'ещё одно особое, −2 балла');
      same(await actions(), 3, `действия целы${where}`);
      await look(game, 'place-d0');
      await says('.extra-special', 'ещё одно особое, −2 балла');
      check(await game.page.evaluate(() => document.getElementById('folder').disabled), 'приписка открыта');
      await choose(game, 9031);
      await game.click('#go-send-1');
      await motionOver(game);
      await openRisk(game, { kind: 'force', case: 9001 });
      const { numbers } = (await gameNow(game)).rules;
      same(await number('#windowGain'), numbers.caseValue[1] + numbers.forceBonus - numbers.backdateFee, `обещано${where}`);
      await says('#window', '«Задним числом»');
      await game.click('#notNow');
    });
    await fits('второе особое впереди');
  });
  await step('«Справка»: своё нетолстое и чужое без «Справки» светятся, занятое — причина; до согласия — было и станет', async () => {
    await each(async (where) => {
      await lay({ hands: { 0: ['certificate'] } });
      await playOrder(game);
      check(await lit(9001) && await lit(9002) && !await lit(9003) && await lit(9011) && !await lit(9012), `светится не то${where}`);
      await game.click('#piece-9003');
      await says('.refused', 'толстое');
      await game.click('#piece-9002');
      await says('#asked', 'Подписей: 1 из 2 → 1 из 3');
      check(await seen(), `было и станет — за краем листа${where}`);
      await game.click('#place-d1');
      await game.click('#piece-9012');
      await says('.refused', 'уже есть');
      await game.click('#piece-9011');
      await says('#asked', 'Нужна ещё подпись: 0 из 2 → 0 из 3. Баллы прежние');
      check(await seen(), `условия или «Выдать» — за краем листа${where}`);
      // Много дел: сперва открыть участок, спрятанные — на вкладках.
      await game.click('#place-d2');
      await game.click('#tab-9025');
      await says('#asked', '0 из 2 → 0 из 3');
      await game.click('#place-d1');
      await game.click('#piece-9011');
      await game.click('#certifyGo');
      await motionOver(game);
      await closed();
      same((await gameNow(game)).districts[1].open[0].extra, 1, `лишняя подпись${where}`);
      same(await count('#yard-1 .extra-folder'), 2, `лишних папок у соседа${where}`);
      await says('#panel', 'подписей 0 из 3');
    });
    await lay({ hands: { 0: ['certificate'] } });
    await playOrder(game);
    await fits('дело для «Справки»');
    await game.click('#place-d2');
    await fits('дело для «Справки», чужой участок открыт');
    await goBack();
    await closed();
  });
  await step('«Утратило силу»: вето или лишняя подпись — выбор; ничего нет — печать; собранное дело закрыто, и об этом сказано', async () => {
    const extra = [{ id: 9041, thickness: 1, extra: 1 }, { id: 9042, thickness: 2, signs: 2, extra: 1 }];
    await each(async (where) => {
      await lay({ hands: { 0: ['void'] }, open: { 0: extra }, veto: { force: 9 } });
      await playOrder(game);
      await says('#void-veto', 'Вето на выезды');
      const before = await points();
      await game.click('#void-9042');
      await motionOver(game);
      await says('#turnLine', 'дело закрыто');
      const now = await gameNow(game);
      same(await points() - before, now.rules.numbers.caseValue[2], `счёт${where}`);
      check(now.districts[0].veto.force, 'сняли и вето');
      await lay({ hands: { 0: ['void'] }, seals: 1 });
      await playOrder(game);
      await says('#asked', 'Снимать нечего: будет печать');
      await game.click('#voidGo');
      same(await seals(), 2, `печатей${where}`);
    });
    await lay({ hands: { 0: ['void'] }, open: { 0: extra }, veto: { force: 9 } });
    await playOrder(game);
    await fits('что снять');
    await game.click('#mapNo');
    await closed();
  });
  await step('«Что снять?»: на 390 точках оба ответа видны сразу, на 320 — сказано, что ниже есть ещё, и до него листается', async () => {
    const what = { hands: { 0: ['void'] }, open: { 0: [{ id: 9042, thickness: 2, signs: 2, extra: 1 }, { id: 9041, thickness: 1, extra: 1 }] }, veto: { force: 9 } };
    await lay({ ...what, open: { 0: what.open[0].slice(0, 1) } });
    await playOrder(game);
    const wide = await game.page.evaluate(optionsNow);
    same(`${wide.all}, ${wide.whole}, ${wide.more}`, '2, 2, false', 'ответов, видно целиком, «ниже ещё»');
    await resizeTo(game, 320, 568);
    await lay(what);
    await playOrder(game);
    const low = await game.page.evaluate(optionsNow);
    check(low.all === 3 && low.whole < 3 && low.more, `на 320 не видно, что лист листается: ${JSON.stringify(low)}`);
    await game.page.evaluate(() => { const options = document.querySelectorAll('.option'); options[options.length - 1].scrollIntoView({ block: 'end' }); });
    await game.page.waitFor('долистали — «ниже ещё» ушло', () => !document.getElementById('panel').classList.contains('more'));
    await game.click('#void-9041');
    await resizeTo(game, 390, 844);
  });
  await step('«Выемка»: «Изъять» на участке соперника; что досталось — в нижней строке; нет закрытых — причина', async () => {
    await each(async (where) => {
      await lay({ hands: { 0: ['seize'], 2: ['void'], 3: [{ order: 'void', open: true }] } });
      await look(game, 'place-d3');
      check(await game.page.evaluate(() => document.getElementById('seize-3').disabled), 'изымают открытый');
      await says('#panel', 'закрытых приказов у соперника нет');
      await look(game, 'place-d2');
      check(!(await game.page.evaluate(() => document.getElementById('yard-2').outerHTML + document.getElementById('panel').outerHTML)).includes(titled('void')), 'закрытый приказ виден до «Выемки»');
      await game.click('#seize-2');
      await game.click('#seizeGo');
      await motionOver(game);
      await says('#turnLine', `«${titled('void')}»`);
      same((await gameNow(game)).districts[0].hand.map(({ order, open }) => `${order} ${open}`).join(), 'void false', `рука${where}`);
    });
    await lay({ hands: { 0: ['seize'], 1: ['backdate'], 2: ['void'] } });
    await playOrder(game);
    same(await count('.option'), 2, 'у кого изъять');
    await fits('у кого изъять');
    await game.click('#mapNo');
  });
  await step('приказы с клавиатуры: каждый — от карты до «Сыграть» и ответа', async () => {
    const enter = async (selector) => {
      await game.see(selector);
      await game.page.evaluate((s) => document.querySelector(s).focus(), selector);
      await game.page.press('Enter');
      await sleep(30);
    };
    const start = async (hands, more = {}) => {
      await lay({ hands, ...more });
      for (const at of ['#place-d0', '#order-0', '#playOrder-0']) await enter(at);
    };
    await start({ 0: ['backdate'] });
    same((await gameNow(game)).turn.played, 'backdate', 'сыгран');
    await start({ 0: ['certificate'] });
    same(await game.page.evaluate(() => document.activeElement.id), 'askedTitle', 'вопрос под рукой');
    for (const at of ['#piece-9011', '#certifyGo']) await enter(at);
    same((await gameNow(game)).turn.played, 'certificate', 'сыгран');
    await start({ 0: ['void'] });
    await enter('#voidGo');
    same((await gameNow(game)).turn.played, 'void', 'сыгран');
    await start({ 0: ['seize'], 2: ['void'] });
    await enter('#seizeGo');
    same((await gameNow(game)).turn.played, 'seize', 'сыгран');
  });
  await step('метка руки и лишняя папка: под мышью — слова, целиком на экране', async () => {
    await resizeTo(game, 1280, 800, false);
    await lay({ hands: { 0: ['void'], 1: ['void', { order: 'seize', open: true }] } });
    for (const [key, words] of [['hand-1', 'из них закрытых — 1'], ['hand-0', 'Ваши приказы'], ['extra-9012', 'Лишняя папка'], ['case-9012', 'Подписей 0 из 2']]) {
      const at = await game.page.evaluate((one) => {
        const node = document.querySelector(`[data-tip="${one}"]`), box = node.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: one.startsWith('case') ? box.top + 12 : box.top + box.height / 2 };
      }, key);
      await game.page.hover(2, 2);
      await game.page.hover(at.x, at.y);
      await game.see('#tip');
      await says('#tip', words);
    }
    await game.page.hover(2, 2);
    await game.page.close();
    game = null;
  });
}
const titled = (kind) => ORDERS.find((card) => card.kind === kind).title;

// Просьбы приказом: «Конфеты» третьим условием, «Командировка» — с карточки и с дела; и то же — ко мне.
async function favours(browser, url) {
  const HIS = ['whistle', 'stock'];
  const open = { 0: [{ id: 9001, thickness: 1 }, { id: 9002, thickness: 3 }], 1: [{ id: 9011, thickness: 2, habits: HIS }], 2: [], 3: [] };
  const lay = (change) => layOrders(game, { open, hosts: [1], zone: [{ id: 9031, thickness: 1 }], ...change });
  const sizes = [[390, 844], [320, 568]];
  const three = () => game.page.evaluate(() => ['dealGo', 'noteGo', 'candyGo'].map((id) => { const { left, top } = document.getElementById(id).getBoundingClientRect(); return [Math.round(left), Math.round(top)]; }));

  await step('«Конфеты»: три условия — в ряд, на 320 столбцом, все видны и крупным шрифтом; вышло столько, сколько на кнопке', async () => {
    game = await openGame(await browser.newContext(), url);
    await startParty(3);
    await toMyTurn();
    for (const [width, height] of [...sizes, [360, 640]]) {
      await resizeTo(game, width, height);
      await lay({ hands: { 0: ['candy'] } });
      const { rules: { numbers } } = await gameNow(game), gain = numbers.caseValue[3] - numbers.candyCut, had = await points(), stamps = await seals();
      for (const large of [true, false]) {    // вопрос задают уже при своём размере
        await largeType(game, large);
        await choose(game, 9002);
        await game.click('#go-move-1');
        await game.see('#asked');
        same((await game.page.evaluate(choiceFaults, ['dealGo', 'noteGo', 'candyGo'])).join('; '), '', `три условия, ${width} × ${height}${large ? ', крупный шрифт' : ''}`);
        if (large) await game.click('#mapNo');
      }
      const spots = await three(), column = width === 320;
      same(new Set(spots.map(([left]) => left)).size, column ? 1 : 3, `столбцов при ${width}`);
      same(new Set(spots.map(([, top]) => top)).size, column ? 3 : 1, `рядов при ${width}`);
      // Что значат расписка и конфеты и «Не сейчас» — под кнопками: не видно — сказано, что они там.
      const under = await game.page.evaluate(belowNow);
      same(under.more, under.below, `${width} × ${height}: «Ниже есть ещё» против «Не сейчас» под краем`);
      if (column) {
        check(under.below, 'на 320 лист встал целиком: проверять нечего');
        await game.page.evaluate(() => document.getElementById('mapNo').scrollIntoView({ block: 'end' }));
        await game.page.waitFor('долистали — «ниже ещё» ушло', () => !document.getElementById('panel').classList.contains('more'));
      }
      same(await game.text('#candyGo'), `С конфетами · +${gain}`, 'кнопка');
      await says('#asked', `С конфетами: +${gain} вам, соседу печать не из ваших`);
      await game.click('#candyGo');
      await motionOver(game);
      same(`${await points()}, ${await seals()}`, `${had + gain}, ${stamps}`, 'баллы и печати');
      await says('#turnLine', `+${gain}`);
    }
    await resizeTo(game, 390, 844);
    await lay({ hands: { 0: ['candy'] } });
    await choose(game, 9002);
    await game.click('#go-move-1');
    await fits('вопрос с тремя условиями');
    await game.click('#mapNo');
  });
  await step('«Конфеты» с карточки: дело касанием, дальше — окно «Кому» с тремя условиями', async () => {
    await playOrder(game);
    await says('#asked', 'кого переселить');
    await game.click('#piece-9001');
    await seeStep(game, 'move');
    check(await game.has('#to-1') && await game.has('#note-1') && await game.has('#candy-1'), 'условий у соседа не три');
    await fits('окно «Кому» с «Конфетами»');
    const { districts: [, { seals: his }] } = await gameNow(game);
    await game.click('#candy-1');
    await windowGone();
    await motionOver(game);
    same((await gameNow(game)).districts[1].seals, his + 1, 'печатей у соседа');
  });
  await step('«Командировка»: с карточки и с дела; до согласия — о долге, после — подпись, листок и строка долга', async () => {
    for (const [width, height] of sizes) {
      await resizeTo(game, width, height);
      await lay({ hands: { 0: ['trip'] } });
      await playOrder(game);
      check(await game.page.evaluate(() => ['piece-9001', 'piece-9002', 'piece-9031'].every((id) => document.getElementById(id).closest('.token').classList.contains('owed-token'))), 'дела не светятся');
      await game.click('#piece-9002');
      await says('#asked', 'было 0 из 3, станет 1 из 3');
      await says('#trip-to-1', 'в следующий ход — ваша подпись на');
      check(await game.page.evaluate(() => document.getElementById('trip-to-3').disabled), 'просят того, у кого нет дел');
      await says('#trip-to-3', 'нет открытых дел');
      const { all, whole, more } = await game.page.evaluate(optionsNow);
      check(all === 2 && (whole === 2 || more), `при ${width} второй сосед срезан молча`);
      await game.click('#trip-to-1');
      await motionOver(game);
      const g = await gameNow(game);
      same(`${g.districts[0].open[1].signs}, ${g.districts[0].owes.to}, ${g.turn.actions}, ${g.turn.played}`, '1, 1, 3, trip', 'подпись, долг, действия, приказ');
      await game.see('#slip-1-0');
      await says('#turnLine', 'Должны подпись');
      // Дело зоны — кнопкой; пятая кнопка на узком экране — своей строкой.
      await lay({ hands: { 0: ['trip'] } });
      await choose(game, 9031);
      await game.click('#trip-9031');
      await says('#asked', 'дело закроется, вам +');
      const had = await points();
      await game.click('#trip-to-1');
      await motionOver(game);
      check(await points() > had, 'дело не закрылось');
    }
    await resizeTo(game, 390, 844);
    await lay({ hands: { 0: ['trip'] } });
    await choose(game, 9031);
    await fits('дело зоны с «Командировкой»');
    await game.click('#trip-9031');
    await fits('кто подпишет');
    await goBack();
    check(!await game.has('#asked'), '«Назад» не закрыл вопрос');
  });
  await step('сосед уже отказал: обе просьбы закрыты, и сказано почему', async () => {
    await lay({ hands: { 0: ['trip', 'candy'] }, refused: true });
    await choose(game, 9001);
    check(await game.page.evaluate(() => ['trip-9001', 'move-9001'].every((id) => document.getElementById(id).disabled)), 'просить ещё можно');
    await says('#panel', 'осед уже отказал в этом ходу');
    await look(game, 'place-d0');
    for (const i of [0, 1]) {
      await game.click(`#order-${i}`);
      check(await game.page.evaluate((at) => document.getElementById(`playOrder-${at}`).disabled, i), 'карточка играется');
      await says('#orderAbout', 'осед уже отказал');
    }
    await fits('после отказа');
  });
  await step('просят меня: «Командировка» и «Конфеты» — «да» или «нет»; закрыли партию — вопрос тот же; отказ — в протоколе', async () => {
    for (const [order, words] of [['trip', 'Поставите подпись сейчас'], ['candy', 'Вам +1 и печать']]) {
      const ask = () => lay({ hands: { 1: [order] }, hosts: [0], open: { ...open, 0: [{ id: 9041, thickness: 2, habits: HIS }], 1: [{ id: 9051, thickness: 2 }] }, asks: { from: 1, case: 9051, order } });
      await ask();
      await seeStep(game, 'consent');
      await says('#window', `«${titled(order)}»`);
      await says('#window', words);
      check(!await game.has('#feeIt') && await count('#window .answers button') === 2, 'ответов не два');
      same((await game.text('#window')).includes('слово не проверено'), order === 'trip', 'о слове соседа');
      await fits(`просьба: «${titled(order)}»`);
      await game.page.reload();
      await seeStep(game, 'consent');
      await says('#window', words);
      const had = await points();
      await game.click('#acceptIt');
      await windowGone();
      const g = await gameNow(game);
      if (order === 'trip') same(`${g.log.find((e) => e.kind === 'signed' && e.case === 9051)?.signs}`, '1', 'моя подпись на деле соседа');
      else check(await points() > had || g.log.some((e) => e.kind === 'moved' && e.case === 9051), 'зверь не поселился');
      await ask();
      await seeStep(game, 'consent');
      await game.click('#refuseIt');
      await windowGone();
      await toMyTurn();
      await game.click('#protocol');
      await game.see('#back');
      const told = (await game.all('.entry')).find((line) => line.includes(`«${titled(order)}»`) && line.includes('отказ — Вы'));
      check(told && told.includes('дело осталось на месте') === (order === 'trip'), `в протоколе об отказе: ${told}`);
      await game.click('#back');
      await game.see('#yard-0');
    }
    await game.page.close();
    game = null;
  });
}

// ---------- Прогон ----------

// Стол на двоих и на многих — на одной открытой игре. Сайтом — ещё и на троих соседей, а у
// файла — проверка, что он ничего не грузит снаружи.
async function tables(browser, address, site) {
  game = await openGame(await browser.newContext(), withSeed(address, SEED));
  await newGame();
  await twoPlayers();
  await manyPlayers(5);
  if (site) await manyPlayers(3);
  else {
    const loaded = await game.page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name));
    same(loaded.join(', '), '', 'веб-файл что-то грузит снаружи');
  }
  await game.page.close();
  game = null;
}

// Что в каждой части; имена и порядок — в parts.mjs. Всё, кроме web, — сайтом.
const SCENES = {
  async komnata(browser) {                  // комната: двое по сети, обрыв, вторая вкладка, опоздавший
    await roomScenes(browser, step);
  },
  async dogovor(browser, url) {             // старая партия и расписки
    await oldParty(browser, url);
    await bargains(browser, url);
  },
  async pole(browser, url) {                // партии, броски, карта под пальцем
    await tables(browser, url, true);
    for (const scene of [risks, pills, names, grips, titles, station, scrollbars]) await scene(browser, url);
  },
  async prikazy(browser, url) {             // приказы: взять, своя и чужая рука
    await orders(browser, url);
  },
  async sosedi(browser, url) {             // договоры, бумаги, кварталы, подсказки, закрытие
    for (const scene of [deals, papers, quarters, hints, closing]) await scene(browser, url);
  },
  async sovet(browser, url) {               // советчик и наблюдение
    await adviser(browser, url, true);
    await watching(browser, url, true);
  },
  async web(browser) {                      // игра одним файлом
    const address = pathToFileURL(web).href;
    await tables(browser, address, false);
    await beforeOrders(browser, address);
    await risks(browser, address);
    await adviser(browser, address, false);
    await watching(browser, address, false);
    await hints(browser, address);
    await closing(browser, address);
  },
};

async function run(browser, url, parts) {
  for (const part of parts) {
    console.log(`— ${part}`);
    const from = Date.now(), before = passed;
    await SCENES[part](browser, url);
    check(passed > before, `в части ${part} не прошло ни одного шага`);
    console.log(`✓ Часть ${part}: шагов ${passed - before}, ${Math.round((Date.now() - from) / 1000)} с`);
  }
}

const listed = `Части: ${PARTS.join(', ')}`;
const lost = [...PARTS.filter((part) => !Object.hasOwn(SCENES, part)), ...Object.keys(SCENES).filter((part) => !PARTS.includes(part))];
const asked = process.argv.slice(2);        // без слова — все части по порядку
if (lost.length) {
  console.error(`✗ parts.mjs и smoke.mjs расходятся: ${lost.join(', ')}`);
  process.exit(1);
}
if (asked.length > 1 || asked.some((part) => !PARTS.includes(part))) {
  console.error(`✗ такой части прогона нет: ${asked.join(' ')}. ${listed}`);
  process.exit(1);
}
const limit = asked.length ? PART_LIMIT_MS : LIMIT_MS;

const from = Date.now();
let server, browser, timer;
try {
  for (const file of [path.join(ROOT, 'dist', 'index.html'), web]) {
    check(fs.existsSync(file), `нет ${path.relative(ROOT, file)} — запускать через npm run smoke`);
  }
  server  = await serve();
  browser = await launch();
  await Promise.race([
    run(browser, server.url, asked.length ? asked : PARTS),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`прогон не уложился в ${limit / 1000} с`)), limit); }),
  ]);
  console.log(`\n✓ Прогон в браузере пройден: шагов ${passed}, за ${Math.round((Date.now() - from) / 1000)} с`);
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
