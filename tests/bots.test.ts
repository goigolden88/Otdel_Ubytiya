// Боты: короткая сверка с расчётом (полная — npm run bots) и что они видят.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOTS, type BotStyle } from '../src/data/bots.ts';
import { HABIT_IDS } from '../src/data/habits.ts';
import type { Players } from '../src/data/tables.ts';
import { botMove } from '../src/rules/bots.ts';
import { act, newGame, type Setup } from '../src/rules/game.ts';
import { whyNot } from '../src/rules/moves.ts';
import type { Game } from '../src/rules/types.ts';
import { compareWins, ETALON, isFourWays, playBots, playSeries } from '../tools/series.ts';
import { lay, LOOSE, paper } from './table.ts';

const STYLES = Object.keys(BOTS) as BotStyle[];

test('доли побед — как в эталоне: «четыре пути» и стол вдвоём, до 5 пунктов', () => {
  const duel = ETALON.tables.find((t) => t.bots.join() === 'paper,faker')!;
  for (const table of [ETALON.tables.find(isFourWays)!, duel]) {
    for (const row of compareWins(playSeries(table.bots, 1000), table, 5)) {
      assert.ok(row.ok, `${table.bots.join()}: ${row.what} ${row.ours.toFixed(1)} против ${row.etalon.toFixed(1)}`);
    }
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
  for (const g of questions({})) for (const style of STYLES) assert.equal(whyNot(g, botMove(g, style)), null);
});

test('бот не смотрит чужой план, а при скрытых папках (У-03) — и чужую стопку', () => {
  for (const foldersVisible of [true, false]) {
    for (const g of questions({ options: { foldersVisible } })) {
      const other: Game = { ...g, deck: g.deck.toReversed(), districts: g.districts.map((d, seat) => (seat === g.ask!.seat ? d : {
        ...d,
        plan: d.plan && HABIT_IDS[(HABIT_IDS.indexOf(d.plan) + 1) % HABIT_IDS.length]!,
        folders: foldersVisible ? d.folders : (d.folders + 3) % 7,
      })) };
      for (const style of STYLES) assert.deepEqual(botMove(other, style), botMove(g, style));
    }
  }
});

test('когда папки открыты, бот их видит и жалуется на толстую стопку', () => {
  const g = (folders: number, foldersVisible = true) =>
    lay(3, (t) => { t.districts[1]!.folders = folders; t.districts[1]!.seals = 0; }, { options: { foldersVisible } });
  assert.deepEqual(botMove(g(5), 'paper'), { kind: 'complaint', target: 1 });
  assert.equal(botMove(g(0), 'paper').kind, 'end');
  assert.equal(botMove(g(5, false), 'paper').kind, 'end');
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
