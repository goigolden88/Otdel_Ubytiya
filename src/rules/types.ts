// Партия целиком — простой JSON: её можно сохранить посреди хода и продолжить.
// Дела (Case) и записи журнала не меняются на месте, только заменяются: поэтому
// копия состояния копирует списки, а не их содержимое.

import type { Word } from '../data/bots.ts';
import type { ConsequenceKind, VetoKind } from '../data/court.ts';
import type { CalmEvent } from '../data/events.ts';
import type { Habit } from '../data/habits.ts';
import type { LADDERS, NUMBERS } from '../data/numbers.ts';
import type { Options } from '../data/options.ts';
import type { OrderKind } from '../data/orders.ts';
import type { PenaltyKind } from '../data/penalty.ts';
import type { Players } from '../data/tables.ts';
import type { Random } from './random.ts';

// ── Настройки: приходят при создании партии, внутри неё не меняются ──

type Widen<T> = T extends number ? number : T extends readonly number[] ? readonly number[] : T;
export type Numbers = { readonly [K in keyof typeof NUMBERS]: Widen<(typeof NUMBERS)[K]> };
export type Ladders = { readonly [K in keyof typeof LADDERS]: readonly number[] };

// Карты без текстов: слова подставляет экран по номеру карты в таблице.
export type EventRule =
  | { kind: 'calm'; event: CalmEvent; count: number }
  | { kind: 'risk'; gain: number; loss: number; count: number };
export interface CourtRule { veto: VetoKind; count: number }
export interface ConsequenceRule { kind: ConsequenceKind; count: number }
export interface PenaltyRule { kind: PenaltyKind; count: number }
export interface OrderRule { kind: OrderKind; count: number }

export interface Rules {
  numbers: Numbers;
  ladders: Ladders;
  options: Options;
  quarters: number;
  zones: number;
  smezhnik: boolean;
  events: readonly EventRule[];
  court: readonly CourtRule[];
  consequences: readonly ConsequenceRule[];
  penalty: readonly PenaltyRule[];
  orders: readonly OrderRule[];
}

// ── Поле ──

export interface Case {
  readonly id: number;                    // номер дела; от него — картинка и текст
  readonly habits: readonly [Habit, Habit];
  readonly thickness: number;             // сколько нужно подписей
  readonly signs: number;
  // Чужая «Справка о справке»: столько подписей нужно сверх толщины. Нет поля — нет и её; цену и
  // толщину дела она не меняет. «Подписи собраны» спрашивают у signsToGo (state.ts).
  readonly extra?: number;
  // На сколько баллов дело подорожало на Рынке («Живут сами», places.ts). Нет поля — ни на сколько.
  readonly dearer?: number;
  // Лежит в Санатории и похудело («Свои порядки»): на столько подписей нужно меньше.
  readonly slim?: number;
}

// Приказ на руке: open — взят с Доски, его видели все; закрытый — тайна хозяина (view.ts).
export interface HeldOrder { readonly order: OrderKind; readonly open: boolean }

export interface District {
  bans: Habit[];
  open: Case[];                           // открытые дела «лишних»
  residents: Case[];                      // законные жильцы
  seals: number;
  points: number;
  departed: number;                       // убывших любым способом
  plan: Habit | null;                     // личный план; у «Смежника» его нет
  planDone: number;
  streak: number;                         // вымпелов подряд
  contracts: number;
  folders: number;                        // приписки в отчёте: видны всем
  safe: number;                           // приписки в сейфе — тайна хозяина (view.ts)
  doors: number;                          // сколько раз закрывал дверь с последнего вскрытия: видно всем
  forced: number;                         // удачных выездов
  veto: Partial<Record<VetoKind, number>>; // по какой квартал включительно
  fewerActions: number;                   // в следующий ход
  hosted: number;                         // принято переселений в этом квартале
  owes: { to: number; quarter: number } | null; // расписка: кому подпись и в каком квартале срок
  branded: boolean;                       // клеймо: слова не сдержал, расписок с него не берут
  hand: HeldOrder[];                      // приказы; чужие — только через handView (view.ts)
}

export type Special = 'force' | 'meeting' | 'raid' | 'move' | 'folder' | 'door' | 'complaint' | 'send';

export interface Turn {
  seat: number;
  actions: number;                        // осталось
  signed: number;                         // подписей за ход
  specials: Special[];
  clean: boolean;                         // вымпел ещё возможен
  refused: boolean;                       // сосед отказал: больше не просить
  played: OrderKind | null;               // приказ этого хода: он один
}

// ── Вопрос и ответы ──

export type RollFor =
  | { for: 'risk' }
  | { for: 'force'; case: number }
  | { for: 'meeting'; cases: number[] }
  | { for: 'raid'; zone: number }
  | { for: 'safe'; target: number };      // жалоба на сейф

