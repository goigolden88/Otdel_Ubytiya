import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vite';

const root = new URL('.', import.meta.url);
const pkg  = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8'));

// Короткий коммит сборки: в CI — из окружения, локально — из git.
function commit() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try {
    return execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'локальная';
  }
}

export default defineConfig({
  // Старый Android: системный браузер с 2020 года (Chrome 80). Новый синтаксис Vite
  // переведёт сам, новые функции — нет: их ловит проверка типов, lib в tsconfig.json.
  build: { target: 'chrome80' },
  // Комнаты у себя: npm run server:local поднимает сервер на 8787, а npm run dev пересылает ему /api/.
  server: { proxy: { '/api': { target: 'http://127.0.0.1:8787', ws: true } } },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_COMMIT__:  JSON.stringify(commit()),
    // Номер запуска Actions — он же versionCode APK; у локальной сборки номера нет.
    __APP_BUILD__:   JSON.stringify(process.env.GITHUB_RUN_NUMBER ?? ''),
  },
});
