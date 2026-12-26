// Все числа правил — одной таблицей. Источник — docs/Правила.md; сверяются с
// расчётом tools/etalon.json тестом tests/numbers.test.ts: поправил число здесь —
// поправь в tools/sim.py и пересчитай эталон (npm run etalon).

export const NUMBERS = {
  // Участок и дела
  bansPerDistrict: 2,
  casesPerTurn: 2,
  zoneShare: 0.45,            // доля дел, у которых на карте напечатана зона
  zoneCapacity: 2,            // не поместилось — едет на участок того, кто открыл
  startCases: 2,
  thicknessDraw: [1, 2, 2, 3, 3],
  maxThickness: 4,            // «дело распухло»
  caseValue: { 1: 2, 2: 3, 3: 5, 4: 5 } as Readonly<Record<number, number>>,
  thickFrom: 3,               // с этой толщины дело — толстое

  // Ход
  actionsPerTurn: 3,
  startSeals: 1,
  sealsPerQuarter: 1,
  maxSeals: 4,

  // Кубик
  successFrom: 5,             // чистая 1 — всегда провал
  sealsPerRoll: 1,
  forceBonus: 3,              // «за рекордный срок»
  courtFee: 1,
  meetingCases: 2,
  meetingMaxThickness: 2,

  // Переселение
  moveCut: 2,
  moveMinimum: 1,
  hostGain: 1,
  hostPerQuarter: 1,

  // Приписки и проверка
  auditFrom: 6,               // бросок + папки сверх первой
  auditFee: 1,
  complaintGain: 2,
  complaintFee: 1,

  // Личный план
  planCases: 2,
  planGain: 3,

  // Вымпел и конец партии
  openCasesForPennant: 1,
  openCaseFee: 1,
  sealsCounted: 3,
} as const;

// Лестницы путей: сколько даёт первая, вторая… ступень; последнее число — для всех следующих.
export const LADDERS = {
  pennants: [0, 3, 5, 7, 8],
  contracts: [0, 0, 1, 2, 3],
  folders: [2, 5, 8, 10, 11],
} as const;
