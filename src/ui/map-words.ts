// Что лежит на карте и что с этим делают — одними словами для «Правил» («Что на карте») и для
// подсказок под мышью (tips.ts). Экрана здесь нет; числа — из таблиц, которые дали, а что
// происходит сейчас — из партии. Чужой сейф — только через safeView, чужая рука — через handView.

import { COURT } from '../data/court.ts';
import { HABITS, type Habit } from '../data/habits.ts';
import type { Options } from '../data/options.ts';
import { TABLES } from '../data/tables.ts';
import { ME } from '../party.ts';
import { caseValue, district, isVetoed, jubileeValue, yearEnd } from '../rules/state.ts';
import type { Case, Game, Numbers } from '../rules/types.ts';
import { handView, safeView } from '../rules/view.ts';
import type { Aim, Pointing } from './aims.ts';
import type { ActIcon } from './map/pictures.ts';
import { whyNotCase } from './offers.ts';
import { handWords, named, whyNotCertified } from './order-words.ts';
import { quarterCard } from './quarter.ts';
import { byGender, caseText, chief, count, isAutomat, place, plural, points, side, signed, signsWords, until } from './words.ts';

// Клеток на счётной дорожке: с этого числа — второй круг.
export const LAPS = 50;

export interface Words { name: string; means: string }

// Предметы с рисунком в «Правилах», по порядку показа.
export const DRAWN = ['case', 'star', 'twin', 'extra', 'more', 'ban', 'pen', 'stamp', 'plan', 'tray', 'safe', 'hand', 'line', 'hut', 'veto', 'slip', 'brand', 'pawn', 'pill'] as const;
export type Drawn = (typeof DRAWN)[number];
// Чего на карте не бывает без расписок и без приказов: у партии без них об этом ни слова.
const ABOUT_NOTES: readonly Drawn[] = ['slip', 'brand'], ABOUT_ORDERS: readonly Drawn[] = ['extra', 'hand'];
export const drawnWith = ({ notes, cards }: Options): readonly Drawn[] =>
  DRAWN.filter((what) => (notes || !ABOUT_NOTES.includes(what)) && (cards || !ABOUT_ORDERS.includes(what)));

export function thingWords(n: Numbers, { notes }: Options): Readonly<Record<Drawn, Words>> {
  return {
    case: { name: 'Зверь на папках', means: 'Открытое дело. Папок столько, сколько нужно подписей; красная отметка — подпись есть.' },
    star: { name: 'Звёздочка', means: 'Этот зверь идёт в ваш личный план.' },
    twin: { name: 'Голубой фон', means: 'Такой же зверь рядом, а имя и дело другие.' },
    extra: { name: `Лишняя папка: ${named('certificate')}`, means: `Соперник добавил делу подпись: её ставят, как обычную. Хозяин дела может снять её приказом ${named('void')}.` },
    more: { name: 'Папка «ещё»', means: 'Дела, которым не хватило места. Коснитесь участка — все они на вкладках листа.' },
    ban: { name: 'Дорожный знак', means: 'Привычка под запретом. Застигнутый с ней — «лишний».' },
    pen: { name: 'Перо в чернильнице', means: 'Действие, которое вы ещё не потратили.' },
    stamp: { name: 'Печать', means: `Прибавит единицу к броску или уговорит соседа. Хранят не больше ${n.maxSeals}.` },
    plan: { name: 'Личный план', means: `Соберите убывших с этой привычкой — ${points(n.planGain)} и новый план.` },
    tray: { name: 'Синие папки', means: 'Приписки в отчёте. Лежат на виду: их считают соперники и проверка.' },
    safe: { name: 'Сейф', means: 'Меловые черты — сколько раз закрывали дверь. Что внутри, знает только хозяин.' },
    // Верно для любого приказа: чего он стоит, сказано на нём самом — «Конфеты» и действие тратят.
    hand: { name: 'Карточки у участка', means: 'Приказы на руке. С замком — закрытый: какой, знает только хозяин. Открытые названы на листе участка, а свои там и играют.' },
    line: { name: 'Верёвка', means: 'Вымпелы — ходы подряд без особых действий, листки — договоры.' },
    hut: { name: 'Домик', means: 'Законный жилец: оформлять нечего. Всех поимённо называет лист.' },
    veto: { name: 'Вето', means: `Суд ${notes ? 'или «Взыскание» закрыли' : 'запретил'} участку некоторые ходы. Какие — на листе.` },
    slip: { name: 'Листок на булавке', means: 'Расписка: чей на ней знак, тот и должен подпись хозяину участка. Должны вы — коснитесь его дела.' },
    brand: { name: 'Клеймо', means: 'Участок не поставил обещанной подписи. До конца года расписок с него не берут, а за переселение просят печать.' },
    pawn: { name: 'Пешка на краю карты', means: 'Счёт: клетка — балл. Золотой ярлык — полный круг: прибавьте его число к клетке.' },
    pill: { name: 'Золотой жетон', means: 'Ход, который можно сделать: коснитесь. Серый — нельзя: коснитесь, и он объяснит почему.' },
  };
}

