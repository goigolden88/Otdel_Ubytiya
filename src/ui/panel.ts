// Лист под картой: что выбрано на ней — место, зверь или ничего — и что с этим можно
// сделать. Сам ничего не решает: действия и причины отказа приносит поле (game.ts).

import { COURT } from '../data/court.ts';
import { HABITS } from '../data/habits.ts';
import { TABLES } from '../data/tables.ts';
import { ME } from '../party.ts';
import { ladderTotal } from '../rules/ladder.ts';
import { caseValue, district, isLawful, isVetoed, jubileeValue, neighbours } from '../rules/state.ts';
import type { Case, Game } from '../rules/types.ts';
import { safeView } from '../rules/view.ts';
import { beastPicture } from './beasts.ts';
import { goneCard, THICKNESS, type Gone } from './case.ts';
import { button, el } from './dom.ts';
import { casesAt, placeName, samePlace, type Chosen, type PlaceId } from './map/board.ts';
import { actPicture, habitPicture, seatPicture, zonePicture, type ActIcon } from './map/pictures.ts';
import { arrivals, blockRows, protocol, recent } from './protocol.ts';
import type { Papers } from './papers.ts';
import type { Traces } from './quarter.ts';
import { caseText, chief, count, isAutomat, place, side, signed, until } from './words.ts';

export interface Act { id: string; icon: ActIcon; label: string; note?: string; why: string | null; main?: boolean; open?: boolean; run(): void }

export interface Look {
  chosen: Chosen;
  acts: readonly Act[];
  trace: Traces;
  trail: Papers;
  gone: ReadonlyMap<number, { was: Case; left: Gone; place: PlaceId }>;
  pick(place: PlaceId | null, caseId: number | null): void;
}

export function panel(g: Game, look: Look): HTMLElement[] {
  const { place: at } = look.chosen;
  if (!at) return latest(g, look);
  return [tabs(g, at, look), el('div', 'panel-body', ...body(g, at, look))];
}

// ── Ничего не выбрано: что случилось ──

export function news(g: Game, main = true): HTMLElement[] {
  const rows = blockRows(recent(protocol(g)));
  if (!rows.length) return [];
  const list = el('ul', 'news', ...rows);
  if (main) list.id = 'news';
  return [el('h2', '', 'Что нового'), list];
}

function latest(g: Game, look: Look): HTMLElement[] {
  const came = g.ask?.kind === 'turn' && g.ask.seat === ME ? arrivals(g) : [];
  const { bans } = district(g, ME);
  const rows = came.map(({ case: c, zone, crowded, settled }) => {
    const name = (z: number) => TABLES[g.players].zones[z]!;
    const home = settled ? 'законен, поселился у вас' : '«лишний» у вас';
    const to = zone !== null ? `в зону «${name(zone)}»` : crowded !== null ? `«${name(crowded)}» полна; ${home}` : home;
    const here: PlaceId = zone !== null ? { zone } : { seat: ME };
    const node = button(`came-${c.id}`, '', 'came', () => look.pick(here, settled ? null : c.id));
    node.append(beastPicture(c), el('span', '', el('b', '', caseText(c).name), el('span', 'small', to)), el('span', 'habits', ...c.habits.map((h) => habitPicture(h, zone === null && bans.includes(h)))));
    return el('li', '', node);
  });
  const list = el('ul', 'arrivals', ...rows);
  list.id = 'arrivals';
  return [el('div', 'panel-body', ...(rows.length ? [el('h2', '', 'Пришли в этом ходу'), list] : []), el('div', 'latest', ...news(g, false)))];
}

// ── Место: кто на нём ──

