// wrangler dev на своём порту и со своим временным хранилищем: общая часть прогонов комнаты. Игра должна
// быть собрана. Порт — ROOM_PORT.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const START_MS = 60_000;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export async function startRooms(port = Number(process.env.ROOM_PORT ?? 8797)) {
  const host = `127.0.0.1:${port}`, state = fs.mkdtempSync(path.join(os.tmpdir(), 'komnata-'));
  const server = spawn(process.execPath, [
    path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--config', path.join(ROOT, 'server/wrangler.toml'),
    '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(port + 1000), '--persist-to', state, '--show-interactive-dev-session=false',
  ], { cwd: ROOT, detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '', over = false;
  for (const pipe of [server.stdout, server.stderr]) pipe.on('data', (chunk) => { log += chunk; });
  const gone = new Promise((done) => { server.once('exit', () => { over = true; done(); }); });
  const kill = () => {
    try { process.kill(-server.pid, 'SIGTERM'); } catch { /* уже остановлен */ }
  };
  process.once('exit', kill);
  const rooms = {
    host, url: `http://${host}/`, log: () => log.split('\n').filter((line) => !/GET |cdn-cgi|curl|explorer/i.test(line)).slice(-12).join('\n'),
    async close() {
      kill();
      await Promise.race([gone, sleep(5000)]);
      fs.rmSync(state, { recursive: true, force: true });
    },
  };
  for (const end = Date.now() + START_MS; Date.now() < end && !over; await sleep(50)) {
    if (await fetch(rooms.url).then((r) => r.ok, () => false)) return rooms;
  }
  const said = rooms.log();
  await rooms.close();
  throw new Error(`сервер комнат не поднялся\n${said}`);
}
