// Боты: чем каждый занимается сам. Стили и числа — те же, что BOTS и SLIP в
// tools/sim.py: с его эталоном сверяются доли побед (npm run bots). Хозяином при
// переселении соглашается быть любой.

export type BotAction = 'sign' | 'force' | 'meeting' | 'raid' | 'move' | 'folder' | 'complaint' | 'send' | 'risk';

export type BotStyle = 'paper' | 'risk' | 'trade' | 'faker' | 'careful' | 'mixed' | 'novice';

export interface Bot {
  name: string;
  does: readonly BotAction[];
  margin: number;                                    // запас выгоды, без которого не бросает
  love: Readonly<Partial<Record<BotAction, number>>>; // верность своему пути
  slip: number;                                      // доля ходов наугад
}

const ALL: readonly BotAction[] = ['sign', 'move', 'force', 'meeting', 'raid', 'risk', 'folder', 'send', 'complaint'];

export const BOTS: Readonly<Record<BotStyle, Bot>> = {
  paper:   { name: 'бумажный',   does: ['sign', 'send', 'complaint'], margin: 0, love: {}, slip: 0 },
  risk:    { name: 'рисковый',   does: ['sign', 'force', 'meeting', 'raid', 'risk', 'complaint'], margin: -0.3, love: { force: 2, meeting: 1, raid: 3 }, slip: 0 },
  trade:   { name: 'торговец',   does: ['sign', 'move', 'risk', 'send', 'complaint'], margin: 0.5, love: { move: 4 }, slip: 0 },
  faker:   { name: 'приписчик',  does: ['sign', 'folder', 'risk', 'complaint'], margin: 0.5, love: { folder: 9 }, slip: 0 },
  careful: { name: 'осторожный', does: ['sign', 'move', 'force', 'risk', 'send', 'complaint'], margin: 0.7, love: {}, slip: 0 },
  mixed:   { name: 'смешанный',  does: ALL, margin: 0, love: {}, slip: 0 },
  novice:  { name: 'новичок',    does: ALL, margin: 0, love: {}, slip: 0.5 },
};

// За закрытой дверью бот кладёт папку не всегда: иначе двери и были бы числом папок.
export const BLUFF = 0.45;

// …а про чужую дверь думает хуже: пуста реже. Поверишь в обман — и «папку в сейф каждый
// квартал» никто не вскроет.
export const DOUBT = 0.1;

// Какая доля расчётной потери от проверок пугает хозяина папок.
export const FEAR = 0.3;

// За что бот-хозяин просит печать: толстое дело или гость, у которого уже столько договоров.
export const FEE_FROM_CONTRACTS = 3;

// ── Расписки (У-22) ──

// Нрав должника: ставит обещанную подпись всегда, никогда или пока иск дороже действия.
// Соседу человека достаётся один из первых двух (party.ts), и какой — игра не говорит.
export type Word = 'honest' | 'never' | 'gain';

// Доля соседей, которые слова не держат; она же LIARS в tools/sim.py.
export const LIARS = 0.5;

// В партиях одних ботов нрав — от стиля: так посчитан tools/etalon-dogovor.json.
export const HONOR: Readonly<Record<BotStyle, Word>> = {
  paper: 'honest', risk: 'gain', trade: 'honest', faker: 'gain', careful: 'honest', mixed: 'gain', novice: 'gain',
};

// Во что бот ценит обещанную подпись — своё действие и подарок сопернику — и нарушенное слово:
// клеймо за каждый оставшийся квартал и какая доля всего этого его пугает.
export const NOTE_PRICE = 1, NOTE_GIFT = 2, BRAND_PRICE = 0.3, SUIT_FEAR = 0.6;