// Броски, которые закрывают дела.
export type Bet = Extract<RollFor, { for: 'force' | 'meeting' | 'raid' }>;
// …и вместе с ними — рисковая карта квартала.
export type Venture = Bet | Extract<RollFor, { for: 'risk' }>;

// Приказы, о которых спрашивают соседа: сыграны они, только когда он согласен.
export type Favour = Extract<OrderKind, 'trip' | 'candy'>;

export type Ask =
  | { kind: 'turn'; seat: number }
  | { kind: 'take'; seat: number }        // какой приказ взять: до дел хода, отказаться нельзя
  | { kind: 'risk'; seat: number; gain: number; loss: number }
  | { kind: 'rollSeal'; seat: number; die: number; bonus: number; cost: number; roll: RollFor }
  | { kind: 'auditSeal'; seat: number; die: number; by: number | null }
  // note — под расписку; order — просят приказом: «Конфеты» о переселении, «Командировка» о подписи
  | { kind: 'consent'; seat: number; from: number; case: number; note?: true; order?: Favour };

// accept — на предложенных условиях; fee — за печать, она же вместо расписки;
// noDeal — хозяин просил печать, а сосед её не дал: для партии — тот же отказ.
// На просьбу приказом отвечают только accept и refuse.
export type ConsentAnswer = 'accept' | 'fee' | 'refuse' | 'noDeal';

export type Move =
  | { kind: 'sign'; case: number }
  | { kind: 'force'; case: number }
  | { kind: 'meeting'; cases: number[] }
  | { kind: 'raid'; zone: number }        // свои дела и все дела этой зоны
  | { kind: 'move'; case: number; to: number; note?: true } // note — под расписку
  | { kind: 'repay'; case: number }       // подпись по расписке: на деле того, кому должен
  | { kind: 'folder' }                    // папка в отчёт
  | { kind: 'door'; folder: boolean }     // закрыть дверь: папка в сейф или ничего
  | { kind: 'complaint'; target: number; safe: boolean } // на отчёт или на сейф
  | { kind: 'send'; case: number; to: number }
  | { kind: 'play'; order: 'backdate' }
  | { kind: 'play'; order: Favour; case: number; to: number } // какое дело и у кого из соседей просят
  | { kind: 'play'; order: 'seize'; target: number } // у кого изъять закрытый приказ
  | { kind: 'play'; order: 'certificate'; case: number } // открытое дело участка, своё или соперника
  | { kind: 'play'; order: 'void'; from: number | null } // с какого дела снять лишнюю подпись; null — снять вето, а нет их — печать
  | { kind: 'end' }
  | { kind: 'take'; place: number | null } // ответ на 'take': место на Доске; null — вслепую из «Входящих»
  | { kind: 'risk'; take: boolean }       // ответ на 'risk'
  | { kind: 'seal'; use: boolean }        // ответ на 'rollSeal' и 'auditSeal'
  | { kind: 'consent'; answer: ConsentAnswer };

// ── Журнал ──

export type ClosedBy = 'sign' | 'force' | 'meeting' | 'raid' | 'move';

// Статьи баллов: их сумма по журналу и есть счёт участка.
export type PointsFor =
  | ClosedBy | 'record' | 'jubilee' | 'plan' | 'host' | 'risk' | 'court' | 'consequence' | 'raidFailed' | 'safe'
  | 'complaint' | 'audit' | 'pennant' | 'openCases' | 'seals' | 'folders' | 'contracts'
  | 'suit'                                // иск по расписке и «Взыскание»
  | 'order'                               // цена приказа
  | 'place';                              // свойство места

export type SealsFor = 'quarter' | 'event' | 'roll' | 'audit' | 'fee' | 'consequence' | 'raidFailed' | 'suit' | 'order' | 'place';

