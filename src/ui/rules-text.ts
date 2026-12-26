// «Правила» словами: те же, что в docs/Правила.md, только короче. Экрана здесь нет; все
// числа — из таблиц, которые дали: поменялась таблица — поменялся текст.

import type { Table } from '../data/tables.ts';
import type { Options } from '../data/options.ts';
import type { Ladders, Numbers } from '../rules/types.ts';
import { plural, points } from './words.ts';

export interface RulesSection {
  id: string;
  title: string;
  folded: boolean;                          // свёрнута: раскрывают нажатием
  lines: readonly string[];
  rows?: readonly (readonly [name: string, price: string, gives: string])[]; // действия
}

export function specialsWords({ specialsPerTurn }: Options): string {
  if (specialsPerTurn >= Number.MAX_SAFE_INTEGER) return 'без предела, пока есть действия';
  return specialsPerTurn === 1 ? 'одно за ход' : `не больше ${specialsPerTurn} за ход`;
}

// «0, 3, 5, дальше по 8»: последнее число лестницы — для всех следующих ступеней.
export function ladderWords(ladder: readonly number[]): string {
  const steps = ladder.slice();
  while (steps.length > 1 && steps[steps.length - 1] === steps[steps.length - 2]) steps.pop();
  const last = steps.pop();
  return steps.length ? `${steps.join(', ')}, дальше по ${last}` : `всегда по ${last}`;
}

const actions = (n: number): string => `${n} ${plural(n, 'действие', 'действия', 'действий')}`;

function winLine({ instantWin }: Options): string {
  if (!instantWin) return 'Побеждает лучший годовой отчёт — у кого больше баллов.';
  const { contracts, pennants, folders, forced } = instantWin;
  const paths = [
    ...(contracts ? [`договоров — ${contracts}`] : []),
    ...(pennants ? [`вымпелов подряд — ${pennants}`] : []),
    ...(folders ? [`папок приписок — ${folders}`] : []),
    ...(forced ? [`удачных выездов — ${forced}`] : []),
  ];
  return `Победа сразу, кто первым наберёт: ${paths.join(' или ')}. Никто не набрал — решает годовой отчёт, сумма баллов.`;
}

const WHO = ['вдвоём', 'втроём', 'вчетвером', 'впятером', 'вшестером'];

