// Долг по расписке на экране: где он виден, что спросят в конце хода и чем кончится иск.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adviceMemory } from '../src/advice.ts';
import { BOTS, type BotStyle } from '../src/data/bots.ts';
import type { Habit } from '../src/data/habits.ts';
import { PENALTIES, type PenaltyKind } from '../src/data/penalty.ts';
import { CHIEFS, type Players } from '../src/data/tables.ts';
import { ME, restoreParty, type Party } from '../src/party.ts';
import { act, type Setup } from '../src/rules/game.ts';
import { whyNot } from '../src/rules/moves.ts';
import type { Game, Move } from '../src/rules/types.ts';
import { account, ORDER } from '../src/ui/accounts.ts';
import { debtors, debtWords, endQuestion, frozenTill, FROZEN, payable, penaltyOf, promised, suitWords, vetoReason } from '../src/ui/debt.ts';
import { gameScreen, newView, SUIT_READ, type FieldDoes } from '../src/ui/game.ts';
import { total } from '../src/ui/outcome.ts';
import { protocol } from '../src/ui/protocol.ts';
import { signed } from '../src/ui/words.ts';
import { playBots } from '../tools/series.ts';
import { installClock, installDom, show } from './dom.ts';
import { added, END, lay, LOOSE, paper, play } from './table.ts';

installDom();
const HOST = 1, SOVA = 2;
const NOISY: [Habit, Habit] = ['whistle', 'stock'];
type Change = (g: Game) => void;
const NONE: Change = () => {};
// Из колоды выйдет только эта карта, а номера у всех прежние: по ним экран берёт слова.
const card = (wanted: PenaltyKind): Partial<Setup> => ({ options: { notes: true }, penalty: PENALTIES.map(({ kind }) => ({ kind, count: Number(kind === wanted) })) });
const seat = (g: Game, i: number) => g.districts[i]!;
const pay = (id = 10): Move => ({ kind: 'repay', case: id });
const SIGN: Move = { kind: 'sign', case: 1 };

// Мой ход второго квартала со сроком в нём: у Крота — дело № 10, у меня — толстое № 1.
// given — сколько действий досталось на ход.
function due(change: Change = NONE, { setup = card('bonus'), given = 3, players = 3 as Players } = {}): Game {
  return lay(players, (g) => {
    g.quarter = 2;
    g.log.push({ kind: 'quarter', quarter: 2, first: ME }, { kind: 'turn', seat: ME, actions: given });
    g.turn!.actions = given;
    Object.assign(seat(g, ME), { open: [paper(1, 3)], owes: { to: HOST, quarter: 2 } });
    Object.assign(seat(g, HOST), { bans: [...LOOSE], open: [paper(10, 2, 0, NOISY)] });
    change(g);
  }, setup);
}
const inLast = (g: Game): void => {
  g.quarter = g.rules.quarters;
  seat(g, ME).owes!.quarter = g.quarter;
};

// Прошла секунда: быстрое второе касание экран не слушает.
let ahead = 0;
const clock = Date.now.bind(Date);
Date.now = () => clock() + ahead;
const later = () => { ahead += 1000; };

function field(game: Game, more: Partial<Party> = {}, memory = adviceMemory()) {
  const party: Party = { game, styles: Array.from({ length: game.players - 1 }, (): BotStyle => 'paper'), read: game.quarter, ...more };
  const does: FieldDoes = { moved() {}, title() {}, protocol() {}, rules() {}, report() {}, ask() {}, answered() {} };
  const page = show(gameScreen(party, does, null, { ...newView(), paused: false }, memory));
  later();
  const end = () => { page.press('endTurn'); later(); };
  return { ...page, party, end };
}
const same = (g: Game) => protocol(g).flatMap((b) => b.lines).join('\n');

// ── Где виден долг ──