function tabs(g: Game, at: PlaceId, look: Look): HTMLElement {
  const { chosen, pick, gone } = look;
  const here = button('tabPlace', '', 'tab tab-place', () => pick(at, null));
  here.append('seat' in at ? seatPicture(at.seat, isAutomat(at.seat, g.players)) : zonePicture(placeName(g, at)), el('span', '', placeName(g, at)));
  here.setAttribute('aria-pressed', String(chosen.case === null));
  const left = [...gone.values()].filter((one) => samePlace(one.place, at)).map((one) => one.was);
  return el('div', 'tabs', here, ...[...casesAt(g, at), ...left].map((c) => {
    const node = button(`tab-${c.id}`, '', gone.has(c.id) ? 'tab left' : 'tab', () => pick(at, c.id));
    node.append(beastPicture(c));
    node.setAttribute('aria-label', caseText(c).name);
    node.setAttribute('aria-pressed', String(chosen.case === c.id));
    return node;
  }));
}

function body(g: Game, at: PlaceId, look: Look): HTMLElement[] {
  const { chosen, gone } = look;
  const c = casesAt(g, at).find(({ id }) => id === chosen.case);
  if (c) return beastBody(g, at, c, look);
  const left = chosen.case === null ? undefined : gone.get(chosen.case);
  if (left) return [goneCard(left.was, { ...left.left, height: 0 }, true)];
  if ('zone' in at) return zoneBody(g, at.zone, look);
  return at.seat === ME ? ownBody(g, look) : rivalBody(g, at.seat, look);
}

const chip = (habit: keyof typeof HABITS, banned: boolean): HTMLElement => {
  const node = el('span', banned ? 'habit-chip banned' : 'habit-chip', habitPicture(habit, banned), HABITS[habit].short);
  node.title = HABITS[habit].full;
  return node;
};

function beastBody(g: Game, at: PlaceId, c: Case, look: Look): HTMLElement[] {
  const { name, text } = caseText(c), mine = !('seat' in at) || at.seat === ME, { plan } = district(g, ME);
  const bans = 'seat' in at ? district(g, at.seat).bans : [];
  const lawful = neighbours(g, ME).filter((seat) => isLawful(district(g, seat), c)).map((seat) => place(seat, g.players));
  const marks = mine ? look.trace.marks(c) : [];
  return [
    el('div', 'about',
      el('p', 'about-name', el('b', '', name), ' ', el('span', 'small', `${THICKNESS[c.thickness]}, подписей ${c.signs} из ${c.thickness}`), el('b', 'worth', signed(caseValue(g, c) + jubileeValue(g, c)))),
      el('p', 'habit-row', ...c.habits.map((h) => chip(h, bans.includes(h))),
        ...(mine && plan && c.habits.includes(plan) ? [el('span', 'chip planned', 'в план')] : []), ...marks.map((mark) => el('span', 'chip mark', mark)))),
    ...acts(look.acts),
    ...(mine && lawful.length ? [el('p', 'small', `Законен у соседа: ${lawful.join(', ')}`)] : []),
    ...(text ? [el('p', 'card-text', text)] : []),
  ];
}

const bansRow = (g: Game, seat: number, added: string | null): HTMLElement => el('p', 'habit-row', el('span', 'small', 'Запреты:'),
  ...district(g, seat).bans.flatMap((h) => [chip(h, true), ...(h === added ? [el('span', 'chip mark', 'новый')] : [])]));

function vetoes(g: Game, seat: number): HTMLElement[] {
  const { veto } = district(g, seat), active = COURT.filter((card) => isVetoed(g, seat, card.veto));
  return active.length ? [el('ul', 'vetoes', ...active.map((card) => el('li', '', el('b', '', card.title), ` — ${until(veto[card.veto]!, g.rules.quarters)}`)))] : [];
}

const forContracts = (g: Game, seat: number): number => ladderTotal(g.rules.ladders.contracts, district(g, seat).contracts);

function residents(g: Game, seat: number): HTMLElement[] {
  const { residents: list } = district(g, seat);
  return list.length ? [el('p', 'small', `Жильцы, законные — ${list.length}`), el('p', 'crowd', ...list.map((c) => {
    const node = el('span', '', beastPicture(c));
    node.title = caseText(c).name;
    return node;
  }))] : [];
}

function opened(trail: Papers, seat: number): HTMLElement[] {
  const last = trail.piles[seat]?.opened;
  return last ? [el('p', 'trace', `Сейф вскрыли в квартале ${last.quarter}, папок там было — ${last.entry.lost}`)] : [];
}

