// Комната на настоящем сервере: wrangler dev поднимает Worker и объекты у себя, двое играют партию по
// сети до отчёта — с обрывом посреди. Игра должна быть собрана (npm run server:smoke собирает сам).
// Порт — ROOM_PORT; итог — код выхода.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PING, PONG, PROTOCOL_VERSION, ROOMS_PATH } from '../src/room/protocol.ts';
import { askedSeat, gameOf } from '../src/room/view.ts';
import { advise } from '../src/rules/advice.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.ROOM_PORT ?? 8797), HOST = `127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const state = fs.mkdtempSync(path.join(os.tmpdir(), 'komnata-'));

const server = spawn(process.execPath, [
  path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--config', path.join(ROOT, 'server/wrangler.toml'),
  '--ip', '127.0.0.1', '--port', String(PORT), '--inspector-port', String(PORT + 1000), '--persist-to', state, '--show-interactive-dev-session=false',
], { cwd: ROOT, detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
for (const pipe of [server.stdout, server.stderr]) pipe.on('data', (chunk) => { log += chunk; });
const stop = () => {
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* уже остановлен */ }
};

class Phone {
  constructor(code, key) { Object.assign(this, { code, key, game: null, state: null, hall: null, errors: [], closed: null, pongs: 0 }); }
  async join(name) {
    this.socket = new WebSocket(`ws://${HOST}${ROOMS_PATH}/${this.code}`);
    this.closed = null;
    this.socket.addEventListener('message', ({ data }) => this.take(data));
    this.socket.addEventListener('close', ({ code }) => { this.closed = code; });
    await new Promise((done, fail) => { this.socket.onopen = done; this.socket.onerror = () => fail(new Error('не подключился')); });
    this.say({ type: 'join', ...(this.key ? { key: this.key } : {}), name });
    await until(() => this.hall?.you != null, 'вход');
  }
  take(text) {
    if (text === PONG) { this.pongs++; return; }
    const msg = JSON.parse(text);
    if (msg.type === 'hall') this.hall = msg;
    if (msg.type === 'welcome') this.key = msg.key;
    if (msg.type === 'error') this.errors.push(msg.text);
    if (msg.type === 'state') { this.game = gameOf(msg.log.from ? this.game : null, msg); this.state = msg; }
  }
  say(msg) { this.socket.send(JSON.stringify({ v: PROTOCOL_VERSION, ...msg })); }
  get asked() { return this.state !== null && askedSeat(this.state.table) === this.state.you; }
}

async function until(done, what, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(5)) if (await done()) return;
  throw new Error(`не дождались: ${what}`);
}

try {
  await until(() => fetch(`http://${HOST}/`).then((r) => r.ok, () => false), 'сервер', 60_000);
  const page = await (await fetch(`http://${HOST}/`)).text();
  assert.match(page, /<title>Отдел убытия<\/title>/, 'страница — с того же адреса');
  const script = /src="(\/assets\/[^"]+\.js)"/.exec(page)[1];
  assert.match((await fetch(`http://${HOST}${script}`)).headers.get('content-type'), /javascript/);
  assert.equal((await fetch(`http://${HOST}/net-takogo`)).status, 404);

  const created = await (await fetch(`http://${HOST}${ROOMS_PATH}?v=${PROTOCOL_VERSION}`, { method: 'POST' })).json();
  const host = new Phone(created.code, created.key), guest = new Phone(created.code);
  await host.join('Хозяин');
  await guest.join('Гость');
  host.socket.send(PING);
  await until(() => host.pongs, 'ответ на признак жизни');
  host.say({ type: 'setup', players: 4 });
  host.say({ type: 'start' });
  await until(() => host.game && guest.game, 'начало партии');

  let moves = 0;
  while (!host.game.result) {
    await until(() => host.asked || guest.asked || host.game.result, 'чей-то вопрос');
    if (host.game.result) break;
    const phone = host.asked ? host : guest, { n } = phone.state;
    if (++moves === 15) {
      // Обрыв посреди вопроса: вернулся по ключу — вопрос ждёт.
      const { game } = phone;
      phone.socket.close();
      await until(() => phone.closed !== null, 'обрыв');
      Object.assign(phone, { game: null, state: null, hall: null });
      await phone.join('Вернулся');
      await until(() => phone.state, 'партия после возврата');
      assert.deepEqual(phone.game, game);
      assert.equal(phone.state.n, n);
    }
    const move = phone.state.table.pay ? { kind: 'pay', pay: true } : advise(phone.game, new Set()).move;
    phone.say({ type: 'move', n, move });
    if (moves % 10 === 0) phone.say({ type: 'move', n, move }); // повтор — не второй ход
    await until(() => phone.state.n > n, `ответ на ход ${JSON.stringify(move)}: ${phone.errors.at(-1)}`);
  }
  await until(() => guest.game.result && host.hall.stage === 'over', 'отчёт у обоих');
  assert.deepEqual(guest.game.log, host.game.log);

  const lost = new WebSocket(`ws://${HOST}${ROOMS_PATH}/ABCDEFGHJK`);
  const code = await new Promise((done) => { lost.onclose = (e) => done(e.code); });
  assert.equal(code, 4004);
  console.log(`Комната работает: партия вчетвером, двое людей, ${moves} ответов, победило место ${host.game.result.winner}`);
} catch (error) {
  console.error(log.split('\n').slice(-40).join('\n'));
  console.error(error);
  process.exitCode = 1;
} finally {
  stop();
  await new Promise((done) => { if (server.exitCode !== null || server.signalCode) done(); else server.once('exit', done); setTimeout(done, 5000); });
  fs.rmSync(state, { recursive: true, force: true });
  process.exit();
}