test('листок: мой — у кредитора, его — у меня; чужие долги и погашенные — нигде', () => {
  const g = due((t) => { seat(t, SOVA).owes = { to: ME, quarter: 2 }; });
  assert.deepEqual([debtors(g, ME), debtors(g, HOST), debtors(g, SOVA)], [[SOVA], [ME], []]);
  const page = field(g);
  assert.ok(page.has(`slip-${HOST}-${ME}`) && page.has(`slip-${ME}-${SOVA}`));
  assert.deepEqual(debtors(due((t) => { seat(t, ME).owes = null; seat(t, SOVA).owes = { to: HOST, quarter: 2 }; }), HOST), []);
  assert.ok(!field(act(g, pay())).has(`slip-${HOST}-${ME}`), 'погашена');
  const sued = act(g, END);
  assert.ok(!field(sued).has(`slip-${HOST}-${ME}`), 'по иску');
});

test('срок на листе кредитора: этот ход или следующий; у должницы — «Должна вам подпись»', () => {
  assert.equal(debtWords(due(), HOST), 'Вы должны подпись, до конца этого хода');
  assert.equal(debtWords(due(), SOVA), null);
  const next = 'Вы должны подпись, до конца следующего хода';
  assert.equal(debtWords(due((t) => { seat(t, ME).owes!.quarter = 3; }), HOST), next, 'дана в этот же ход');
  assert.equal(debtWords(act(due((t) => { seat(t, ME).owes!.quarter = 3; }), END), HOST), next, 'ходят соседи');
  assert.equal(debtWords(due(NONE, { given: 0 }), HOST), next, 'действий не досталось');

  const page = field(due((t) => { seat(t, SOVA).owes = { to: ME, quarter: 2 }; }));
  page.press(`place-d${HOST}`);
  assert.match(page.text('panel'), /Вы должны подпись, до конца этого хода/);
  page.press(`place-d${SOVA}`);
  assert.match(page.text('panel'), /Должна вам подпись/);
});

test('кому должен я: лист зовёт к делам «его» или «её» — по начальнику участка', () => {
  const theirs = { Лиса: 'её', Крот: 'его', Сова: 'её', Выдра: 'её', Цапля: 'её', Хомяк: 'его' };
  for (const [face, name] of CHIEFS.entries()) {
    const page = field({ ...due(), faces: [(face + 5) % 6, face, (face + 1) % 6] });
    page.press(`place-d${HOST}`);
    assert.ok(page.text('panel').includes(`Коснитесь ${theirs[name]} дела —`), `${name}: ${page.text('panel')}`);
  }
});

test('строка хода говорит о долге, пока он есть; погасил — прежняя', () => {
  const page = field(due());
  assert.equal(page.text('turnLine'), 'Должны подпись: Крот. Действий: 3');
  page.press(`place-d${HOST}`);
  page.press('piece-10');
  page.press('piece-10');
  assert.equal(page.text('turnLine'), 'Подпись по расписке поставлена. Действий: 2');
});

test('клеймо: оттиск на участке и слова на листе — у меня и у соседа', () => {
  const page = field(due((t) => { seat(t, ME).owes = null; seat(t, ME).branded = seat(t, SOVA).branded = true; }));
  assert.equal(page.html().match(/<g brand/g)?.length, 2);
  for (const at of [ME, SOVA]) {
    page.press(`place-d${at}`);
    assert.match(page.text('panel'), /Клеймо: расписок не берут, за переселение просят печать/);
  }
});

// ── Подпись по расписке ──

test('касание: зверь кредитора, ещё раз — подпись; жетоном и кнопкой листа — то же', () => {
  const g = due(), wanted = act(g, pay());
  for (const last of ['piece-10', 'go-repay-10', 'repay-10']) {
    const page = field(g);
    page.press('piece-10');
    assert.equal(page.party.game, g, 'первое касание ничего не тратит');
    assert.match(page.html(), /подпись по расписке/);
    page.press(last);
    assert.deepEqual(page.party.game, wanted, last);
  }
});

