// Лист под картой: что выбрано на ней — место, зверь или ничего — и что с этим можно
// сделать. Сам ничего не решает: действия и причины отказа приносит поле (game.ts).

import { COURT, type VetoKind } from '../data/court.ts';
import { HABITS } from '../data/habits.ts';
import type { OrderKind } from '../data/orders.ts';
import { CHIEFS, TABLES } from '../data/tables.ts';
import { GUESTS, ME } from '../party.ts';
import { ladderTotal } from '../rules/ladder.ts';
import { caseValue, district, isLawful, isVetoed, jubileeValue, neighbours } from '../rules/state.ts';
import type { Case, Game } from '../rules/types.ts';
import { safeView } from '../rules/view.ts';
import { bargain, type Choice } from './bargain.ts';
import { beastPicture, chiefPicture } from './beasts.ts';
import { goneCard, THICKNESS, type Gone } from './case.ts';
import { BRANDED, debtWords, frozenTill, payable } from './debt.ts';
import { button, el } from './dom.ts';
import type { Chosen } from './aims.ts';
import { casesAt, placeName, samePlace } from './map/board.ts';
import { actPicture, habitPicture, orderPicture, seatPicture, zonePicture, type ActIcon } from './map/pictures.ts';
import type { PlaceId } from './map/story.ts';
import { cardOf } from './order-words.ts';
import { ownHand, rivalHand, withPictures, type OrderPlay } from './orders.ts';
import { arrivals, blockRows, protocol, recent } from './protocol.ts';
import { neighbourWord, planBonus } from './offers.ts';
import type { Papers } from './papers.ts';
import type { Traces } from './quarter.ts';
import { byGender, caseText, chief, count, faceOf, isAutomat, place, side, signed, signsWords, until } from './words.ts';

// icon — рисунок действия; приказ — его собственный.
export interface Act { id: string; icon: ActIcon | { order: OrderKind }; label: string; note?: string; why: string | null; main?: boolean; open?: boolean; run(): void }

// Вопрос о ходе, который начали на карте: согласиться или выбрать условие; means — что значат
// расписка и конфеты, если их возьмут; options — что именно сделать: по кнопке на каждое, off —
// это нельзя, а note говорит почему. Пусто — отвечают касанием карты.
export interface Asked {
  title: string;
  brief?: boolean;                          // слова мельче: всё, что решают, видно без прокрутки
  lines: readonly string[];
  yes: { id: string; label: string; off: boolean; run(): void } | { choices: readonly Choice[]; means: readonly string[] } | { options: readonly { id: string; label: string; note: string; off?: boolean; run(): void }[] } | null;
  no(): void;
}

export interface Look {
  chosen: Chosen;
  acts: readonly Act[];
  trace: Traces;
  trail: Papers;
  gone: ReadonlyMap<number, { was: Case; left: Gone; place: PlaceId }>;
  asked: Asked | null;
  planned: number;                          // последний ход выполнил личный план: сколько дал
  gather: { fit: readonly number[]; picked: readonly number[] } | null; // собрание: вкладки выбирают, кого звать
  pointed: string | null;                   // что предложит сосед, на которого навели
  refused: string | null;                   // почему туда нельзя: места только что коснулись
  promised: string | null;                  // последнее действие обещано соседу
  advice: { card: readonly HTMLElement[]; line: readonly HTMLElement[] }; // советчик: целиком и одной строкой
  reading: boolean;                         // сперва — что сделал сосед
  taken: string;                            // какой приказ взят, когда строка хода — о другом
  extra: string | null;                     // «Задним числом» сыгран, второе особое впереди: чего оно стоит
  orders: OrderPlay | null;                 // мой ход: свои приказы можно играть
  pick(place: PlaceId | null, caseId: number | null): void;
}