// Ход одной фразой: с неё начинается строка таблицы «Действия», она же — на жетоне.
export function deedWords(n: Numbers): Readonly<Record<ActIcon, string>> {
  return {
    sign: 'Подпись на деле. Собраны все — зверь убыл.',
    force: `Бросок. Успех — дело закрыто сразу: его баллы и +${n.forceBonus}. Провал — суд.`,
    meeting: `Бросок. Закрывает до ${n.meetingCases} ${plural(n.meetingCases, 'дела', 'дел', 'дел')} в одном месте, толщиной не больше ${n.meetingMaxThickness}.`,
    raid: 'Бросок. Закрывает все дела вашего участка и одной зоны разом. Самый большой риск.',
    move: 'Дело — соседу, у которого зверь законен и который согласен. Вам — баллы и договор.',
    folder: 'Папка о звере, которого не было: в отчёт — на виду, в сейф — тайно.',
    complaint: 'Проверка чужих бумаг: отчёта или сейфа. Нашли — баллы вам, промах — минус.',
    send: 'Дело из зоны — соседу, у которого зверь «лишний». Баллов нет, у соседа открытое дело.',
  };
}

// ── Под мышью: что это, что сейчас и что с этим делают ──

export interface Tip extends Words { now?: string }

// Ключ стоит на рисунке карты (data-tip): вид предмета и чей он — «safe-2», «ban-0-tail».
export const tipKey = (kind: string, ...of: (number | string)[]): string => [kind, ...of].join('-');

const times = (n: number): string => `${n} ${plural(n, 'раз', 'раза', 'раз')}`;
const scores = (g: Game): string =>
  g.districts.slice(0, g.players).map((d, seat) => `${chief(seat, g)} — ${count(d.points)}`).join(', ');
const whose = (g: Game, seat: number): string => (seat === ME ? 'Ваш участок' : `Участок ${place(seat, g)}`);

// Второй круг: сколько баллов за полные круги и на какой клетке стоит пешка.
export function lapWords(total: number): string {
  const lap = Math.floor(Math.max(0, total) / LAPS) * LAPS;
  return lap ? `${points(total).replace('+', '')}: на ярлыке ${lap}, на клетке ${total - lap}` : points(total).replace('+', '');
}

const LATER = 'Клетка — балл. Здесь то, что уже набрано: годовой отчёт ещё прибавит папки, договоры и печати.';

function yard(g: Game, seat: number): Tip {
  const d = district(g, seat);
  if (isAutomat(seat, g.players)) return { name: `Участок ${place(seat, g)}`, now: 'Автомат: сам не ходит, баллов не копит.', means: 'Принимает только законных у него зверей и только за печать.' };
  const open = d.open.length, facts = `Баллов ${count(d.points)}, открытых дел ${open}`;
  if (seat === ME) {
    const late = yearEnd(g, ME).reduce((sum, [, amount]) => sum + amount, 0);
    return { name: `Ваш участок ${place(ME, g)}`, now: g.result ? `${facts}.` : `${facts}. Сдай вы отчёт сейчас, он ${late ? `дал бы ещё ${signed(late)}` : 'ничего бы не прибавил'}.`,
      means: 'Коснитесь — покажет запреты, бумаги и ходы на своей земле.' };
  }
  const near = side(g, ME, seat);
  return { name: `Участок ${place(seat, g)}, ${chief(seat, g)}`, now: `${facts}${near ? `, ${near}` : ''}.`,
    means: near ? 'Сюда можно переселить зверя, если он здесь законен. Коснитесь — весь участок на листе.' : 'Не сосед: переселить сюда нельзя, а кляузу написать можно.' };
}