test('у кредитора больше двух дел: касание открывает участок, дальше берут зверя; спрятанный — с вкладки', () => {
  const g = due((t) => { seat(t, HOST).open = Array.from({ length: 6 }, (_, i) => paper(10 + i, 2, 0, NOISY)); });
  const page = field(g);
  assert.ok(!page.has('piece-10'), 'на закрытом участке зверь мельче пальца');
  page.press(`place-d${HOST}`);
  assert.ok(page.has('piece-10') && page.has('piece-12') && !page.has('piece-15'));
  page.press('tab-15');
  assert.ok(page.has('piece-15'), 'выбранный виден на карте');
  page.press('go-repay-15');
  assert.deepEqual(page.party.game, act(g, pay(15)));
});

test('подпись закрыла дело: зверь и баллы — его, у меня ни «убыл», ни «план выполнен»', () => {
  const g = due((t) => {
    seat(t, HOST).open = [paper(10, 1, 0, NOISY)];
    Object.assign(seat(t, HOST), { plan: 'stock', planDone: 1 });
    Object.assign(seat(t, ME), { plan: 'stock', planDone: 1 });
  });
  const page = field(g);
  page.press('piece-10');
  page.press('piece-10');
  const { game } = page.party, gain = seat(game, HOST).points;
  assert.deepEqual([seat(game, ME).points, seat(game, ME).departed, seat(game, HOST).departed], [0, 0, 1]);
  assert.ok(gain > 1);
  assert.equal(page.text('turnLine'), `Подпись по расписке поставлена. Дело закрыто: Крот ${signed(gain)}. Действий: 2`);
  assert.doesNotMatch(page.text('panel') + page.text('turnLine'), /убыл гр|план выполнен/i);
});

test('последнее действие обещано: сказано на листе, а своя подпись не спрятана и не закрыта', () => {
  const g = due(NONE, { given: 1 }), words = 'Последнее действие: вы обещали его соседу';
  assert.equal(promised(g), words);
  for (const free of [due(), act(g, pay()), due((t) => { seat(t, ME).owes!.quarter = 3; }, { given: 1 }), due((t) => { seat(t, HOST).open = []; }, { given: 1 })]) assert.equal(promised(free), null);
  const page = field(g);
  page.press('piece-1');
  assert.ok(page.text('panel').includes(words) && page.can('sign-1') && page.has('go-sign-1'));
  page.press('piece-1');
  assert.deepEqual(page.party.game, act(g, SIGN));
});

test('долга нет — на чужом участке подписывать нечего: ни зверей под пальцем, ни кнопок', () => {
  const page = field(due((t) => { seat(t, ME).owes = null; }));
  assert.ok(!page.has('piece-10'));
  page.press(`place-d${HOST}`);
  page.press('tab-10');
  assert.ok(!page.has('repay-10') && !page.has('go-repay-10'));
  // …как и у другого соседа, пока должен этому.
  const other = field(due((t) => { seat(t, SOVA).open = [paper(20, 1)]; }));
  other.press(`place-d${SOVA}`);
  other.press('tab-20');
  assert.ok(!other.has('repay-20') && !other.has('piece-20'));
  assert.equal(payable(due(NONE, { given: 0 })), null);
});

// ── Долг за «Командировку» — тот же, что за расписку ──

// Сосед подписал моё дело в первом квартале, дальше все заканчивали ход: срок — в этом моём ходу.
function lent(setup: PenaltyKind = 'bonus'): Game {
  let g = lay(3, (t) => {
    Object.assign(seat(t, ME), { open: [paper(1, 3)], hand: [{ order: 'trip', open: true }] });
    Object.assign(seat(t, HOST), { bans: [...LOOSE], open: [paper(10, 3, 0, NOISY)] });
  }, { ...card(setup), options: { notes: true, cards: true } });
  g = play(g, { kind: 'play', order: 'trip', case: 1, to: HOST }, { kind: 'consent', answer: 'accept' });
  assert.equal(debtWords(g, HOST), 'Вы должны подпись, до конца следующего хода');
  assert.equal(endQuestion(g), null, 'в тот же ход не спрашивают');
  while (g.quarter < 2 || g.ask!.kind !== 'turn' || g.ask!.seat !== ME) g = act(g, g.ask!.kind === 'take' ? { kind: 'take', place: 0 } : END);
  return g;
}

