// node tools/intrigue.mjs [партий на стол] — сколько интриги даёт годовой отчёт (У-31): как часто
// лидер счётной дорожки перед отчётом не побеждает и сколько баллов отчёт приносит. Столы — как
// в игре: соседи по жребию (createParty), за человека — смешанный. Код выхода всегда 0: это замер.
import { createParty } from '../src/party.ts';
import { ladderTotal } from '../src/rules/ladder.ts';
import { botMove } from '../src/rules/bots.ts';
import { act } from '../src/rules/game.ts';

const GAMES = Number(process.argv[2] ?? 2000);
// Статьи, которые приходят только после последнего хода (finish в rules/game.ts).
const LATE = ['openCases', 'seals', 'folders', 'contracts'];
const share = (n, of = GAMES) => `${((n / of) * 100).toFixed(0)} %`;

console.log(`Партий на стол: ${GAMES}`);
console.log('игроков | лидер дорожки не победил | …и по видимому (без сейфов) | догадка наугад | отчёт даёт: в среднем, от, до | победителю | сдвиг мест | пешка за 50 | счёт победителя');
for (let players = 2; players <= 6; players++) {
  let upset = 0, hidden = 0, sum = 0, won = 0, over = 0, low = Infinity, high = -Infinity, moved = 0, total = 0;
  for (let seed = 1; seed <= GAMES; seed++) {
    const { game, styles } = createParty(players, seed);
    let g = game;
    while (g.ask) g = act(g, botMove(g, g.ask.seat ? styles[g.ask.seat - 1] : 'mixed'));
    const late = Array(players).fill(0);
    // Записи отчёта — последние в журнале, после последнего хода.
    for (let i = g.log.length - 1; i >= 0; i--) {
      const e = g.log[i];
      // Между баллами отчёта и концом партии — сгоревшие приказы (burnt): баллов в них нет.
      if (e.kind === 'finish' || e.kind === 'burnt') continue;
      if (e.kind !== 'points' || !LATE.includes(e.why)) break;
      late[e.seat] += e.amount;
    }
    const final = g.districts.slice(0, players).map((d) => d.points), track = final.map((p, seat) => p - late[seat]);
    const best = (list) => list.flatMap((p, seat) => (p === Math.max(...list) ? [seat] : []));
    // Поровну на дорожке — лидер угадан, если победил хоть один из них.
    if (!best(track).includes(g.result.winner)) upset++;
    // Всё видимое посчитали в уме: осталась тайна сейфа.
    const { folders } = g.rules.ladders;
    const open = g.districts.slice(0, players).map((d) => d.points - ladderTotal(folders, d.folders + d.safe) + ladderTotal(folders, d.folders));
    if (!best(open).includes(g.result.winner)) hidden++;
    const place = (list, seat) => list.filter((p) => p > list[seat]).length;
    moved += final.filter((_, seat) => place(final, seat) !== place(track, seat)).length / players;
    for (const n of late) { sum += n; low = Math.min(low, n); high = Math.max(high, n); }
    won += late[g.result.winner];
    total += final[g.result.winner];
    if (Math.max(...final) >= 50) over++;
  }
  console.log([players, share(upset), share(hidden), share(GAMES * (1 - 1 / players)), `${(sum / GAMES / players).toFixed(1)}, ${low}, ${high}`, (won / GAMES).toFixed(1), share(moved), share(over), (total / GAMES).toFixed(0)].join(' | '));
}