export type LogEntry =
  | { kind: 'dealt'; case: Case; seat: number | null; zone: number | null } // раздача: на участок или в зону
  | { kind: 'quarter'; quarter: number; first: number }
  | { kind: 'event'; card: number }       // номер карты в таблице событий
  | { kind: 'finalAudit' }
  // extra — стали «лишними», lawful — стали законными; в партии, записанной прежней сборкой, их нет
  | { kind: 'redaction'; seat: number; removed: Habit; added: Habit; extra?: number[]; lawful?: number[] }
  | { kind: 'amnesty'; zone: number; cases: number[] }
  // zone — куда легло; crowded — зона полна, дело приехало на участок
  | { kind: 'drawn'; seat: number; case: Case; zone: number | null; crowded: number | null; settled: boolean }
  | { kind: 'riskAnswer'; seat: number; take: boolean }
  | { kind: 'turn'; seat: number; actions: number }
  // Подпись соседа по «Командировке» — тоже она, с местом того, чьё дело: чья рука, сказано в played
  | { kind: 'signed'; seat: number; case: number; signs: number }
  | { kind: 'roll'; seat: number; what: RollFor['for']; die: number; bonus: number }
  | { kind: 'rollResult'; seat: number; what: RollFor['for']; success: boolean }
  // seat — чьё дело закрыто: подписью по расписке его закрывают и в чужой ход
  | { kind: 'closed'; seat: number; case: Case; by: ClosedBy }
  | { kind: 'court'; seat: number; card: number; until: number; case: number; lost: boolean }
  | { kind: 'consequence'; seat: number; card: number; case: number | null }
  | { kind: 'raidFailed'; seat: number; zone: number; seals: number }
  | { kind: 'asked'; seat: number; to: number; case: number; note?: true; order?: Favour }
  | { kind: 'consent'; seat: number; from: number; case: number; answer: ConsentAnswer; order?: Favour }
  | { kind: 'moved'; seat: number; to: number; case: number; fee: boolean; note?: true }
  | { kind: 'repaid'; seat: number; to: number; case: number; signs: number } // своей записи signed у неё нет
  | { kind: 'noteVoid'; seat: number; to: number } // расписка погасла без подписи и без иска
  | { kind: 'sued'; seat: number; to: number; card: number | null } // null — последний квартал, карты нет
  | { kind: 'sent'; seat: number; to: number; case: number }
  | { kind: 'folder'; seat: number; folders: number }
  | { kind: 'door'; seat: number }        // закрыл дверь — это видят все
  | { kind: 'safe'; seat: number; folder: boolean; folders: number } // что за дверью: чужому — visibleLog (view.ts)
  | { kind: 'took'; seat: number; order: OrderKind } // с Доски — видят все
  | { kind: 'tookBlind'; seat: number }   // из «Входящих» — это тоже видят все…
  | { kind: 'inbox'; seat: number; order: OrderKind } // …а что там было: чужому — visibleLog (view.ts)
  // to и case — чьё дело и какое, а у приказов с соседом to — он сам; veto — какие вето сняты.
  // Печать — следом, записью seals
  | { kind: 'played'; seat: number; order: OrderKind; to?: number; case?: number; veto?: VetoKind[] }
  | { kind: 'seized'; seat: number; from: number; order: OrderKind } // что изъято: знают двое, остальным — visibleLog
  | { kind: 'burnt'; seat: number; orders: OrderKind[] } // не сыграно до конца года
  | { kind: 'safeOpened'; seat: number; by: number | null; lost: number }
  | { kind: 'complaint'; seat: number; target: number; safe: boolean }
  | { kind: 'audit'; seat: number; by: number | null; die: number; folders: number }
  | { kind: 'auditResult'; seat: number; caught: boolean; lost: number }
  // Сработало свойство места (places.ts): seat — кому досталось, null — никому; cases — какие дела
  | { kind: 'place'; zone: number; seat: number | null; cases: number[] }
  | { kind: 'pennant'; seat: number; streak: number }
  | { kind: 'streakLost'; seat: number; streak: number }
  | { kind: 'planDone'; seat: number }
  | { kind: 'seals'; seat: number; amount: number; why: SealsFor }
  | { kind: 'points'; seat: number; amount: number; why: PointsFor }
  | { kind: 'finish'; winner: number; by: DecidedBy };

// ── Партия ──

// Что ещё случится в этом квартале, по порядку.
export type Step =
  | { do: 'audit'; seat: number }
  | { do: 'risk'; seat: number }
  | { do: 'turn'; seat: number };

export type DecidedBy = 'points' | 'departed' | 'seals' | 'lot' | 'instant';

export interface Result {
  winner: number;
  order: number[];                        // места от первого к последнему
  by: DecidedBy;                          // чем решилось первое место
}

export interface Game {
  seed: number;
  random: Random;
  rules: Rules;
  players: Players;
  // Кто за каким местом: faces[место] — номер участка в DISTRICTS. Правилам всё равно, это для
  // экрана; нет в записи — участки по порядку мест, как было до У-18.
  faces?: readonly number[];
  // Кто из соседей держит слово (У-22), по местам. Тайна: читает её только сам бот, когда
  // ходит (bots.ts); ни экран, ни советчик её не берут. Нет поля (партия одних ботов) — нрав
  // от стиля.
  words?: readonly Word[];
  quarter: number;                        // с единицы
  event: number | null;                   // карта квартала; в последнем её нет
  deck: readonly number[];                // номера карт событий; карта квартала q — deck[q − 1]
  // Приказы: без ключа options.cards все три списка пусты.
  inbox: OrderKind[];                     // стопка «Входящие», первая — верхняя: порядка не знает никто
  board: OrderKind[];                     // Доска: лежат открыто
  discard: OrderKind[];                   // сброс: кончилась стопка — замешивают его
  districts: District[];                  // по кругу; вдвоём последний — «Смежник»
  zones: Case[][];
  nextCase: number;
  queue: Step[];
  turn: Turn | null;
  ask: Ask | null;                        // null — партия кончена
  answers: number;                        // сколько ответов дано
  log: LogEntry[];
  result: Result | null;
}
