// Игра глазами прогона: открыть, прочитать, нажать. Общее для smoke.mjs и
// shots.mjs. Кнопки ищутся по id, а не по надписям: правка текста прогон не роняет.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';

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

export async function openGame(context, url, { width = 390, height = 844, mobile = true } = {}) {
  const page = await context.newPage({ width, height, mobile });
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

// Что вылезло: прокрутка вбок, край окна, надпись шире кнопки, кнопка мельче пальца.
// Выполняется в странице.
export function measure() {
  const out  = [];
  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth) out.push(`прокрутка вбок на ${root.scrollWidth - root.clientWidth} px`);
  for (const el of document.querySelectorAll('button, p, h1, h2, li')) {
    if (el.getClientRects().length === 0) continue;
    const box  = el.getBoundingClientRect();
    const name = `«${el.innerText.trim().slice(0, 40) || el.id}»`;
    if (box.left < 0 || box.right > innerWidth) out.push(`${name} за краем окна`);
    if (el.scrollWidth > el.clientWidth + 1) out.push(`${name} шире своего места`);
    if (el.tagName === 'BUTTON' && box.height < 44) out.push(`${name} ниже 44 px`);
  }
  return out;
}