test('«Командировка»: листок, строка, вопрос в конце хода — как у расписки; подпись гасит долг', () => {
  const g = lent(), page = field(g);
  assert.ok(page.has(`slip-${HOST}-${ME}`));
  assert.match(page.text('turnLine'), /^Должны подпись: Крот/);
  page.end();
  assert.equal(page.text('turnLine'), 'Крот ждёт подпись. Не поставите: −3, клеймо и «Взыскание»');
  page.press('keepWorking');
  assert.match(page.text('panel'), /Вы должны подпись, до конца этого хода/);
  page.press('piece-10');
  page.press('piece-10');
  assert.equal(seat(page.party.game, ME).owes, null);
  assert.deepEqual(page.party.game.log.at(-1), { kind: 'repaid', seat: ME, to: HOST, case: 10, signs: 1 });
  assert.ok(!page.has(`slip-${HOST}-${ME}`));
});

test('«Командировка»: подписи нет — прежний иск и «Взыскание»; советчик ведёт к подписи и не зовёт её переселением', () => {
  const g = lent('freeze'), page = field(g);
  page.end();
  page.press('endAnyway');
  assert.match(page.text('window'), /^ВзысканиеВы обещали подпись и не поставили: Крот подаёт иск/);
  assert.equal(page.text('windowTotal'), signed(seat(page.party.game, ME).points - seat(g, ME).points));
  assert.ok(seat(page.party.game, ME).branded);

  const memory = adviceMemory();
  memory.choose(true);
  const said = field(g, {}, memory).text('advice');
  assert.match(said, /Подпишите по расписке/);
  assert.match(said, /Обещано за «Командировку»/);
  memory.choose(false);
});

// ── Конец хода ──

test('вопрос: цена обмана словами; «Поставлю» открывает кредитора, «Не поставлю» — иск', () => {
  assert.deepEqual(endQuestion(due()), { to: HOST, words: 'Крот ждёт подпись. Не поставите: −3, клеймо и «Взыскание»', choice: true });
  assert.equal(endQuestion(due(inLast))!.words, 'Крот ждёт подпись. Не поставите: −4');
  const page = field(due()), was = page.party.game;
  page.end();
  assert.deepEqual([page.text('endAnyway'), page.text('keepWorking')], ['Не поставлю', 'Поставлю']);
  page.press('keepWorking');
  assert.equal(page.party.game, was);
  assert.match(page.text('panel'), /^Овраг.*Вы должны подпись/s);
  page.end();
  page.press('endAnyway');
  assert.ok(added(was, page.party.game).some((e) => e.kind === 'sued' && e.seat === ME));
});

test('обмануть случайно нельзя: второе быстрое нажатие на вопрос не отвечает', () => {
  const page = field(due()), was = page.party.game;
  page.press('endTurn');
  page.press('endAnyway');
  assert.equal(page.party.game, was);
  later();
  page.press('endAnyway');
  assert.notEqual(page.party.game, was);
});

test('спрашивают и без своих дел, и под вето «одна подпись»; вопрос один', () => {
  const empty = due((t) => { seat(t, ME).open = []; });
  const vetoed = act(due((t) => { seat(t, ME).veto = { sign: 2 }; }), SIGN);
  assert.ok(whyNot(vetoed, SIGN));
  for (const g of [empty, vetoed, due()]) {
    const page = field(g);
    page.end();
    assert.match(page.text('turnLine'), /^Крот ждёт подпись/);
    page.press('endAnyway');
    assert.notEqual(page.party.game, g, 'спросили второй раз');
  }
});

