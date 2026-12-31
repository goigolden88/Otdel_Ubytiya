// Настоящий Chrome через протокол отладки (CDP) — без зависимостей: WebSocket
// встроен в Node 22. Общая часть прогона (smoke.mjs) и снимков (shots.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const START_MS   = 30_000;
const COMMAND_MS = 15_000;
const WAIT_MS    = 8_000;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- Где браузер ----------

function chromePath() {
  const given = process.env.CHROME_PATH;
  if (given) {
    if (!fs.existsSync(given)) throw new Error(`CHROME_PATH указывает на несуществующий файл: ${given}`);
    return given;
  }
  const usual = {
    win32: [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
      .filter(Boolean)
      .flatMap((dir) => [
        path.join(dir, 'Google/Chrome/Application/chrome.exe'),
        path.join(dir, 'Microsoft/Edge/Application/msedge.exe'),
      ]),
    darwin: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ],
    linux: [
      '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome',
      '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge',
    ],
  }[process.platform] ?? [];
  const found = usual.find((file) => fs.existsSync(file));
  if (!found) throw new Error('Chrome не найден. Поставьте его или укажите путь в переменной CHROME_PATH.');
  return found;
}

// ---------- Запуск ----------

// Адрес отладки Chrome печатает в stderr; не напечатал — его слова и есть причина.
function debugAddress(chrome) {
  return new Promise((resolve, reject) => {
    let log = '';
    const fail  = (why) => { clearTimeout(timer); reject(new Error(`${why}\n${log.trim().split('\n').slice(-8).join('\n')}`)); };
    const timer = setTimeout(() => fail(`Chrome не ответил за ${START_MS / 1000} с`), START_MS);
    chrome.once('error', (e) => fail(`Chrome не запустился: ${e.message}`));
    chrome.once('exit', (code) => fail(`Chrome закрылся при запуске (код ${code})`));
    chrome.stderr.on('data', (chunk) => {
      log = (log + chunk).slice(-20_000);
      const address = log.match(/DevTools listening on (ws:\/\/\S+)/)?.[1];
      if (address) { clearTimeout(timer); resolve(address); }
    });
  });
}

function connect(address) {
  return new Promise((resolve, reject) => {
    const socket    = new WebSocket(address);
    const waiting   = new Map();
    const listeners = new Set();
    let nextId = 0;

    socket.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (!msg.id) { for (const fn of listeners) fn(msg); return; }
      const call = waiting.get(msg.id);
      if (!call) return;
      waiting.delete(msg.id);
      clearTimeout(call.timer);
      if (msg.error) call.reject(new Error(`${call.method}: ${msg.error.message}`));
      else call.resolve(msg.result);
    };
    socket.onerror = () => reject(new Error('Нет связи с Chrome'));
    socket.onclose = () => {
      for (const call of waiting.values()) { clearTimeout(call.timer); call.reject(new Error('Chrome закрылся посреди прогона')); }
      waiting.clear();
    };
    socket.onopen = () => resolve({
      listeners,
      send: (method, params = {}, sessionId) => new Promise((ok, fail) => {
        const id    = ++nextId;
        const timer = setTimeout(() => { waiting.delete(id); fail(new Error(`${method}: нет ответа`)); }, COMMAND_MS);
        waiting.set(id, { method, timer, resolve: ok, reject: fail });
        socket.send(JSON.stringify({ id, method, params, sessionId }));
      }),
    });
  });
}

// scrollbars — с обычной полосой прокрутки, как в окне компьютера: без неё снимки ровнее.
export async function launch({ scrollbars = false } = {}) {
  if (typeof WebSocket === 'undefined') throw new Error(`Нужен Node 22 или новее, а здесь ${process.version}`);
  const program = chromePath();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'otdel-chrome-'));
  const chrome  = spawn(program, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--mute-audio', ...(scrollbars ? [] : ['--hide-scrollbars']),
    // Наружу — никуда: игре сеть не нужна.
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const gone = new Promise((resolve) => { chrome.once('exit', resolve); chrome.once('error', resolve); });
  process.once('exit', () => chrome.kill());   // прогон прервали — Chrome не остаётся висеть

  const kill = async () => {
    chrome.kill();
    await Promise.race([gone, sleep(5000)]);
    // Chrome дописывает профиль и после выхода, а Windows держит файлы открытыми.
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* временная папка */ }
  };

  try {
    const cdp = await connect(await debugAddress(chrome));
    return {
      // Чистая память: у каждого контекста свои сохранения.
      newContext: async () => {
        const { browserContextId } = await cdp.send('Target.createBrowserContext');
        return { newPage: (options) => openPage(cdp, browserContextId, options) };
      },
      close: async () => {
        await cdp.send('Browser.close').catch(() => {});
        await kill();
      },
    };
  } catch (e) {
    await kill();
    throw e;
  }
}

