// Игра глазами прогона: открыть, прочитать, нажать. Общее для smoke.mjs и
// shots.mjs. Кнопки ищутся по id, а не по надписям: правка текста прогон не роняет.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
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
    text: (selector) => page.evaluate((s) => document.querySelector(s)?.innerText.trim() ?? null, selector),
    all:  (selector) => page.evaluate((s) => [...document.querySelectorAll(s)].map((el) => el.innerText.trim()), selector),
    see:  (selector) => page.waitFor(`на экране ${selector}`, (s) => document.querySelector(s) !== null, selector),

    // Нажатие мышью в середину кнопки: закрытая чем-то кнопка не нажмётся, как и у человека.
    click: async (selector) => {
      const at = await page.waitFor(`можно нажать ${selector}`, (s) => {
        const el = document.querySelector(s);
        if (!el || el.disabled) return null;
        const middle = () => {
          const box = el.getBoundingClientRect();
          const x = box.left + box.width / 2, y = box.top + box.height / 2;
          return el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
        };
        const at = middle();
        if (at) return at;
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        return middle();
      }, selector);
      await page.mouseClick(at.x, at.y);
    },
  };
  await game.see('#newGame');
  return game;
}

// Партию с заданным случаем открывает адрес: ?seed=7.
export const withSeed = (url, seed) => `${url}?seed=${seed}`;

// Что сейчас на поле. Выполняется в странице.
function fieldNow() {
  const has = (id) => document.getElementById(id) !== null;
  return {
    report: has('places'), finished: has('report'), waiting: has('next'), mine: has('endTurn'), asking: has('endAnyway'),
    toSign: document.querySelector('.case:not([disabled])')?.id ?? null,
    quarter: document.getElementById('quarter')?.innerText ?? '',
  };
}

export const nowOn = (game) => game.page.evaluate(fieldNow);

// Играет как человек: подписывает первое, что можно, заканчивает ход, жмёт «Дальше».
// onTurn — в начале каждого своего хода; вернул false — остановиться на нём.
export async function playToReport(game, onTurn = async () => {}) {
  let fresh = true;
  for (let step = 0; step < 1000; step++) {
    const now = await nowOn(game);
    if (now.report) return;
    if (now.finished) await game.click('#report');
    else if (now.waiting) { await game.click('#next'); fresh = true; }
    else if (now.asking) await game.click('#endAnyway');
    else if (now.mine) {
      if (fresh && await onTurn(now) === false) return;
      fresh = false;
      if (now.toSign) await game.click(`#${now.toSign}`);
      else {
        await game.click('#endTurn');
        // Вдвоём свои ходы бывают подряд, без «Дальше» между ними.
        const after = await nowOn(game);
        fresh = after.mine && after.quarter !== now.quarter;
        // В первые полсекунды хода экран «Закончить ход» не слушает.
        if (after.mine && !fresh) await sleep(50);
      }
    }
  }
  throw new Error('партия не дошла до отчёта');
}

// Что вылезло: прокрутка вбок, край окна, надпись шире кнопки, кнопка мельче пальца.
// Выполняется в странице.
export function measure() {
  const out  = [];
  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth) out.push(`прокрутка вбок на ${root.scrollWidth - root.clientWidth} px`);
  for (const el of document.querySelectorAll('button, p, h1, h2, h3, li, .cell, .chips, .chip, .case-row, .gone, .fact, .side, .place-name, .button-note')) {
    if (el.getClientRects().length === 0) continue;
    const box  = el.getBoundingClientRect();
    const name = `«${el.innerText.trim().slice(0, 40) || el.id}»`;
    if (box.left < 0 || box.right > innerWidth) out.push(`${name} за краем окна`);
    if (el.scrollWidth > el.clientWidth + 1) out.push(`${name} шире своего места`);
    if (el.tagName === 'BUTTON' && box.height < 44) out.push(`${name} ниже 44 px`);
    const card = el.closest('.case, .gone, .neighbour, .arrival')?.getBoundingClientRect();
    if (card && (box.right > card.right + 1 || box.bottom > card.bottom + 1)) out.push(`${name} вылезла из своей карточки`);
  }
  // Кнопки одного ряда — одной высоты.
  for (const row of document.querySelectorAll('.bar-buttons, .choices')) {
    const heights = [...row.children].map((b) => Math.round(b.getBoundingClientRect().height));
    if (new Set(heights).size > 1) out.push(`кнопки ряда разной высоты: ${heights.join(', ')}`);
  }
  return out;
}