const findCase = (g: Game, id: number): { c: Case; seat: number | null } | null => {
  for (const [seat, d] of g.districts.entries()) for (const c of d.open) if (c.id === id) return { c, seat };
  for (const zone of g.zones) for (const c of zone) if (c.id === id) return { c, seat: null };
  return null;
};

// Пока выбирают дело для приказа, касание значит его, а не подпись или долг.
function pointWords(g: Game, c: Case, seat: number | null, order: Pointing): string {
  if (order === 'certificate') {
    const why = whyNotCertified(g, c.id);
    return why ? `«Справку» сюда не выдать: ${why}.` : `Коснитесь, чтобы выдать «Справку»: ${seat === ME ? 'дело станет толще и дороже' : 'нужна будет ещё подпись, баллы прежние'}.`;
  }
  if (seat !== null && seat !== ME) return `${named(order)} — не сюда: просят о своём деле или из зоны.`;
  const why = whyNotCase(g, order, c);
  return why ? `Просить не о чем: ${why}.` : order === 'trip' ? 'Коснитесь: подпись на нём поставит сосед.' : 'Коснитесь: покажем, кто примет его с конфетами.';
}

function beast(g: Game, id: number, drawn: Words, owed: number | null, order: Pointing | null): Tip | null {
  const found = findCase(g, id);
  if (!found) return null;
  const { c, seat } = found, mine = seat === null || seat === ME, { plan } = district(g, ME), bans = seat === null ? [] : district(g, seat).bans;
  const habits = c.habits.map((h) => `${HABITS[h].short}${bans.includes(h) ? ' под запретом' : ''}`).join(', ');
  const worth = caseValue(g, c) + jubileeValue(g, c);
  return {
    name: caseText(g, c).name,
    now: `Привычки: ${habits}. Подписей ${signsWords(c)}, за дело ${signed(worth)}.${mine && plan && c.habits.includes(plan) ? ' Звёздочка — в ваш личный план.' : ''}`,
    means: order ? pointWords(g, c, seat, order) : mine ? 'Коснитесь — засветятся места, куда его можно деть. Ещё раз — подпись.'
      : owed === seat ? 'Коснитесь: здесь вы должны подпись по расписке.' : `${drawn.means} Чужое дело — чужая забота.`,
  };
}

// Лишняя папка: чужая «Справка» на деле.
function extraFolder(g: Game, id: number, drawn: Words): Tip | null {
  const c = findCase(g, id)?.c;
  return c?.extra ? { ...drawn, now: `${caseText(g, c).name}: подписей ${signsWords(c)}, а баллы прежние — ${signed(caseValue(g, c) + jubileeValue(g, c))}.` } : null;
}

// Метка руки: о закрытом приказе соперника — только число.
function handTip(g: Game, seat: number, { means }: Words): Tip | null {
  const { open, closed } = handView(g, ME, seat);
  return open.length || closed ? { name: seat === ME ? 'Ваши приказы' : `Приказы: ${chief(seat, g)}`, now: handWords(g, seat), means } : null;
}