export function rulesText(
  n: Numbers, ladders: Ladders, tables: Readonly<Record<number, Table>>, options: Options,
): readonly RulesSection[] {
  const hero = options.courtHero;
  return [
    { id: 'goal', title: 'Цель', folded: false, lines: [
      'Зверь с привычкой, запрещённой на вашем участке, — «лишний». Добейтесь, чтобы он убыл.',
      winLine(options),
    ] },

    { id: 'turn', title: 'Ход', folded: false, lines: [
      `Каждый квартал: всем +${n.sealsPerQuarter} ${plural(n.sealsPerQuarter, 'печать', 'печати', 'печатей')} `
        + `(хранят не больше ${n.maxSeals}) и карта события; в последнем вместо неё — годовая сверка.`,
      `В свой ход открываются ${n.casesPerTurn} ${plural(n.casesPerTurn, 'новое дело', 'новых дела', 'новых дел')}: `
        + 'законный зверь селится, «лишний» — к вам или в зону.',
      `В зоне «лишние» все, подписывать может каждый; мест в зоне — ${n.zoneCapacity}, не поместилось — к вам.`,
      `Потом — действия, ${n.actionsPerTurn} за ход, на дела своего участка и зон. Всё, кроме подписи, — особое действие, `
        + `${specialsWords(options)}. Действия можно не тратить.`,
    ] },

    { id: 'actions', title: 'Действия', folded: true, rows: [
      ['Подпись', actions(1), 'Подписей нужно по толщине дела. Собраны все — зверь убыл. Баллы — '
        + `${n.caseValue[1]}, ${n.caseValue[2]} или ${n.caseValue[3]}, тому, кто подписал последним.`],
      ['Выезд без бумаг · особое', actions(1), `Бросок. Успех — дело закрыто сразу: его баллы и +${n.forceBonus}. Провал — суд.`],
      ['Собрание жильцов · особое', actions(1), `Бросок. До ${n.meetingCases} ${plural(n.meetingCases, 'дела', 'дел', 'дел')} в одном месте, `
        + `толщиной не больше ${n.meetingMaxThickness}. Провал — карта последствия.`],
      ['Самовывоз картотеки · особое', actions(n.raidActions), `Бросок. Все дела участка и одной зоны: +${n.raidCaseGain} за дело, `
        + `за толстое ещё +${n.raidThickGain}. Провал — ${points(-n.raidFee)}, все печати, подписи на этих делах, `
        + `−${actions(n.raidFewerActions)} в следующий ход, а если дверь закрывали — вскрыт сейф.`],
      ['Переселение · особое', actions(1), `Дело — соседу, у которого зверь законен и который согласен. Вам баллы дела `
        + `−${n.moveCut} (не меньше ${n.moveMinimum}) и договор, соседу +${n.hostGain}. Сосед принимает дел в квартал: ${n.hostPerQuarter}. `
        + 'Он вправе отказать или попросить печать.'],
      ['Приписка · особое', `даром или ${actions(n.safeActions)}`, `Папка в отчёт — даром и на виду. Или закрыть дверь за действие: `
        + `папка ложится в сейф, а может, и нет. В сейфе — не больше ${n.safeCapacity}.`],
      ['Кляуза · особое', actions(1), `На отчёт соперника: удалась — вам +${n.complaintGain}, нет — ${points(-n.complaintFee)}. `
        + `На сейф, если дверь закрывали: +${n.safeGain} за каждую найденную папку, мимо — ${points(-n.complaintFee)}, `
        + `сейф пуст — ещё и хозяину +${n.safeSorry}.`],
      ['Переслать · особое', actions(1), 'Дело из зоны — соседу, у которого зверь «лишний». Баллов нет, у соседа открытое дело.'],
    ], lines: [
      `Личный план: убывших с названной в нём привычкой — ${n.planCases}, и вам +${n.planGain} и новый план.`,
      'Вдвоём есть «Смежник» — участок-автомат: принимает только законных и только за печать.',
    ] },

    { id: 'die', title: 'Кубик', folded: true, lines: [
      `Успех — столько или больше: выезд и риск квартала — ${n.successFrom}, кляуза на сейф — ${n.safeFrom}, `
        + `собрание — ${n.meetingFrom}, самовывоз — ${n.raidFrom}. Чистая 1 — всегда провал.`,
      `До броска: каждая подпись на закрываемых делах даёт +1; самовывозу — не больше +${n.raidSigns}.`,
      `После броска: печать даёт +1, за бросок — не больше ${n.sealsPerRoll}. Чистую 1 она не спасает.`,
      `Суд после выезда: ${points(-n.courtFee)}, подписи на деле сгорают, а ${hero ? `${hero.name}, ${hero.role},` : 'суд'} `
        + 'накладывает вето: на выезды, на сборы, на переселения или на вторую подпись за ход.',
      `Вето — этот квартал и ещё ${n.vetoQuarters} ${plural(n.vetoQuarters, 'квартал', 'квартала', 'кварталов')}. `
        + `После чистой 1 — этот и ещё ${n.vetoQuartersLost}, а зверь выиграл дело и остаётся.`,
      `Провал собрания — карта: штраф ${points(-n.consequenceFee)} или ${points(-n.consequenceBigFee)}, минус печать, `
        + `дело толще, −${actions(n.consequenceActions)} в следующий ход, балл соседу — или обойдётся.`,
    ] },

    { id: 'paths', title: 'Четыре пути', folded: true, lines: [
      `Рекорды — выезды, собрания, самовывозы: +${n.forceBonus} за каждый выезд, самовывоз закрывает всё сразу.`,
      `Образцовый участок — вымпел за ход без особых действий (кляуза можно), если открытых дел на участке не больше ${n.openCasesForPennant}. `
        + `За вымпелы подряд по порядку: ${ladderWords(ladders.pennants)}. Пропуск — снова с начала.`,
      `Освоение — договоры с соседями. За каждый по порядку, в конце года: ${ladderWords(ladders.contracts)}.`,
      `Приписки — папки из отчёта и сейфа вместе. За каждую по порядку, в конце года: ${ladderWords(ladders.folders)}.`,
      `Проверка отчёта: бросок плюс папки отчёта сверх первой — ${n.auditFrom} и больше: поймали. Долой половину папок `
        + `и ${points(-n.auditFee)}. Набралось ровно ${n.auditFrom}, а на кубике меньше ${n.auditSure} — можно отбиться печатью.`,
      `Сейф вскрывают кляуза на сейф, чистая ${n.auditSure} на любой проверке и свой неудачный самовывоз: все папки `
        + `пропали, по −${n.safeFee} за каждую.`,
    ] },

    { id: 'end', title: 'Конец партии', folded: true, lines: [
      `Кварталов: ${Object.values(tables).map((t, i) => `${WHO[i]!} — ${t.quarters}`).join(', ')}.`,
      'В последнем — годовая сверка: проверка всем, у кого есть папки в отчёте или кто закрывал дверь.',
      `После года: −${n.openCaseFee} за открытое дело на участке, +1 за печать (считают не больше ${n.sealsCounted}), `
        + 'лестницы договоров и папок.',
      'Поровну — у кого больше убывших, затем печатей, затем жребий.',
    ] },
  ];
}