// ---------- Вкладка ----------

const describe = (o) => o.description ?? (o.value !== undefined ? String(o.value) : o.type);

// setup — функция, которая выполнится в странице до её скриптов; setupArg — её аргумент.
async function openPage(cdp, browserContextId, { width, height, mobile = false, setup, setupArg }) {
  const { targetId }  = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);

  // Сама игра в консоль не пишет, даже когда хранилище закрыто, поэтому и console.warn — ошибка.
  const errors = [];
  let onLoad = null;
  const listener = (msg) => {
    if (msg.sessionId !== sessionId) return;
    const p = msg.params;
    if (msg.method === 'Page.loadEventFired') onLoad?.();
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(p.type)) {
      errors.push(`console.${p.type}: ${p.args.map(describe).join(' ')}`);
    }
    // Значок вкладки Chrome просит сам, у игры его нет.
    if (msg.method === 'Log.entryAdded' && p.entry.level === 'error' && !p.entry.url?.endsWith('/favicon.ico')) {
      errors.push(`${p.entry.text}${p.entry.url ? ` — ${p.entry.url}` : ''}`);
    }
  };
  cdp.listeners.add(listener);

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  if (setup) await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${setup})(${JSON.stringify(setupArg ?? null)});` });

  const resize = (w, h, m = false) =>
    send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: m ? 2 : 1, mobile: m });
  await resize(width, height, mobile);

  // Функция выполняется в странице; аргументы и ответ — то, что переносит JSON.
  const evaluate = async (fn, ...args) => {
    const r = await send('Runtime.evaluate', {
      expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };

  const waitFor = async (what, fn, ...args) => {
    const until = Date.now() + WAIT_MS;
    for (;;) {
      const value = await evaluate(fn, ...args);
      if (value) return value;
      if (Date.now() > until) throw new Error(`не дождались: ${what}`);
      await sleep(25);
    }
  };

  const load = async (start) => {
    let timer;
    const loaded = new Promise((resolve, reject) => {
      onLoad = resolve;
      timer  = setTimeout(() => reject(new Error('страница не загрузилась')), COMMAND_MS);
    });
    try { await Promise.all([loaded, start()]); } finally { clearTimeout(timer); onLoad = null; }
  };

  return {
    errors, evaluate, waitFor, resize,
    // Настройки телефона: { 'prefers-color-scheme': 'dark', 'prefers-reduced-motion': 'reduce' }.
    media: (features) => send('Emulation.setEmulatedMedia', { features: Object.entries(features).map(([name, value]) => ({ name, value })) }),
    goto: (url) => load(async () => {
      const { errorText } = await send('Page.navigate', { url });
      if (errorText) throw new Error(`${url}: ${errorText}`);
    }),
    reload: () => load(() => send('Page.reload')),
    mouseClick: async (x, y) => {
      const at = { x, y, button: 'left', clickCount: 1 };
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at });
    },
    // Навести мышь, не нажимая.
    hover: (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', pointerType: 'mouse' }),
    // Коснуться пальцем: мыши при этом нет.
    tap: async (x, y) => {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    },
    press: async (key) => {
      // Без текста Enter кнопку не нажимает — только сообщает о клавише.
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, ...(key === 'Enter' ? { text: '\r', windowsVirtualKeyCode: 13 } : {}) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key });
    },
    type: (text) => send('Input.insertText', { text }),
    // full — вся страница, а не только видимое в окне.
    screenshot: async (file, { full = false } = {}) => {
      const size = await evaluate(() => ({ w: innerWidth, h: innerHeight, all: document.documentElement.scrollHeight }));
      const params = full
        ? { captureBeyondViewport: true, clip: { x: 0, y: 0, width: size.w, height: Math.max(size.h, size.all), scale: 1 } }
        : {};
      const { data } = await send('Page.captureScreenshot', { format: 'png', ...params });
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    },
    close: async () => {
      await cdp.send('Target.closeTarget', { targetId });
      cdp.listeners.delete(listener);
    },
  };
}