export function panel(g: Game, look: Look): HTMLElement[] {
  const { place: at } = look.chosen;
  if (!at) return latest(g, look);
  const note = el('p', 'refused', look.refused ?? '');
  note.setAttribute('role', 'alert');
  if (look.asked) return [tabs(g, at, look), ...look.advice.line, el('div', 'panel-body', ...(look.refused ? [note] : []), ...question(look.asked))];
  return [tabs(g, at, look), ...look.advice.line, el('div', 'panel-body', ...(look.refused ? [note] : []), ...(look.pointed ? [pointing(look.pointed)] : []),
    ...(look.promised ? [el('p', 'promised', look.promised)] : []), ...body(g, at, look))];
}

function pointing(words: string): HTMLElement {
  const node = el('p', 'pointed-words', words);
  node.id = 'pointed';
  node.setAttribute('role', 'status');
  return node;
}

function question({ title, brief, lines, yes, no }: Asked): HTMLElement[] {
  const heading = el('h2', '', title);
  heading.id = 'askedTitle';
  heading.tabIndex = -1;                    // вопрос открыли с клавиатуры — дальше с него
  const node = el('div', brief ? 'asked brief' : 'asked', heading), words = lines.map((line) => el('p', '', line)), later = button('mapNo', 'Не сейчас', 'plain', no);
  if (!yes) node.append(...words, later);
  else if ('choices' in yes) {
    // Лист низкий: сперва кнопки, подробности — под ними.
    node.append(bargain(yes.choices), ...yes.means.map((line) => el('p', 'small means', line)), ...words, later);
  } else if ('options' in yes) {
    node.append(...words, ...yes.options.map(({ id, label, note, off, run }) => {
      const one = button(id, '', 'option', run);
      one.append(el('b', '', label), el('span', 'small', note));
      one.disabled = off === true;
      return one;
    }), later);
  } else {
    const go = button(yes.id, yes.label, 'main', yes.run);
    go.disabled = yes.off;
    node.append(...words, el('div', 'bar-buttons', later, go));
  }
  node.id = 'asked';
  return [node];
}

// ── Ничего не выбрано: что случилось ──

export function news(g: Game, main = true): HTMLElement[] {
  const rows = blockRows(recent(protocol(g))).reverse(); // свежее — сверху: лист короткий
  if (!rows.length) return [];
  const list = el('ul', 'news', ...rows);
  if (main) list.id = 'news';
  return [el('h2', '', 'Что нового'), list];
}

function latest(g: Game, look: Look): HTMLElement[] {
  const came = !look.reading && g.ask?.kind === 'turn' && g.ask.seat === ME ? arrivals(g) : [];
  const { bans } = district(g, ME);
  const rows = came.map(({ case: c, zone, crowded, settled }) => {
    const name = (z: number) => TABLES[g.players].zones[z]!;
    const home = settled ? 'законен, поселился у вас' : '«лишний» у вас';
    const to = zone !== null ? `в зону «${name(zone)}»` : crowded !== null ? `зона «${name(crowded)}» полна; ${home}` : home;
    const here: PlaceId = zone !== null ? { zone } : { seat: ME };
    const node = button(`came-${c.id}`, '', 'came', () => look.pick(here, settled ? null : c.id));
    node.append(beastPicture(g, c), el('span', '', el('b', '', caseText(g, c).name), el('span', 'small', to)), el('span', 'habits', ...c.habits.map((h) => habitPicture(h, zone === null && bans.includes(h)))));
    return el('li', '', node);
  });
  const list = el('ul', 'arrivals', ...rows);
  list.id = 'arrivals';
  const order = el('p', 'pointed-words', look.taken);
  order.id = 'takenOrder';
  order.setAttribute('role', 'status');
  return [el('div', 'panel-body', ...(look.taken ? [order] : []), ...look.advice.card, ...(rows.length ? [el('h2', '', 'Пришли в этом ходу'), list] : []), el('div', 'latest', ...news(g, false)))];
}

// ── Место: кто на нём ──

