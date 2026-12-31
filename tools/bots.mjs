// npm run bots — все столы обоих эталонов, 4000 партий на стол: сперва игра без приказов, потом с
// ними (npm run bots -- --karty — только вторая). Доля побед в игре, в эталоне и разница; где
// расписок хватает — ещё расписки, исполненные и иски, а вдвоём — что их почти нет; с приказами —
// сколько взято, сыграно каждого и сгорело. Код 1 — разошлись: искать расхождение правил, а не
// подгонять зерно, допуск или число партий. Число в конце — проба: столько партий на стол.
import { BOTS } from '../src/data/bots.ts';
import { ORDERS } from '../src/data/orders.ts';
import { compareCounts, compareNotes, compareOrders, compareWins, ETALON, ETALON_CARDS, isFourWays, playSeries } from './series.ts';

const GAMES = Number(process.argv.slice(2).find((word) => /^\d+$/.test(word)) ?? 4000);
const TABLE_POINTS = 3, DUEL_POINTS = 4, COUNT_PERCENT = 10;
const titles = Object.fromEntries(ORDERS.map(({ kind, title }) => [kind, title]));

const started = Date.now();
const seconds = (from) => ((Date.now() - from) / 1000).toFixed(0);
let bad = 0;

function print(rows, name, unit, digits) {
  for (const { what, ours, etalon, diff, ok } of rows) {
    if (!ok) bad++;
    const cells = [ours.toFixed(digits), etalon.toFixed(digits), `${diff > 0 ? '+' : ''}${diff.toFixed(unit ? 1 : digits)} ${unit}`];
    console.log(`  ${name(what).padEnd(20)}${cells.map((c) => c.padStart(10)).join('')}${ok ? '' : '  ← разошлись'}`);
  }
}

function compareAll(title, etalon, cards) {
  const from = Date.now();
  console.log(`\n══ ${title}`);
  for (const table of etalon.tables) {
    const series = playSeries(table.bots, GAMES, cards), same = (what) => what;
    console.log(`\n${table.bots.map((b) => BOTS[b].name).join(', ')} — доля побед, %`);
    print(compareWins(series, table, table.bots.length === 2 ? DUEL_POINTS : TABLE_POINTS), (b) => BOTS[b].name, 'п.', 1);
    const noted = compareNotes(series, table, COUNT_PERCENT);
    if (cards || isFourWays(table) || noted.shares.length || noted.plain.length) console.log('  за партию:');
    if (isFourWays(table)) print(compareCounts(series, table, COUNT_PERCENT), same, '%', 2);
    print(noted.shares, same, '%', 2);
    print(noted.plain, same, '', 2);
    if (!cards) continue;
    const { shares, plain } = compareOrders(series, table, COUNT_PERCENT), order = (what) => titles[what] ?? `приказов ${what}`;
    print(shares, order, '%', 2);
    print(plain, order, '', 2);
    console.log(`  вслепую — ${(100 * series.orders.blind).toFixed(0)} % взятых, в эталоне ${(100 * table.orders.blind).toFixed(0)} %`);
  }
  console.log(`\n${title}: ${seconds(from)} с.`);
}

console.log(`Партий на стол: ${GAMES}. Столбцы: игра, эталон, разница.`);
if (!process.argv.includes('--karty')) compareAll('Без приказов', ETALON, false);
compareAll('С приказами', ETALON_CARDS, true);
console.log(`\n${bad ? `Разошлись: ${bad}` : 'Сошлось'}. Время ${seconds(started)} с.`);
process.exitCode = bad ? 1 : 0;
