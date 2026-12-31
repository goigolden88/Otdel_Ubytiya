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
  maxThickness: 3,            // толще дело не распухает
  caseValue: { 1: 2, 2: 3, 3: 5 } as Readonly<Record<number, number>>,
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
  vetoQuarters: 1,            // вето суда: этот квартал и ещё столько
  vetoQuartersLost: 2,        // …если зверь выиграл дело

  // Собрание жильцов и его последствия
  meetingFrom: 4,
  meetingCases: 2,
  meetingMaxThickness: 2,
  consequenceFee: 1,
  consequenceBigFee: 2,       // «Комиссия жильцов»
  consequenceActions: 1,

  // Самовывоз картотеки
  raidFrom: 6,
  raidActions: 2,
  raidSigns: 3,               // больше подписей к броску не прибавить
  raidCaseGain: 2,            // за каждое вынесенное дело: описи нет, полной цены тоже
  raidThickGain: 1,           // …и ещё за толстое
  raidFee: 3,
  raidFewerActions: 1,        // вынесли стул начальника

  // События
  eventSeals: 1,
  eventFewerActions: 1,
  jubileeGain: 1,

  // Переселение
  moveCut: 2,
  moveMinimum: 1,
  hostGain: 1,
  hostPerQuarter: 1,

  // Расписка (У-21, У-24): в партиях, начатых до неё, выключена ключом options.notes
  noteCut: 0,                 // под расписку — вместо moveCut
  suitFee: 3,                 // иск: слово не сдержано
  suitGain: 1,                // …обманутому
  suitLastFee: 1,             // …в последнем квартале — ещё столько вместо карты
  penaltyFee: 1,              // «Взыскание»: печати нет или премия ушла потерпевшему
  penaltyGain: 1,             // …потерпевшему
  penaltyVetoQuarters: 1,     // …выездные заморожены: этот квартал и ещё столько

  // Приказы (У-27…У-30): включает их ключ options.cards. Сколько карт каждого вида — в orders.ts
  handLimit: 2,               // на руке не больше: полна — приказ не берут
  boardSize: 3,               // открыто на Доске
  orderQuarters: [2, 4, 6],   // когда берут
  backdateFee: 2,             // «Задним числом»: за второе особое действие
  tripSigns: 1,               // «Командировка»: подписей соседа на деле; ответная — одна, по расписке
  certificateSigns: 1,        // «Справка о справке»: своё дело толще, чужому — лишних подписей
  voidSeals: 1,               // «Утратило силу», а снимать нечего
  candyCut: 2,                // «Коробка конфет»: баллы дела меньше, как при обычном переселении
  candySeals: 1,              // …соседу, из запаса
  seizeSeals: 1,              // «Выемка»: тому, у кого изъяли, из запаса

  // Приписки и проверка
  auditFrom: 6,               // бросок + папки отчёта сверх первой
  auditSure: 6,               // чистая 6: не отбиться печатью, и сейф найден
  auditFee: 1,
  safeActions: 1,
  safeCapacity: 3,
  safeFrom: 5,                // жалоба на сейф: бросок жалобщика
  safeFee: 3,                 // за каждую папку вскрытого сейфа
  safeGain: 3,                // …и столько же за каждую — жалобщику
  safeSorry: 1,               // сейф вскрыли по жалобе, а он пуст: хозяину — извинения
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
  contracts: [1, 1, 3, 3, 2],
  folders: [2, 6, 13, 15, 15],
} as const;