const facts = (list: readonly (readonly [string, number])[]): HTMLElement =>
  el('p', 'facts', ...list.map(([label, n]) => el('span', 'fact', `${label} `, el('b', '', count(n)))));

function ownBody(g: Game, look: Look): HTMLElement[] {
  const me = district(g, ME), { trace, trail } = look, { report, safe } = trail.piles[ME]!, { planCases, planGain } = g.rules.numbers;
  const pile = (title: string, list: Papers['folders']) => [el('p', '', title), ...(list.length ? [el('ul', 'records', ...list.map((f) => el('li', '', f.text)))] : [])];
  return [
    bansRow(g, ME, trace.district(ME).added),
    ...acts(look.acts),
    ...(me.plan ? [el('p', '', 'План: ', el('b', '', `«${HABITS[me.plan].short}»`), ` — убыли ${me.planDone} из ${planCases}, даст ${signed(planGain)}`)] : []),
    ...trace.district(ME).lines.map((line) => el('p', 'trace', line)), ...vetoes(g, ME),
    facts([['Договоры', me.contracts], ['За них в отчёт', forContracts(g, ME)], ['Вымпелы подряд', me.streak]]),
    ...(me.folders || me.doors ? [el('div', 'papers', el('h3', '', `Приписки: в годовой отчёт ${signed(ladderTotal(g.rules.ladders.folders, me.folders + me.safe))}`),
      ...(me.folders ? pile(`В отчёте, на виду — ${me.folders}`, report) : []),
      ...(me.doors ? pile(`В сейфе — ${me.safe} из ${g.rules.numbers.safeCapacity}. Соперники видят: дверь закрывали — ${me.doors}`, safe) : []))] : []),
    ...opened(trail, ME), ...residents(g, ME),
  ];
}

function rivalBody(g: Game, seat: number, look: Look): HTMLElement[] {
  const d = district(g, seat), { doors, folders } = safeView(g, ME, seat), at = side(g, ME, seat), automat = isAutomat(seat, g.players);
  return [
    el('p', '', el('b', '', chief(seat, g.players)), automat ? ' — автомат: принимает за печать, сам не ходит' : '', ...(at ? [' ', el('span', 'side', at)] : [])),
    bansRow(g, seat, look.trace.district(seat).added),
    ...acts(look.acts),
    ...look.trace.district(seat).lines.map((line) => el('p', 'trace', line)), ...vetoes(g, seat),
    ...(automat ? [] : [facts([['Баллы', d.points], ['Печати', d.seals], ['Открытые дела', d.open.length], ['Вымпелы подряд', d.streak], ['Договоры', d.contracts],
      ['Папки в отчёте', d.folders], ['Дверь закрывали', doors], ...(folders === null ? [] : [['В сейфе', folders] as const])])]),
    ...opened(look.trail, seat), ...residents(g, seat),
  ];
}

function zoneBody(g: Game, z: number, look: Look): HTMLElement[] {
  const emptied = look.trace.zone(z);
  return [
    el('p', '', g.zones[z]!.length ? 'Здесь «лишние» все; подписать может любой участок.' : 'Пусто. Дела сюда приходят с картами.'),
    ...acts(look.acts), ...(emptied ? [el('p', 'trace', emptied)] : []),
  ];
}

// ── Действия ──

function acts(list: readonly Act[]): HTMLElement[] {
  if (!list.length) return [];
  const reasons = new Map<string, string[]>();
  for (const { why, label } of list) if (why) reasons.set(why, [...(reasons.get(why) ?? []), label]);
  return [
    el('div', 'acts-row', ...list.map((act) => {
      const node = button(act.id, '', act.main ? 'act main' : 'act', act.run);
      node.append(actPicture(act.icon), el('span', '', act.label));
      node.disabled = act.why !== null && !act.open;
      if (act.why) node.title = act.why;
      return node;
    })),
    ...[...reasons].map(([why, labels]) => el('p', 'small why', labels.length === list.length ? why : `${labels.join(', ')}: ${why}`)),
  ];
}
