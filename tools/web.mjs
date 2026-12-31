// npm run web — вся игра одним файлом dist-web/otdel-ubytiya.html: открывается двойным
// щелчком, без сервера и сети. Обычная сборка из file:// не работает — ссылки
// /assets/… и скрипт отдельным файлом браузер оттуда не грузит. Здесь Vite
// собирает один кусок, а скрипт и стили уходят внутрь HTML.
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { ROOT } from './play.mjs';

const FILE = path.join(ROOT, 'dist-web', 'otdel-ubytiya.html');
const LIMIT_KB = 480;                       // сторож от случайного разбухания, а не цель

function fail(why) {
  console.error(`✗ web: ${why}`);
  process.exit(1);
}

// Файл открывает браузер, и обёртки телефона вокруг него нет: код Capacitor в нём не сработал бы
// ни разу, а весит 11 КБ. Вместо него — ответ «не телефон».
const NO_PHONE = '\0no-phone';
const noPhone = {
  name: 'no-phone',
  enforce: 'pre',
  resolveId: (id) => (id.startsWith('@capacitor/') ? NO_PHONE : null),
  load: (id) => (id === NO_PHONE ? 'export const Capacitor = { isNativePlatform: () => false }, App = {};' : null),
};

const { output } = await build({
  root: ROOT,
  logLevel: 'warn',
  plugins: [noPhone],
  build: {
    write: false,
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    rollupOptions: { output: { codeSplitting: false } },
  },
});

const chunks = output.filter((f) => f.type === 'chunk');
const styles = output.filter((f) => f.type === 'asset' && f.fileName.endsWith('.css'));
const page   = output.find((f) => f.fileName === 'index.html');
const extra  = output.filter((f) => f !== page && !chunks.includes(f) && !styles.includes(f));
if (!page || chunks.length !== 1) fail(`ждали страницу и один скрипт, а скриптов ${chunks.length}`);
if (extra.length) fail(`не вошло в файл: ${extra.map((f) => f.fileName).join(', ')}`);

// «</script» в тексте игры закрыл бы тег раньше времени, «<!--» меняет разбор
// скрипта. \x3C — тот же знак «<» и в строке, и в шаблоне, и в регулярке.
const js  = chunks[0].code.replace(/<(?=\/script|!--)/gi, '\\x3C');
const css = styles.map((f) => f.source).join('\n');
if (/<\/style/i.test(css)) fail('в стилях встретилось </style');

const shell = String(page.source)
  .replace(/\s*<script\b[^>]*\bsrc=[^>]*><\/script>/g, '')
  .replace(/\s*<link\b[^>]*\brel="stylesheet"[^>]*>/g, '');
const outside = shell.match(/\b(?:src|href)=[^\s>]*/) ?? css.match(/url\((?!["']?data:)[^)]*\)|@import[^;]*/);
if (outside) fail(`осталась ссылка наружу: ${outside[0]}`);

// Замена функцией: «$&» и подобное в коде игры — просто знаки.
const html = shell.replace('</head>', () => `<style>${css}</style>\n<script type="module">${js}</script>\n</head>`);

const size = Math.round(Buffer.byteLength(html) / 1024);
if (size > LIMIT_KB) fail(`файл — ${size} КБ, а должен быть не больше ${LIMIT_KB}`);

fs.mkdirSync(path.dirname(FILE), { recursive: true });
fs.writeFileSync(FILE, html);
console.log(`✓ web: ${path.relative(ROOT, FILE)}, ${size} КБ`);