test('действия потрачены — одна кнопка; не досталось ни одного — срок переносится, иска нет', () => {
  const spent = play(due(), SIGN, SIGN, { ...SIGN });
  assert.deepEqual(endQuestion(spent), { to: HOST, words: 'Действия кончились: обещанной подписи не будет', choice: false });
  const idle = due(NONE, { given: 0 });
  assert.deepEqual(endQuestion(idle), { to: HOST, words: 'Срок переносится на следующий ход', choice: false });
  assert.equal(endQuestion(due(inLast, { given: 0 })), null, 'в последнем квартале переносить некуда: гаснет сама');
  for (const [g, sued] of [[spent, true], [idle, false]] as const) {
    const page = field(g);
    page.end();
    assert.ok(!page.has('keepWorking'));
    assert.equal(page.text('endAnyway'), 'Закончить');
    page.press('endAnyway');
    assert.equal(page.party.game.log.some((e) => e.kind === 'sued'), sued);
  }
});

test('срок впереди — вопроса о долге нет; подписывать нечего — ход кончается сразу, и протокол говорит почему', () => {
  assert.equal(endQuestion(due((t) => { seat(t, ME).owes!.quarter = 3; })), null);
  assert.equal(endQuestion(due((t) => { seat(t, ME).owes = null; })), null);
  const g = due((t) => { seat(t, HOST).open = []; seat(t, ME).open = []; });
  assert.equal(endQuestion(g), null);
  const page = field(g);
  page.end();
  assert.ok(!page.has('endAnyway') && page.party.game !== g);
  assert.match(same(page.party.game), /расписка погашена: подписывать нечего/);
});

// ── Иск ──

test('обманул я: окно «Взыскание» — карта, слагаемые равны изменению счёта, что ещё отняли', () => {
  const cases: [PenaltyKind, Change, number, RegExp][] = [
    ['bonus', NONE, -4, /Премия перечислена потерпевшему.*Крот: \+2 балла/s],
    ['seal', NONE, -3, /Объяснительная.*Печатей −1.*Крот: \+1 балл/s],
    ['seal', (t) => { seat(t, ME).seals = 0; }, -4, /Объяснительная.*Крот: \+1 балл/s],
    ['freeze', NONE, -3, /Выездные заморожены.*Ни выездов, ни сборов — до конца квартала 3/s],
    // Вымпел за тот же ход: он — тоже слагаемое.
    ['bonus', (t) => { seat(t, ME).streak = 1; }, -4 + 3, /Вымпел за этот ход/],
  ];
  for (const [kind, change, want, words] of cases) {
    const g = due(change, { setup: card(kind) }), after = act(g, END), is = penaltyOf(g, after)!;
    const got = seat(after, ME).points - seat(g, ME).points;
    assert.equal(total(is.terms), got, kind);
    if (!is.terms.some((t) => t.label.startsWith('Вымпел'))) assert.equal(got, want, kind);
    const page = field(g);
    page.end();
    page.press('endAnyway');
    assert.match(page.text('window'), /^ВзысканиеВы обещали подпись и не поставили: Крот подаёт иск/);
    assert.match(page.text('window'), words, kind);
    assert.equal(page.text('windowTotal'), signed(got));
    const now = page.party.game;
    page.press('closeWindow');
    assert.equal(page.party.game, now, 'окно ничего не меняет');
    assert.ok(!/Взыскание/.test(page.text('windowTitle')));
  }
});

test('последний квартал — без окна, строкой; сосед обманул — тоже строкой, и числа — из журнала', () => {
  const g = due(inLast), page = field(g);
  page.end();
  page.press('endAnyway');
  assert.ok(!page.has('window'));
  assert.match(page.text('turnLine'), /^Крот: вашей подписи нет — вам −4, ему \+1\. /);
  assert.equal(penaltyOf(g, act(g, END)), null);

  for (const [kind, words] of [['bonus', 'Сова: подписи нет — ей −4, вам +2. '], ['freeze', 'Сова: подписи нет — ей −3, вам +1. ']] as const) {
    const his = structuredClone(play(due((t) => { seat(t, ME).owes = null; }, { setup: card(kind) }), END));
    while (his.turn!.seat !== SOVA) Object.assign(his, structuredClone(act(his, END)));
    Object.assign(seat(his, SOVA), { owes: { to: ME, quarter: his.quarter }, open: [] });
    his.words = ['honest', 'honest', 'never'];
    his.zones = his.zones.map(() => []);
    assert.equal(suitWords(his, added(his, act(his, END))), words);
    const watched = field(his);
    watched.press('next');
    assert.ok(watched.text('turnLine').startsWith(words), watched.text('turnLine'));
    assert.ok(!/Взыскание/.test(watched.text('windowTitle')), 'окна нет');
  }
});

