// npm run bots — все столы эталона, 4000 партий на стол: доля побед в игре, в
// эталоне и разница. Код 1 — разошлись: искать расхождение правил, а не
// подгонять зерно, допуск или число партий.
// npm run bots -- --dogovor — то же с расписками, против tools/etalon-dogovor.json.
import { BOTS } from '../src/data/bots.ts';
import { compareCounts, compareNotes, compareWins, DOGOVOR, ETALON, isFourWays, playSeries } from './series.ts';

const GAMES = 4000;
const TABLE_POINTS = 3, DUEL_POINTS = 4, COUNT_PERCENT = 10;

const notes = process.argv.includes('--dogovor');
const started = Date.now();
let bad = 0;

function print(rows, name, unit, digits) {
  for (const { what, ours, etalon, diff, ok } of rows) {
    if (!ok) bad++;
    const cells = [ours.toFixed(digits), etalon.toFixed(digits), `${diff > 0 ? '+' : ''}${diff.toFixed(unit ? 1 : digits)} ${unit}`];
    console.log(`  ${name(what).padEnd(20)}${cells.map((c) => c.padStart(10)).join('')}${ok ? '' : '  ← разошлись'}`);
  }
}

console.log(`Партий на стол: ${GAMES}${notes ? ', с расписками' : ''}. Столбцы: игра, эталон, разница.`);
for (const table of (notes ? DOGOVOR : ETALON).tables) {
  const series = playSeries(table.bots, GAMES, notes);
  console.log(`\n${table.bots.map((b) => BOTS[b].name).join(', ')} — доля побед, %`);
  print(compareWins(series, table, table.bots.length === 2 ? DUEL_POINTS : TABLE_POINTS), (b) => BOTS[b].name, 'п.', 1);
  const noted = notes ? compareNotes(series, table, COUNT_PERCENT) : { shares: [], plain: [] };
  if (isFourWays(table) || noted.shares.length || noted.plain.length) console.log('  за партию:');
  if (isFourWays(table)) print(compareCounts(series, table, COUNT_PERCENT), (what) => what, '%', 2);
  print(noted.shares, (what) => what, '%', 2);
  print(noted.plain, (what) => what, '', 2);
}
console.log(`\n${bad ? `Разошлись: ${bad}` : 'Сошлось'}. Время ${((Date.now() - started) / 1000).toFixed(0)} с.`);
process.exitCode = bad ? 1 : 0;