function tabs(g: Game, at: PlaceId, look: Look): HTMLElement {
  const { chosen, pick, gone, gather } = look;
  const here = button('tabPlace', '', 'tab tab-place', () => pick(at, null));
  here.append('seat' in at ? seatPicture(faceOf(g, at.seat), isAutomat(at.seat, g.players)) : zonePicture(placeName(g, at)), el('span', '', placeName(g, at)));
  here.setAttribute('aria-pressed', String(chosen.case === null));
  here.dataset.place = 'seat' in at ? `place-d${at.seat}` : `place-z${at.zone}`;
  const left = [...gone.values()].filter((one) => samePlace(one.place, at)).map((one) => one.was);
  return el('div', 'tabs', here, ...[...casesAt(g, at), ...left].map((c) => {
    const node = button(`tab-${c.id}`, '', gone.has(c.id) ? 'tab left' : 'tab', () => pick(at, c.id));
    node.append(beastPicture(g, c));
    node.setAttribute('aria-label', caseText(g, c).name);
    node.setAttribute('aria-pressed', String(gather ? gather.picked.includes(c.id) : chosen.case === c.id));
    node.disabled = gather !== null && !gather.fit.includes(c.id);
    return node;
  }));
}

function body(g: Game, at: PlaceId, look: Look): HTMLElement[] {
  const { chosen, gone } = look;
  const c = casesAt(g, at).find(({ id }) => id === chosen.case);
  if (c) return beastBody(g, at, c, look);
  const left = chosen.case === null ? undefined : gone.get(chosen.case);
  if (left) return [goneCard(caseText(g, left.was).name,{ ...left.left, height: 0 }, true)];
  if ('zone' in at) return zoneBody(g, at.zone, look);
  return at.seat === ME ? ownBody(g, look) : rivalBody(g, at.seat, look);
}

const chip = (habit: keyof typeof HABITS, banned: boolean): HTMLElement => {
  const node = el('span', banned ? 'habit-chip banned' : 'habit-chip', habitPicture(habit, banned), HABITS[habit].short);
  node.title = HABITS[habit].full;
  return node;
};

function beastBody(g: Game, at: PlaceId, c: Case, look: Look): HTMLElement[] {
  const { name, text } = caseText(g, c), mine = !('seat' in at) || at.seat === ME, { plan } = district(g, ME);
  const bans = 'seat' in at ? district(g, at.seat).bans : [];
  const lawful = neighbours(g, ME).filter((seat) => isLawful(district(g, seat), c)).map((seat) => place(seat, g));
  const bonus = mine ? planBonus(g, c) : 0, marks = mine ? look.trace.marks(c) : [];
  return [
    el('div', 'about',
      el('p', 'about-name', el('b', '', name), ' ', el('span', 'small', `подписей ${signsWords(c)}`),
        ...(c.extra ? [' ', el('span', 'chip mark', 'лишняя — от «Справки»')] : [])),
      el('p', 'habit-row', ...c.habits.map((h) => chip(h, bans.includes(h))),
        ...(mine && plan && c.habits.includes(plan) ? [el('span', 'chip planned', bonus ? `план ${signed(bonus)}` : 'в план')] : []), ...marks.map((mark) => el('span', 'chip mark', mark)),
        el('span', 'small', THICKNESS[c.thickness]!), el('b', 'worth', signed(caseValue(g, c) + jubileeValue(g, c))))),
    ...acts(look),
    ...(mine && lawful.length ? [el('p', 'small', `Законен у соседа: ${lawful.join(', ')}`)] : []),
    ...(text ? [el('p', 'card-text', text)] : []),
  ];
}

const bansRow = (g: Game, seat: number, added: string | null): HTMLElement => el('p', 'habit-row', el('span', 'small', 'Запреты:'),
  ...district(g, seat).bans.flatMap((h) => [chip(h, true), ...(h === added ? [el('span', 'chip mark', 'новый')] : [])]));