// Ход Крота со сроком в нём: подписи он не поставит. last — он в квартале последний, и дальше —
// рисковая карта нового.
function cheated(last: boolean): Game {
  const g = lay(4, () => {}, { ...card('freeze'), ...(last ? { events: [{ kind: 'risk', gain: 3, loss: 2, count: 8 }] } : {}) });
  const his = structuredClone(act(g, END));
  Object.assign(seat(his, HOST), { owes: { to: ME, quarter: his.quarter }, open: [] });
  seat(his, ME).open = [paper(10, 2)];
  Object.assign(his, { words: ['honest', 'never', 'honest', 'honest'], zones: his.zones.map(() => []), ...(last ? { queue: [] } : {}) });
  return his;
}

test('обманул не последний передо мной: следующий сосед ждёт, пока строку об иске прочтут, — и после карты квартала тоже', () => {
  const words = 'Крот: подписи нет — ему −3, вам +1. ', enough = SUIT_READ.look + SUIT_READ.letter * words.length;
  assert.ok(enough > 2500 && enough < 5000, String(enough));
  for (const last of [false, true]) {
    const time = installClock(true);          // карта движется, как на телефоне
    try {
      const page = field(cheated(last)), said = () => page.text('turnLine').startsWith(words);
      const wait = (seen: () => boolean) => {
        for (let ms = 0; !seen(); ms += 50) {
          assert.ok(ms < 10_000, `не дождались: ${page.text('turnLine')}`);
          time.pass(50);
        }
      };
      if (last) {                             // окно закрывает строку: её время — после ответа
        wait(() => page.can('refuseRisk'));
        time.pass(10_000);
        page.press('refuseRisk');
      }
      wait(said);
      const { game } = page.party;
      let shown = 50;                         // первый шаг часов — тот, на котором строку увидели
      for (; said() && shown < 60_000; shown += 50) time.pass(50);
      assert.ok(shown >= enough && shown < enough + 1000, `строка держалась ${shown} мс`);
      assert.notEqual(page.party.game, game, 'партия идёт дальше сама');
      assert.ok(added(game, page.party.game).some((e) => e.kind === 'turn' && e.seat !== HOST));
    } finally {
      time.stop();
    }
  }
});

test('перезагрузка при открытом окне: иск один, партия идёт дальше', () => {
  const page = field(due());
  page.end();
  page.press('endAnyway');
  assert.ok(page.has('window'));
  const again = restoreParty(JSON.parse(JSON.stringify(page.party)))!, next = field(again.game, again);
  assert.deepEqual(again.game.log, page.party.game.log);
  assert.ok(!/Взыскание/.test(next.text('windowTitle')));
  next.press('next');
  assert.notEqual(next.party.game, page.party.game);
  assert.equal(next.party.game.log.filter((e) => e.kind === 'sued').length, 1);
});

