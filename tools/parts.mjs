// Части прогона в браузере, по порядку: весь прогон — они же подряд. Здесь только имена; что в
// каждой — в smoke.mjs. `node tools/parts.mjs` печатает список одной строкой — по ней GitHub
// узнаёт, что запускать, ещё до установки зависимостей.
export const PARTS = ['dogovor', 'pole', 'prikazy', 'sosedi', 'sovet', 'web', 'komnata'];

if (/[\\/]parts\.mjs$/.test(process.argv[1] ?? '')) console.log(JSON.stringify(PARTS));