function vetoes(g: Game, seat: number): HTMLElement[] {
  const { veto } = district(g, seat), active = COURT.filter((card) => isVetoed(g, seat, card.veto)), frozen = frozenTill(g, seat);
  // Вето наложил не суд, а «Взыскание» — его карта и названа.
  const cause = (kind: VetoKind) => ((kind === 'force' || kind === 'meeting') && veto[kind] === frozen ? '. Взыскание «Выездные заморожены»' : '');
  return active.length ? [el('ul', 'vetoes', ...active.map((card) => el('li', '', el('b', '', card.title), ` — ${until(veto[card.veto]!, g.rules.quarters)}${cause(card.veto)}`)))] : [];
}

const branded = (): HTMLElement => el('p', 'owing', BRANDED);
// Обещанная подпись — на листе того, кому обещана; можно поставить сейчас — сказано как.
function owing(g: Game, seat: number): HTMLElement[] {
  const words = debtWords(g, seat);
  return words ? [el('p', 'owing', words), ...(payable(g) === seat ? [el('p', 'small', `Коснитесь ${byGender(seat, g, 'его', 'её')} дела — на карте или на вкладке`)] : [])] : [];
}

const forContracts = (g: Game, seat: number): number => ladderTotal(g.rules.ladders.contracts, district(g, seat).contracts);

function residents(g: Game, seat: number): HTMLElement[] {
  const { residents: list } = district(g, seat);
  return list.length ? [el('p', 'small', `Жильцы, законные — ${list.length}`), el('p', 'crowd', ...list.map((c) => {
    const node = el('span', '', beastPicture(g, c));
    node.title = caseText(g, c).name;
    return node;
  }))] : [];
}

function opened(trail: Papers, seat: number): HTMLElement[] {
  const last = trail.piles[seat]?.opened;
  return last ? [el('p', 'trace', `Сейф вскрыли в квартале ${last.quarter}, папок там было — ${last.entry.lost}`)] : [];
}

// Кто поселился по договору и до сих пор законен.
function settled(g: Game, seat: number): HTMLElement[] {
  const came = new Set(g.log.flatMap((e) => (e.kind === 'moved' && e.to === seat ? [e.case] : [])));
  const names = district(g, seat).residents.filter((c) => came.has(c.id)).map((c) => caseText(g, c).name);
  return names.length ? [el('p', 'small', `${names.length > 1 ? 'Поселились' : 'Поселился'} по договору: ${names.join(', ')}`)] : [];
}

// Что карта квартала сделала с участком.
function changed(trace: Traces, seat: number): HTMLElement[] {
  const { lines, seals } = trace.district(seat), fewer = seat === ME ? trace.fewerActions : 0;
  return [...(seals ? [`Карта квартала: печати ${signed(seals)}`] : []), ...(fewer ? [`Карта квартала: действия ${signed(-fewer)}`] : []), ...lines]
    .map((line) => el('p', 'trace', line));
}

const facts = (list: readonly (readonly [string, number])[]): HTMLElement =>
  el('p', 'facts', ...list.map(([label, n]) => el('span', 'fact', `${label} `, el('b', '', count(n)))));

function ownBody(g: Game, look: Look): HTMLElement[] {
  const me = district(g, ME), { trace, trail } = look, { report, safe } = trail.piles[ME]!, { planCases, planGain } = g.rules.numbers;
  const pile = (title: string, list: Papers['folders']) => [el('p', '', title), ...(list.length ? [el('ul', 'records', ...list.map((f) => el('li', '', f.text)))] : [])];
  const ownPapers = (): HTMLElement => {
    const node = el('div', 'papers', el('h3', '', `Приписки: в годовой отчёт ${signed(ladderTotal(g.rules.ladders.folders, me.folders + me.safe))}`),
      ...(me.folders ? pile(`В отчёте, на виду — ${me.folders}`, report) : []),
      ...(me.doors ? pile(`В сейфе — ${me.safe} из ${g.rules.numbers.safeCapacity}. Соперники видят: дверь закрывали — ${me.doors}`, safe) : []));
    node.id = 'papers';
    return node;
  };
  return [
    // Чей участок достался — видно по лицу: начальник здесь — сам игрок.
    el('div', 'chief', chiefPicture(CHIEFS[faceOf(g, ME)]!)!, bansRow(g, ME, trace.district(ME).added)),
    ...ownHand(g, look.orders), ...acts(look),...(me.branded ? [branded()] : []),
    ...(me.plan ?[el('p', '', look.planned ? `План ${signed(look.planned)}. Новый: ` : 'План: ', el('b', '', `«${HABITS[me.plan].short}»`),
      ` — убыли ${me.planDone} из ${planCases}, даст ${signed(planGain)}`)] : []),
    ...changed(trace, ME), ...vetoes(g, ME),
    facts([['Договоры', me.contracts], ['За них в отчёт', forContracts(g, ME)], ['Вымпелы подряд', me.streak]]),
    ...(me.folders || me.doors ? [ownPapers()] : []),
    ...opened(trail, ME), ...settled(g, ME), ...residents(g, ME),
  ];
}

