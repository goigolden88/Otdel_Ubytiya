// Суд после неудачного выезда, последствия неудачного собрания и самовывоза. Открытая карта
// возвращается в колоду. Проигрывает всегда отдел, зверь — никогда.

export type VetoKind = 'force' | 'meeting' | 'move' | 'sign';

export const COURT: readonly { veto: VetoKind; count: number; title: string; text: string }[] = [
  { veto: 'force',   count: 1, title: 'Вето на выезды', text: 'Мегафон — вещественное доказательство.' },
  { veto: 'meeting', count: 1, title: 'Вето на сборы', text: 'Кворум был, помещения не было. Самовывоз — тоже сбор.' },
  { veto: 'move',    count: 1, title: 'Вето на переселения', text: 'Чемодан признан ненадлежащим.' },
  { veto: 'sign',    count: 1, title: 'Одна подпись за ход', text: 'Остальные — при нотариусе. Он в отпуске.' },
];

// Выпала чистая 1: зверь выиграл дело и остаётся.
export const CASE_LOST = { title: 'Зверь выиграл дело', text: 'Остаётся. Просит отдел не шуметь.' } as const;

// Самовывоз: добровольцы выносят картотеку. Нет бумаги — нет дела.
export const RAID = {
  title: 'Самовывоз картотеки',
  done: { title: 'Вынесли всё', text: 'Дел нет — выселять некого.' },
  failed: { title: 'Вынесли отдел', text: 'Картотека на месте, стула нет.' },
} as const;

export type ConsequenceKind =
  | 'fee1'       // малый штраф
  | 'fee2'       // большой
  | 'seal'       // −1 печать; печатей нет — малый штраф
  | 'thicker'    // самое ценное дело собрания: +1 подпись, но не больше трёх
  | 'action'     // −1 действие в следующий ход
  | 'neighbour'  // малый штраф, следующему участку — столько же баллов
  | 'nothing';

export const CONSEQUENCES: readonly { kind: ConsequenceKind; count: number; title: string; text: string }[] = [
  { kind: 'fee1',      count: 2, title: 'Замечание в журнале', text: 'Журнал замечаний ведёт тот, кому замечание.' },
  { kind: 'fee2',      count: 1, title: 'Комиссия жильцов', text: 'Проверяют отдел. Начали с чердака.' },
  { kind: 'seal',      count: 2, title: 'Печать взяли на память', text: 'Протокол скреплён. Печать — в протоколе.' },
  { kind: 'thicker',   count: 2, title: 'Дело распухло', text: 'Подшит протокол собрания.' },
  { kind: 'action',    count: 1, title: 'Повестка продолжается', text: 'Ключ от чердака ищут и завтра.' },
  { kind: 'neighbour', count: 1, title: 'Благодарность не туда', text: 'Объявлена соседнему отделу.' },
  { kind: 'nothing',   count: 1, title: 'Обошлось', text: 'Забыли, зачем собрались.' },
];