// Слова под мышью; null — сказать нечего: предмета уже нет. aims — жетоны, которые сейчас на
// карте; order — выбирают дело для этого приказа.
export function tipWords(g: Game, key: string, aims: readonly Aim[] = [], owed: number | null = null, order: Pointing | null = null): Tip | null {
  const [kind, first = '', ...rest] = key.split('-'), seat = Number(first), n = g.rules.numbers, words = thingWords(n, g.rules.options);
  const with_ = (what: Drawn, now: string): Tip => ({ ...words[what], now });
  switch (kind) {
    case 'yard': return yard(g, seat);
    case 'case': return beast(g, seat, words.case, owed, order);
    case 'extra': return extraFolder(g, seat, words.extra);
    case 'hand': return handTip(g, seat, words.hand);
    case 'more': return words.more;
    case 'ban': {
      const habit = rest.join('-') as Habit;
      return { ...words.ban, name: `Запрет: ${HABITS[habit].full}` };
    }
    case 'pens': return with_('pen', `Осталось действий — ${g.turn?.seat === ME ? g.turn.actions : 0}.`);
    case 'seals': return with_('stamp', `${whose(g, seat)}: печатей — ${district(g, seat).seals}.`);
    case 'plan': {
      const { plan, planDone } = district(g, ME);
      return plan && with_('plan', `Привычка: ${HABITS[plan].full}. Убыли ${planDone} из ${n.planCases}.`);
    }
    case 'tray': return with_('tray', `${whose(g, seat)}: папок в отчёте — ${district(g, seat).folders}.`);
    case 'safe': {
      const { doors, folders } = safeView(g, ME, seat);
      const inside = folders === null ? '' : seat === ME ? ` Внутри папок — ${folders}: это видите только вы.` : ` Внутри папок — ${folders}.`;
      return with_('safe', doors ? `${whose(g, seat)}: дверь закрывали ${times(doors)}.${inside}` : `${whose(g, seat)}: дверь не закрывали.`);
    }
    case 'line': {
      const { streak, contracts } = district(g, seat);
      return with_('line', `${whose(g, seat)}: вымпелов подряд — ${streak}, договоров — ${contracts}.`);
    }
    case 'huts': return with_('hut', `${whose(g, seat)}: законных жильцов — ${district(g, seat).residents.length}.`);
    case 'veto': return with_('veto', COURT.filter((card) => isVetoed(g, seat, card.veto))
      .map((card) => `${card.title} — ${until(district(g, seat).veto[card.veto]!, g.rules.quarters)}.`).join(' '));
    case 'brand': return with_('brand', `${whose(g, seat)}.`);
    case 'slip': {
      const who = Number(rest[0]);
      return with_('slip', who === ME ? `Вы должны подпись: ${chief(seat, g)} ждёт.` : `${chief(who, g)}: ${byGender(who, g, 'должен', 'должна')} вам подпись.`);
    }
    case 'zone': {
      const cases = g.zones[seat]!.length;
      return { name: `${TABLES[g.players].zones[seat]!} — общая зона`, now: `Дел здесь — ${cases} из ${n.zoneCapacity}.`,
        means: 'Здесь «лишние» все, а подписать может любой участок: баллы — за последнюю подпись.' };
    }
    case 'cases': return { name: 'Колода дел', means: `Каждый участок в свой ход открывает отсюда ${n.casesPerTurn} ${plural(n.casesPerTurn, 'дело', 'дела', 'дел')}.` };
    case 'events': return { name: 'Колода событий', now: `До годовой сверки кварталов — ${g.rules.quarters - g.quarter}.`, means: 'Карта в начале квартала меняет правила для всех.' };
    case 'die': return { name: 'Кубик', now: `Успех: собрание с ${n.meetingFrom}, выезд с ${n.successFrom}, самовывоз с ${n.raidFrom}.`,
      means: 'Подписи на деле помогают до броска, печать — после. Чистую единицу не спасает ничто.' };
    case 'card': {
      const card = quarterCard(g);
      return { name: card ? `Карта квартала: ${card.title}` : 'Карта квартала', ...(card ? { now: `${card.rule}.` } : {}), means: 'Карта одна на всех. Коснитесь — перечитать.' };
    }
    case 'pawn': case 'lap': return { name: seat === ME ? 'Ваша пешка' : `Пешка: ${chief(seat, g)}`, now: `${lapWords(district(g, seat).points)}.`, means: g.result ? words.pawn.means : LATER };
    case 'track': return { name: 'Счётная дорожка', now: `${scores(g)}.`, means: g.result ? 'Клетка — балл. Годовой отчёт уже прибавлен.' : LATER };
    case 'advice': return { name: 'Стрелка советчика', means: 'Коснитесь того, на что она указывает. Почему — на листе.' };
    case 'go': {
      const aim = aims.find((one) => one.id === key);
      if (!aim) return null;
      const now = aim.why ? `Нельзя: ${aim.why}.` : aim.note ? `${aim.note}.` : undefined;
      return { name: `Жетон «${aim.words}»`, means: deedWords(n)[aim.icon], ...(now ? { now } : {}) };
    }
    default: return null;
  }
}