function rivalBody(g: Game, seat: number, look: Look): HTMLElement[] {
  const d = district(g, seat), { doors, folders } = safeView(g, ME, seat), at = side(g, ME, seat), automat = isAutomat(seat, g.players);
  const name = chief(seat, g), face = automat ? null : chiefPicture(CHIEFS[faceOf(g, seat)]!), away = GUESTS[seat]?.away;
  return [
    // Лицо — сбоку от двух строк: высоты листа не отнимает.
    el('div', 'chief', ...(face ? [face] : []), el('div', 'chief-words',
      el('p', '', el('b', '', name), automat ? ' — автомат: принимает за печать, сам не ходит' : GUESTS[seat] ? ` — ${place(seat, g)}${away === 'bot' ? ', отошёл: ходит бот' : away ? ', связи нет' : ''}` : '', ...(at ? [' ', el('span', 'side', at)] : [])),
      bansRow(g, seat, look.trace.district(seat).added))),
    ...owing(g, seat), ...rivalHand(g, seat), ...acts(look),
    ...(automat || !g.rules.options.notes ? [] : d.branded ? [branded()] : [el('p', 'word', neighbourWord(g, seat))]),
    ...changed(look.trace, seat), ...vetoes(g, seat),
    ...(automat ? [] : [facts([['Баллы', d.points], ['Печати', d.seals], ['Открытые дела', d.open.length], ['Вымпелы подряд', d.streak], ['Договоры', d.contracts],
      ['Папки в отчёте', d.folders], ['Дверь закрывали', doors], ...(folders === null ? [] : [['В сейфе', folders] as const])])]),
    ...opened(look.trail, seat), ...settled(g, seat), ...residents(g, seat),
  ];
}

function zoneBody(g: Game, z: number, look: Look): HTMLElement[] {
  const emptied = look.trace.zone(z);
  return [
    el('p', '', g.zones[z]!.length ? 'Здесь «лишние» все; подписать может любой участок.' : 'Пусто. Дела сюда приходят с картами.'),
    ...acts(look), ...(emptied ? [el('p', 'trace', emptied)] : []),
  ];
}

// ── Действия ──

function acts({ acts: list, extra }: Look): HTMLElement[] {
  const played = extra ? [el('p', 'extra-special', ...withPictures(`«${cardOf('backdate').title}»: ${extra}`))] : [];
  if (!list.length) return played;
  const reasons = new Map<string, string[]>();
  for (const { why, label } of list) if (why) reasons.set(why, [...(reasons.get(why) ?? []), label]);
  return [
    ...played,
    // Пять в ряд на телефоне не встают: последнее — «Командировка» — ниже.
    el('div', list.length > 4 ? 'acts-row many' : 'acts-row', ...list.map((act) => {
      const node = button(act.id, '', act.main ? 'act main' : 'act', act.run);
      node.append(typeof act.icon === 'string' ? actPicture(act.icon) : orderPicture(act.icon.order), el('span', '', act.label));
      node.disabled = act.why !== null && !act.open;
      if (act.why) node.title = act.why;
      return node;
    })),
    ...[...reasons].map(([why, labels]) => el('p', 'small why', labels.length === list.length ? why : `${labels.join(', ')}: ${why}`)),
  ];
}