test('«Выездные заморожены»: вето на участке, а в отказе названо взыскание, не суд', () => {
  let g = act(due(NONE, { setup: card('freeze') }), END);
  while (g.ask!.seat !== ME || g.quarter < 3) g = act(g, END);
  g = structuredClone(g);
  seat(g, ME).open = [paper(1, 1)];
  assert.equal(frozenTill(g, ME), 3);
  assert.equal(vetoReason(g, whyNot(g, { kind: 'force', case: 1 })), FROZEN);
  assert.equal(vetoReason(g, 'действия кончились'), 'действия кончились');
  assert.equal(vetoReason(due(), 'вето суда'), 'вето суда');
  const page = field(g);
  assert.match(page.html(), /<g veto/);
  page.press(`place-d${ME}`);
  assert.match(page.text('panel'), /Вето на выезды — до конца квартала 3\. Взыскание «Выездные заморожены».*Вето на сборы/s);
  assert.match(page.text('panel'), /выездные заморожены: взыскание за расписку/i);
  page.press('piece-1');
  page.press('go-force');
  assert.match(page.text('panel'), /выездные заморожены/i);
  assert.ok(!page.has('window'));
  while (g.quarter < 4) g = act(g, END);
  assert.equal(frozenTill(g, ME), null);
});

// ── Наблюдение и советчик ──

test('«Смотреть» с долгом: есть действие — советчик платит; нет — «Взыскание» закрывается само, партия идёт', () => {
  const time = installClock();
  Object.assign(globalThis, { localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  try {
    const paid = field(due(), { watch: true });
    for (let ms = 0; paid.party.game.districts[ME]!.owes && ms < 60_000; ms += 100) time.pass(100);
    assert.ok(paid.party.game.log.some((e) => e.kind === 'repaid' && e.seat === ME));

    const spent = play(due(), SIGN, SIGN, SIGN), late = field(spent, { watch: true });
    let seen = false;
    const suits = () => late.party.game.log.filter((e) => e.kind === 'sued' && e.seat === ME).length;
    for (let ms = 0; ms < 120_000 && late.party.game.quarter < 3; ms += 100) {
      time.pass(100);
      seen ||= late.text('windowTitle') === 'Взыскание';
    }
    assert.ok(seen && suits() === 1 && late.party.game.quarter === 3, 'партия встала на окне');

    // Забрали управление с долгом: листок, строка и вопрос на месте.
    const own = field(due(), { watch: true });
    time.pass(600);
    own.press('watchSelf');
    time.pass(600);
    assert.ok(own.has(`slip-${HOST}-${ME}`));
    assert.match(own.text('turnLine'), /Должны подпись: Крот/);
    own.press('endTurn');
    assert.match(own.text('turnLine'), /^Крот ждёт подпись/);
  } finally {
    time.stop();
  }
});

test('советчик ведёт к подписи: рамка на участке кредитора, потом на звере, потом на жетоне', () => {
  Object.assign(globalThis, { localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  const memory = adviceMemory();
  memory.choose(true);
  for (const open of [1, 4]) {
    const g = due((t) => { seat(t, HOST).open = Array.from({ length: open }, (_, i) => paper(10 + i, 2, i ? 0 : 1, NOISY)); });
    const page = field(g, {}, memory), marked = () => /<rect hit advised ([\w-]+)/.exec(page.html())?.[1];
    assert.equal(marked(), `place-d${HOST}`);
    page.press(marked()!);
    const beast = marked()!;
    assert.match(beast, /^piece-1\d$/);
    page.press(beast);
    assert.equal(marked(), beast.replace('piece', 'go-repay'));
    assert.match(page.text('adviceLine'), /надписи «подпись по расписке»/);
    page.press(marked()!);
    assert.equal(seat(page.party.game, ME).owes, null);
  }
});

// ── Отчёт ──

test('200 партий с расписками: слагаемые годового отчёта равны счёту, а иски в них есть', () => {
  const styles = Object.keys(BOTS) as BotStyle[];
  let suits = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const g = playBots(Array.from({ length: 2 + seed % 5 }, (_, i) => styles[(seed + i * 3) % styles.length]!), seed);
    for (let at = 0; at < g.players; at++) {
      const a = account(g, at);
      assert.equal(ORDER.reduce((sum, x) => sum + a[x], 0), seat(g, at).points, `зерно ${seed}, место ${at}`);
    }
    suits += g.log.filter((e) => e.kind === 'sued').length;
  }
  assert.ok(suits > 20, `исков ${suits}`);
});
