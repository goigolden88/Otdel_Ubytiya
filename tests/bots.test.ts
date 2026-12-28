// Боты: короткая сверка с расчётом (полная — npm run bots) и что они видят.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOTS, type BotStyle, type Word } from '../src/data/bots.ts';
import { HABIT_IDS } from '../src/data/habits.ts';
import type { Players } from '../src/data/tables.ts';
import { botMove } from '../src/rules/bots.ts';
import { act, newGame, type Setup } from '../src/rules/game.ts';
import { legalMoves, whyNot } from '../src/rules/moves.ts';
import { safeView, visibleLog } from '../src/rules/view.ts';
import type { Game, Move } from '../src/rules/types.ts';
import { compareNotes, compareWins, DOGOVOR, ETALON, isFourWays, playBots, playSeries } from '../tools/series.ts';
import { lay, LOOSE, paper } from './table.ts';

const STYLES = Object.keys(BOTS) as BotStyle[];
const WORDS: readonly Word[] = ['honest', 'never', 'gain'];

test('доли побед — как в эталоне: «четыре пути» и стол вдвоём, до 5 пунктов', () => {
  const duel = ETALON.tables.find((t) => t.bots.join() === 'paper,faker')!;
  for (const table of [ETALON.tables.find(isFourWays)!, duel]) {
    for (const row of compareWins(playSeries(table.bots, 1000), table, 5)) {
      assert.ok(row.ok, `${table.bots.join()}: ${row.what} ${row.ours.toFixed(1)} против ${row.etalon.toFixed(1)}`);
    }
  }
});

test('с расписками — как в эталоне этапа 2: доли до 5 пунктов, расписки и иски — как в полной сверке', () => {
  for (const bots of ['paper,risk,trade,faker', 'mixed,mixed,mixed,mixed', 'mixed,mixed']) {
    const table = DOGOVOR.tables.find((t) => t.bots.join() === bots)!, series = playSeries(table.bots, 1000, true);
    const { shares, plain } = compareNotes(series, table, 10);
    assert.ok(plain.length);
    for (const row of [...compareWins(series, table, 5), ...shares, ...plain]) assert.ok(row.ok, `${bots}: ${row.what} ${row.ours.toFixed(2)} против ${row.etalon.toFixed(2)}`);
  }
});

test('одно зерно — одна партия ботов', () => {
  assert.deepEqual(playBots(['mixed', 'novice', 'trade'], 5), playBots(['mixed', 'novice', 'trade'], 5));
});

// Партии семи стилей по очереди; на каждом вопросе — что ответил бы каждый стиль.
function* questions(setup: Partial<Setup>): Generator<Game> {
  for (const players of [2, 3, 4, 5, 6] as Players[]) {
    for (let seed = 0; seed < 4; seed++) {
      let g = newGame({ players, seed, ...setup });
      while (g.ask) {
        yield g;
        g = act(g, botMove(g, STYLES[(g.ask.seat + seed) % STYLES.length]!));
      }
    }
  }
}

test('каждый стиль на любой вопрос отвечает допустимым ходом', () => {
  for (const setup of [{}, { options: { notes: true } }]) {
    for (const g of questions(setup)) for (const style of STYLES) for (const word of WORDS) assert.equal(whyNot(g, botMove(g, style, word)), null);
  }
});

test('бот не смотрит чужой план, колоду и сколько папок в чужом сейфе', () => {
  let shut = 0;
  for (const g of questions({})) {
    const other: Game = { ...g, deck: g.deck.slice().reverse(), districts: g.districts.map((d, seat) => (seat === g.ask!.seat ? d : {
      ...d,
      plan: d.plan && HABIT_IDS[(HABIT_IDS.indexOf(d.plan) + 1) % HABIT_IDS.length]!,
      safe: d.doors && (d.safe + 1) % 4,
    })) };
    if (g.districts.some((d, seat) => seat !== g.ask!.seat && d.doors)) shut++;
    for (const style of STYLES) assert.deepEqual(botMove(other, style), botMove(g, style));
  }
  assert.ok(shut > 100, `чужую дверь закрывали только в ${shut} вопросах`);
});

test('бот жалуется на толстый отчёт и на часто закрытую дверь, а не на пустое место', () => {
  const g = (rival: Partial<Game['districts'][number]>) => lay(3, (t) => {
    t.quarter = 5;
    Object.assign(t.districts[1]!, { seals: 0, ...rival });
  });
  assert.deepEqual(botMove(g({ folders: 5 }), 'paper'), { kind: 'complaint', target: 1, safe: false });
  assert.deepEqual(botMove(g({ doors: 3 }), 'paper'), { kind: 'complaint', target: 1, safe: true });
  assert.equal(botMove(g({}), 'paper').kind, 'end');
});

