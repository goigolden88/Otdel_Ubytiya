// npm run smoke — собранную игру проходит настоящий Chrome: сайтом из dist/ и
// одним файлом из dist-web/. Сборку делает команда в package.json. Ошибка в
// консоли страницы, несошедшийся шаг или зависание — код выхода 1.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './browser.mjs';
import {
  DEALS, OPENER, PAPERS, QUARTERS, RISKS, ROOT, askToEnd, endTurn, hurryOn, measure, nowOn, openGame, openRisk, passTurn, passTurns,
  playToReport, readCard, seeStep, serve, startParty as start, toFinalAudit, toMyTurn as reachMyTurn, withSeed, writeFolders,
} from './play.mjs';

const LIMIT_MS = 360_000;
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
  let turns = 0, farthest = 0;
  await playToReport(game, async ({ quarter }) => {
    turns++;
    await fits(`поле, ботов ${bots}, квартал ${quarter}`);
    same((await game.all('#arrivals li')).length, 2, 'новых дел в начале хода');
    await secretKept(`поле, квартал ${quarter}`);
    await says('#plan', 'План: «');
    const [now, , all] = quarter.split(' ');
    same(/Годовая сверка/.test(await game.text('#quarterCard')), now === all, `«Годовая сверка» в квартале ${quarter}`);
    farthest = Math.max(farthest, await game.page.evaluate(() =>
      document.getElementById('zones').getBoundingClientRect().top - document.getElementById('mine').getBoundingClientRect().top));
  });
  same(turns, { 1: 8, 3: 7, 5: 6 }[bots], `своих ходов за партию, ботов ${bots}`);
  same((await game.all('#places > li')).length, bots + 1, 'строк в годовом отчёте');
  await reportAdds();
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
    await askToEnd(game);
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
      if (left === 1) check(/стоит 2 действия, осталось 1/.test(await game.text('#raid-0')), 'самовывоз не говорит, что действий мало');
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
    await game.see('#closeCard, #refuseRisk'); // «Дальше» не нажимали: бот сходил, квартал новый
    check(!(await game.has('#endTurn')), 'второй квартал начинает бот, а ход уже мой');
    await readCard(game);
    await game.see('#endTurn');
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
    same((await game.all('#places > li')).length, 2, 'строк в годовом отчёте');
    await reportAdds();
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

// ---------- Рискнуть ----------