test('бот-хозяин принимает всегда, но за толстое дело и четвёртый договор просит печать', () => {
  const answer = (id: number, change: (g: Game) => void = () => {}) => {
    const g = act(lay(3, (t) => {
      t.zones[0] = [paper(1, 1), paper(3, 3)];
      t.districts[1]!.bans = [...LOOSE];
      change(t);
    }), { kind: 'move', case: id, to: 1 });
    const move = botMove(g, 'paper');
    return move.kind === 'consent' && move.answer;
  };
  assert.equal(answer(1), 'accept');
  assert.equal(answer(3), 'fee');
  assert.equal(answer(1, (g) => { g.districts[0]!.contracts = 3; }), 'fee');
  assert.equal(answer(3, (g) => { g.districts[0]!.seals = 0; }), 'refuse');
});

// Простые тактики, которые независимая проверка находила сильнее всех. Против одних
// смешанных ботов каждая берёт не больше 30 % — и вчетвером, и вшестером.
type Trick = (g: Game, moves: Move[]) => Move;
const hide = (moves: Move[]) => moves.find((m) => m.kind === 'door' && m.folder);
const report = (moves: Move[]) => moves.find((m) => m.kind === 'folder');
const TRICKS: Record<string, Trick> = {
  'приписчик, который всегда кладёт папку': (g, moves) => {
    const move = botMove(g, 'faker');
    return move.kind === 'door' ? hide(moves) ?? move : move;
  },
  'две папки в отчёт, три в сейф, дальше в отчёт': (g, moves) => {
    const paper = botMove(g, 'paper');
    if (paper.kind === 'sign' && g.turn!.actions > 1) return paper;
    return (g.districts[g.turn!.seat]!.folders < 2 ? report(moves) : hide(moves)) ?? report(moves) ?? paper;
  },
  'бумага и кляуза на толстый отчёт': (g, moves) => moves.find((m) => m.kind === 'complaint' && !m.safe && g.districts[m.target]!.folders >= 3)
    ?? botMove(g, 'paper'),
};

test('простая тактика не обыгрывает смешанных ботов', () => {
  const games = 1200;
  for (const [name, trick] of Object.entries(TRICKS)) {
    for (const players of [4, 6] as Players[]) {
      let wins = 0;
      for (let seed = 0; seed < games; seed++) {
        let g = newGame({ players, seed });
        const hero = seed % players;
        while (g.ask) g = act(g, g.ask.seat === hero && g.ask.kind === 'turn' ? trick(g, legalMoves(g)) : botMove(g, 'mixed'));
        if (g.result!.winner === hero) wins++;
      }
      assert.ok(wins / games <= 0.3, `${name}, за столом ${players}: ${(100 * wins / games).toFixed(1)} %`);
    }
  }
});

// Лучшее, что можно вывести из открытого: дверь хозяин закрыл, на месте ли папка — не видно.
// Догадка соперника — самое частое число папок при стольких закрытых дверях.
test('число папок в чужом сейфе по видимому журналу не вычислить чаще чем в половине случаев', () => {
  const styles: BotStyle[] = ['paper', 'faker', 'mixed', 'trade', 'risk', 'faker'];
  const seen = new Map<number, number[]>();
  for (let seed = 0; seed < 400; seed++) {
    const players = 3 + seed % 4;
    let g = newGame({ players: players as Players, seed });
    while (g.ask) {
      g = act(g, botMove(g, styles[(g.ask.seat + seed) % 6]!));
      if (g.ask?.kind !== 'turn' || g.log.at(-1)!.kind !== 'turn') continue;
      const me = g.ask.seat, log = visibleLog(g, me);
      for (let rival = 0; rival < players; rival++) {
        if (rival === me) continue;
        // Двери по журналу — те же, что показывает стол: больше в журнале о сейфе ничего нет.
        const doors = log.reduce((n, e) => (!('seat' in e) || e.seat !== rival ? n
          : e.kind === 'safeOpened' ? 0 : e.kind === 'door' ? n + 1 : n), 0);
        assert.deepEqual(safeView(g, me, rival), { doors, folders: null });
        if (!doors) continue;
        const counts = seen.get(doors) ?? [0, 0, 0, 0];
        counts[g.districts[rival]!.safe]!++;
        seen.set(doors, counts);
      }
    }
  }
  const rows = [...seen.values()], sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const all = sum(rows.map(sum)), guessed = sum(rows.map((r) => Math.max(...r)));
  assert.ok(all > 3000, `закрытых дверей мало: ${all}`);
  assert.ok(guessed / all < 0.55, `угадано ${(100 * guessed / all).toFixed(1)} %`);
});