const windowGone = () => game.page.waitFor('окно закрылось', () => document.getElementById('window') === null);
const why = async (selector, reason) => {
  check(await game.has(`${selector}:disabled`), `${selector}: нажимается, хотя нельзя`);
  check((await game.text(selector)).includes(reason), `${selector}: не говорит «${reason}», а «${await game.text(selector)}»`);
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
    const question = await game.text('#window'), seals = await number('#seals');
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
    same(await number('#seals'), seals - 1, 'печатей после доплаты');
    check(await game.has('.gone'), 'на поле нет убывшего');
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
    same(await number('#actionsLeft'), 2, 'действий после выезда');
    check(await game.has('.gone.leaving'), 'на поле нет убывшего');
    await why('#raid-0', 'особое действие уже было');
    for (const id of await game.page.evaluate(() => [...document.querySelectorAll('[id^="force-"], [id^="meeting-"]')].map((b) => b.id))) {
      await why(`#${id}`, 'особое действие уже было');
    }
  });

  await from('court', 'проигранный выезд: суд, вето видно на поле и закрывает собрание с самовывозом', async (move) => {
    await openRisk(game, move);
    await throwDie('outcome');
    check(/Зайцева/.test(await game.text('#verdict')), 'на суде говорит не активистка');
    check(/Вето на сборы — до конца квартала 2/.test(await game.text('#windowChanges')), 'не сказано, какое вето и до какого квартала');
    await toField();
    check(/Вето на сборы/.test(await game.text('#mine .vetoes')), 'вето не видно на участке');
    await fits('поле с вето');
    await game.click('#endTurn');
    for (let left = 200; !(await game.text('#quarter')).startsWith('2') || !(await myTurn()); left--) {
      check(left, 'второй квартал не наступил');
      const { asking, waiting, window: shown } = await nowOn(game);
      if (shown) await game.click(`#${shown}`);
      else if (asking) await game.click('#endAnyway');
      else if (waiting) await hurryOn(game);
      else await game.click('#endTurn');
    }
    await why('#raid-0', 'вето суда');
    if (await game.has('#meeting-0')) await why('#meeting-0', 'вето суда');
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
    await game.click(OPENER.meeting(move));
    await seeStep(game, 'stakes');
    check(await game.has('#throw:disabled'), 'собрание без дел');
    for (const id of move.cases) await game.click(`#pick-${id}`);
    check(await game.has('.pick:disabled'), 'третье дело выбирается');
    await fits('окно собрания');
    const promised = await number('#windowGain');
    await throwDie('outcome');
    check(await number('#windowTotal') >= promised, 'дали меньше обещанного');
    await toField();
    same((await game.all('.gone')).length, 2, 'убывших после собрания');
  });

  await from('meetingFailed', 'собрание не удалось: карта последствия и что изменилось', async (move) => {
    await openRisk(game, move);
    await throwDie('outcome');
    check(/дело теперь/.test(await game.text('#windowChanges')), 'не сказано, что изменилось');
    await toField();
    same((await game.all('.gone')).length, 0, 'убывших после неудачного собрания');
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
    same((await game.all('.gone')).length, cases, 'убывших после самовывоза');
    same(await number('#actionsLeft'), 1, 'действий после самовывоза');
    same((await game.all('#mine .case')).length, 0, 'дел на участке');
  });

  await from('raidFailed', 'самовывоз не удался: «Вынесли отдел», анимации в телефоне отключены', async (move) => {
    const cases = (await game.all('#mine .case')).length;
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
    same(await number('#seals'), 0, 'печатей после провала');
    same((await game.all('#mine .case')).length, cases, 'дел на участке');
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
  const open = async ({ kind, case: id }) => {
    await game.click(`#${kind}-${id}`);
    await seeStep(game, kind);
  };
  const neighbour = (seat) => game.text(`#neighbours li:nth-child(${seat})`);
  await from('move', 'переселить соседу: оба соседа и итог видны заранее, «Назад» ничего не тратит', async (move) => {
    const before = await fieldText(), points = await number('#points'), seals = await number('#seals');
    await open(move);
    await fits('окно переселения');
    same((await game.all('#offers .offer')).length, 2, 'соседей в окне');
    await why('#offers button.plain', 'зверь и там «лишний»');
    same(await game.text(`#to-${move.to}`), 'Переселить', 'кнопка бесплатного соседа');
    await says('#offers', 'Примет: участку +1 балл');
    await says('#dealTerms', 'Договор № 1, в годовом отчёте ещё');
    await goBack();
    await windowGone();
    same(await fieldText(), before, 'поле после «Назад»');
    await open(move);
    const now = await number('#dealTerms .worth');
    await game.click(`#to-${move.to}`);
    await windowGone();
    same(await number('#points') >= points + now, true, 'баллы после переселения — не меньше обещанных');
    same(`${await number('#seals')}, ${await number('#actionsLeft')}`, `${seals}, 2`, 'печати и действия');
    await says('.gone', 'поселился');
    await says('#mine', 'Договоров: 1, в годовой отчёт +1');
    check(/Поселился по договору/.test(await neighbour(move.to)), 'у хозяина нет строки «Поселился»');
    await fits('поле после переселения');
    check(await game.has('.deal') && !(await game.has('.deal:not(:disabled)')), 'второе особое действие за ход нажимается');
    // Причина — один раз на дело, на верхней кнопке.
    await why('[id^="force-"]', 'особое действие уже было');
  });

  await from('moveFee', 'сосед возьмёт печать: цена на кнопке, нажатие — согласие', async (move) => {
    const seals = await number('#seals');
    await open(move);
    same(await game.text(`#to-${move.to}`), 'Переселить · −1 печать', 'кнопка с ценой');
    await game.click(`#to-${move.to}`);
    await windowGone();
    same(await number('#seals'), seals - 1, 'печатей после сделки');
    await says('#turnLine', 'Договор № 1 заключён');
  });

  await from('smezhnik', '«Смежник»: без печати — причина на кнопке, с печатью — принимает', async (move) => {
    const seals = await number('#seals');
    const setSeals = async (n) => {         // запись партии с другим числом печатей
      await game.page.evaluate((value) => {
        const record = JSON.parse(localStorage.getItem('ou_game'));
        record.value.game.districts[0].seals = value;
        localStorage.setItem('ou_game', JSON.stringify(record));
      }, n);
      await game.page.reload();
      await game.see('#mine');
    };
    await setSeals(0);
    await open(move);
    await why(`#to-${move.to}`, 'нужна печать, а её нет');
    await fits('«Смежник» без печати');
    await game.click('#notNow');
    await setSeals(seals);
    await open(move);
    await game.click(`#to-${move.to}`);
    await windowGone();
    same(await number('#seals'), seals - 1, 'печатей после «Смежника»');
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
    same(await cases(), before + 1, 'открытых дел у соседа');
    await says('.gone', 'дело переслано');
    await fits('поле после пересылки');
  });

  await from('asked', 'бот просит принять: закрыли игру — вопрос тот же; «за печать» — печать и балл', async (_, reopen) => {
    await endTurn(game);
    await seeStep(game, 'consent');
    await fits('просьба соседа');
    const question = await game.text('#window'), points = await number('#points'), seals = await number('#seals');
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
    same(`${await number('#points')}, ${await number('#seals')}`, `${points + 1}, ${seals + 1}`, 'баллы и печати хозяина');
    await says('#mine', 'Поселился по договору');
    await toMyTurn();
    await says('#news', 'переселение за печать');
  });

  await from('asked', 'боту отказали: он ходит дальше, отказ — в протоколе', async () => {
    await endTurn(game);
    await hurryOn(game);                    // «Дальше» просьбу не проскакивает
    await seeStep(game, 'consent');
    const points = await number('#points');
    await game.click('#refuseIt');
    await windowGone();
    same(await number('#points'), points, 'баллы после отказа');
    await says('#turnLine', 'Вы отказали');
    await toMyTurn();
    await says('#news', 'отказ — Вы');
  });

  await from('noDeal', 'бот печати не дал: сделки нет, партия идёт', async () => {
    await endTurn(game);
    await hurryOn(game);
    await seeStep(game, 'consent');
    await game.click('#feeIt');
    await windowGone();
    await says('#turnLine', 'сделки нет');
    await toMyTurn();
    await says('#news', 'просит печать — отказ, сделки нет');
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
  const openFolder = async () => { await game.click('#folder'); await seeStep(game, 'folder'); };
  const openComplaint = async () => { await game.click('#complaint'); await seeStep(game, 'complaint'); };
  const seen = async (seat, words) => says(`#neighbours li:nth-child(${seat})`, words);
  // Чужая папка в записи меняется, а поле — нет.
  const secretInRecord = async () => {
    const before = await game.text('#app');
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
    await game.see('#mine');
    same(await game.text('#app'), before, 'поле при другом числе папок в чужом сейфе');
  };

  await from(PAPERS.first(), 'приписать в отчёт: даром, на виду; «Назад» ничего не тратит', async () => {
    const before = await fieldText();
    await openFolder();
    await fits('окно «Приписать»');
    await says('#folderTerms', 'Эта папка в годовом отчёте прибавит');
    await says('#folderOffers', 'Закрыли дверь — положили папку в сейф или ничего: соперники видят только дверь.');
    await says('#folderOffers', 'Вскроют — все папки пропали, по −3 за каждую; сейф пуст — извиняется жалобщик.');
    await says('#folderOffers', 'ловят только на 6 — 17 %');
    await goBack();
    await windowGone();
    same(await fieldText(), before, 'поле после «Назад»');
    await openFolder();
    await game.click('#toReport');
    await windowGone();
    same(await number('#actionsLeft'), 3, 'действий после папки в отчёт');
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
    await openFolder();
    await game.click('#toSafe');
    await windowGone();
    same(await number('#actionsLeft'), 2, 'действий после двери');
    await says('#papers', 'В сейфе — 1 из 3. Соперники видят: дверь закрывали — 1');
    await fits('поле с сейфом');
    await passTurn(game);
    await toMyTurn();
    await openFolder();
    await game.click('#toNothing');
    await windowGone();
    await says('#turnLine', 'за ней пусто');
    await passTurn(game);
    await toMyTurn();
    await says('#news', 'за ней пусто');
  });

  await from(PAPERS.onReport(3),'кляуза на отчёт: шанс виден, поймали — карта проверки, папки изъяты', async ({ move, turns }) => {
    await passTurns(game, turns);
    const before = await number('#points');
    await openComplaint();
    await fits('окно кляузы');
    await says('#complaintOffers', 'ловят');
    await game.click('#notNow');
    await windowGone();
    await openComplaint();
    await game.click(`#onReport-${move.target}`);
    await seeStep(game, 'check');
    await fits('карта проверки');
    await says('#verdict', 'Поймали');
    const [, left] = (await game.text('#checkFound')).match(/Из отчёта изъято папок — \d, осталось — (\d)/) ?? [];
    check(left, `не сказано, сколько изъято: ${await game.text('#checkFound')}`);
    const gain = Number((await game.text('#checkTerms .worth')).replace('−', '-'));
    same(gain >= 2, true, 'баллы за удачную кляузу');
    await toField();
    same(await number('#points'), before + gain, 'баллы после кляузы');
    await seen(move.target, `Папки в отчёте ${left}`);
    await why('#complaint', 'особое действие уже было');
  });

  await from(PAPERS.onSafe(), 'кляуза на сейф: не хватило одного, закрыли игру — вопрос тот же; вскрыли', async ({ move, turns }, reopen) => {
    await passTurns(game, turns);
    await secretKept('перед кляузой');
    await secretInRecord();
    await secretInRecord();                 // …и обратно: дальше — партия как была
    await openComplaint();
    await says('#complaintOffers', 'успех с 5 — 33 %, с вашей печатью — 50 %');
    await game.click(`#onSafe-${move.target}`);
    await seeStep(game, 'safeSeal');
    await fits('кляуза: вопрос о печати');
    const question = await game.text('#window'), seals = await number('#seals');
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
    same(await number('#seals'), seals - 1, 'печатей после доплаты');
    await seen(move.target, `папок там было — ${lost}`);
    await seen(move.target, 'Дверь закрывали 0');
  });

  await from(PAPERS.onEmpty(), 'кляуза на пустой сейф: мне −1, хозяину +1, ноль виден на поле', async ({ move, turns }) => {
    await passTurns(game, turns);
    await openComplaint();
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
    const question = await game.text('#window'), seals = await number('#seals');
    await reopen();
    await game.click('#resume');
    await seeStep(game, 'defence');
    same(await game.text('#window'), question, 'вопрос после закрытия');
    await says('#window', 'Отобьётесь: −1 печать, папки целы');
    await game.click('#payAudit');
    await windowGone();
    same(await number('#seals'), seals - 1, 'печатей после отбоя');
    await says('#papers', `В отчёте, на виду — ${turns}`);
    await toMyTurn();
    await says('#news', 'Вы отбились печатью');
  });

  await from(PAPERS.final(1), 'годовая сверка — по участкам; последний квартал закрыт; отчёт с приписками', async () => {
    await toFinalAudit(game);
    await says('#windowTitle', 'Годовая сверка');
    await says('#checks', 'Вы — «Опушка»');
    await says('#checks', 'Осталось: в отчёте — ');
    await fits('годовая сверка');
    await toMyTurn();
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

  await from('redaction', 'новая редакция: карта ждёт, на поле видно, кто стал «лишним», перечитать можно', async ({ extra }, reopen) => {
    await readCard(game);
    await endTurn(game);
    await game.click('#next');
    await game.see('#closeCard');             // «Дальше» карту не проскакивает
    same(await game.text('#windowTitle'), 'Новая редакция', 'карта второго квартала');
    await says('#cardRule', 'Один запрет сменился на 1 участке из 3');
    await says('#cardDetails', '«Опушка» (вы): запрет «');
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
    for (const id of extra) await says(`#case-${id}`, 'теперь «лишний»');
    await says('#mine', 'Новая редакция: запрет «');
    await says('#mine .bans', 'новый запрет');
    await fits('поле после новой редакции');
    await toMyTurn();
    same(await game.text('#quarter'), quarter, 'квартал тот же');
    await says('#mine .bans', 'новый запрет');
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

  await from('risk', 'рисковая карта: «Ввязаться», бросок, награда и исход соседей', async ({ card }) => {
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
    same(await number('#points'), card.gain, 'баллы после риска');
    check(/Рискуют: .*(Крот|Сова) [+−]\d/.test(await game.text('#news')), 'в новостях нет исхода соседей');
    check(await myTurn(), 'после риска — не мой ход');
    same((await game.all('#arrivals li')).length, 2, 'дел в начале хода');
  });

  await from('riskSeal', 'риск, не хватило одного: закрыли игру — вопрос тот же, печать спасает', async ({ card }, reopen) => {
    await reopen();
    await game.click('#resume');
    await seeStep(game, 'gamble');            // ответа за меня нет и после закрытия
    await game.click('#takeRisk');
    await seeStep(game, 'seal');
    const question = await game.text('#window'), seals = await number('#seals');
    await reopen();
    await game.click('#resume');
    await seeStep(game, 'seal');
    same(await game.text('#window'), question, 'вопрос после закрытия');
    await game.click('#paySeal');
    await seeStep(game, 'outcome');
    await toField();
    same(`${await number('#points')}, ${await number('#seals')}`, `${card.gain}, ${seals - 1}`, 'баллы и печати');
  });

  await from('riskLost', 'отказ от риска ничего не стоит; карту с исходами можно перечитать', async () => {
    const seals = await number('#seals');
    await game.click('#refuseRisk');
    await windowGone();
    same(`${await number('#points')}, ${await number('#seals')}`, `0, ${seals}`, 'баллы и печати');
    await game.click('#quarterCard');
    await seeStep(game, 'card');
    await says('#cardDetails', 'Отказ: Вы');
    await game.click('#closeCard');
    await windowGone();
  });

  for (const [what, selector, words] of [
    ['short', '.head', 'действия −1'], ['seals', '.head', 'печати +1'], ['arrivals', '#mine', 'Прислали дело: '],
    ['amnesty', '#zones', 'Зона опустела: '], ['jubilee', '.case .mark', 'толстое +1'],
  ]) {
    await from(what, `карта «${what}» видна на поле`, async () => {
      await readCard(game);
      await windowGone();
      await says(selector, words);
      if (what === 'short') same(await number('#actionsLeft'), 2, 'действий на ход');
      await fits(`поле, карта ${what}`);
    });
  }

  await from('plan', 'личный план: дела отмечены, выполнен — +3 и новый план', async ({ signs, fit }) => {
    await readCard(game);
    await says('#plan', 'убыли 0 из 2, даст +3');
    same(await game.page.evaluate(() => [...document.querySelectorAll('.case')].filter((c) => c.querySelector('.planned')).map((c) => Number(c.id.slice(5))).sort().join()),
      fit.sort().join(), 'дела, отмеченные планом');
    check(!/план/i.test(await game.text('#neighbours')), 'виден чужой план');
    for (const id of signs.slice(0, -1)) await game.click(`#case-${id}`);
    await says('#plan', 'убыли 1 из 2');
    const points = await number('#points');
    const headHeight = () => game.page.evaluate(() => document.querySelector('.head').offsetHeight), height = await headHeight();
    await game.click(`#case-${signs[signs.length - 1]}`);
    await says('#plan', 'План +3. Новый: «');
    await says('#plan', '0 из 2');
    same(await headHeight(), height, 'высота шапки: карты под пальцем не съезжают');
    await says('#turnLine', 'Личный план выполнен: +3');
    check(await number('#points') >= points + 5, 'за план не дали трёх баллов');
    await fits('поле с выполненным планом');
  });
}

// ---------- Подсказки первой партии и «Правила» ----------

const hintNow = () => game.page.evaluate(() => document.getElementById('hint')?.dataset.hint ?? null);
const scrolled = () => game.page.evaluate(() => Math.round(window.scrollY));

// Следит за подсказками в странице: какие закрывали и не показали ли закрытую снова.
function watchHints() {
  window.hintsClosed = [];
  window.hintsAgain = [];
  const now = () => document.getElementById('hint')?.dataset.hint;
  addEventListener('click', () => { if (now()) window.hintsClosed.push(now()); }, true);
  new MutationObserver(() => {
    if (window.hintsClosed.includes(now())) window.hintsAgain.push(now());
  }).observe(document, { childList: true, subtree: true });
}

async function readRules(where) {
  await game.see('#rules-goal');
  same((await game.all('details.rules-part[open]')).length, 0, `${where}: раскрытых частей`);
  await says('#rules-goal', 'Побеждает лучший годовой отчёт');
  await says('#rules-turn', 'одно за ход');
  await fits(`«Правила», ${where}`);
  for (const id of ['actions', 'die', 'paths', 'end']) await game.click(`#rules-${id} summary`);
  same((await game.all('#rules-actions tbody tr')).length, 8, 'действий в таблице');
  await says('#rules-paths', '0, 3, 5, 7, дальше по 8');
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
  await step('первая партия: подсказка на своём месте, уходит с любым нажатием и не возвращается', async () => {
    await startParty(1);
    await game.page.waitFor('дело подсвечено', () => document.querySelector('.case')?.closest('#mine')
      && document.querySelector('.hinted') !== null);
    same(await hintNow(), 'extra', 'первая подсказка');
    check(await game.has('#hintsOff'), 'в первой подсказке нет «Без подсказок»');
    await fits('поле с первой подсказкой');
    await game.click('#mine h2');
    same(await hintNow(), null, 'подсказка после нажатия');
    check(!(await game.has('.hinted')), 'подсветка осталась');
    await game.click(`#${(await nowOn(game)).toSign}`);
    same(await hintNow(), 'sign', 'вторая подсказка');
    check(!(await game.has('#hintsOff')), '«Без подсказок» не только в первой');
    await fits('поле со второй подсказкой');
  });
  await step('«Правила» из партии — и назад на то же место', async () => {
    await game.page.resize(390, 844, true);
    await game.page.evaluate(() => window.scrollTo(0, 300));
    const before = await fieldText(), at = await scrolled();
    check(at > 0, 'поле не прокрутилось');
    await game.click('#rules');
    await readRules('из партии');
    await game.click('#back');
    await game.see('#mine');
    same(await scrolled(), at, 'поле на том же месте');
    same(await fieldText(), before, 'поле после «Правил»');
    await game.click('#rules');
    await game.see('#rules-goal');
    await goBack();
    await game.see('#mine');
  });
  await step('первая партия — до отчёта: каждая подсказка один раз', async () => {
    await playToReport(game);
    const seen = await game.page.evaluate(() => ({ closed: [...new Set(window.hintsClosed)], again: window.hintsAgain }));
    same(seen.again.join(), '', 'подсказки, показанные снова');
    for (const id of ['extra', 'sign', 'zone', 'special', 'folders']) check(seen.closed.includes(id), `не было подсказки ${id}: ${seen.closed}`);
    check(seen.closed.length <= 10, `подсказок больше десяти: ${seen.closed}`);
  });
  await step('вторая партия — без подсказок, в том числе после закрытия игры', async () => {
    await game.click('#again');
    await game.see('#mine');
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
    await game.see('#mine');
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
    same(await titleButtons(), 'newGame,rules', 'кнопки титула без начатой партии');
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
    same(await titleButtons(), 'resume,newGame,rules', 'кнопки титула');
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
    same(await titleButtons(), 'newGame,rules', 'кнопки титула после отчёта');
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
      same(await titleButtons(), 'newGame,rules', `кнопки титула при записи ${record}`);
    }
    await startParty(1);
  });
  await leave();
  await step('хранилище закрыто браузером — игра идёт', async () => {
    game = await openGame(await browser.newContext(), url, {
      setup: () => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('нет доступа', 'SecurityError'); } }),
    });
    check(await game.page.evaluate(() => { try { return !localStorage; } catch { return true; } }), 'хранилище открыто');
    same(await titleButtons(), 'newGame,rules', 'кнопки титула');
    await startParty(1);
    same(await hintNow(), 'extra', 'подсказка без хранилища');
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
    await risks(browser, address);
    if (name === 'сайт') await deals(browser, address);
    if (name === 'сайт') await papers(browser, address);
    if (name === 'сайт') await quarters(browser, address);
    await hints(browser, address);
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
