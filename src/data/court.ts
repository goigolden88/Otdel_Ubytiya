// Суд после неудачного выезда и последствия неудачного собрания. Открытая карта
// возвращается в колоду. Проигрывает всегда отдел, зверь — никогда.

export type VetoKind = 'force' | 'meeting' | 'move' | 'sign';

export const COURT: readonly { veto: VetoKind; count: number; title: string; text: string }[] = [
  { veto: 'force',   count: 1, title: 'Вето на выезды', text: 'Мегафон — вещественное доказательство.' },
  { veto: 'meeting', count: 1, title: 'Вето на собрания', text: 'Кворум был, помещения не было.' },
  { veto: 'move',    count: 1, title: 'Вето на переселения', text: 'Чемодан признан ненадлежащим.' },
  { veto: 'sign',    count: 1, title: 'Одна подпись за ход', text: 'Остальные — при нотариусе. Он в отпуске.' },
];

// Выпала чистая 1: зверь выиграл дело и остаётся.
export const CASE_LOST = { title: 'Зверь выиграл дело', text: 'Остаётся. Просит отдел не шуметь.' } as const;

export type ConsequenceKind =
  | 'fee1'       // −1 балл
  | 'fee2'       // −2 балла
  | 'seal'       // −1 печать; печатей нет — −1 балл
  | 'thicker'    // самое ценное дело собрания: +1 подпись
  | 'action'     // −1 действие в следующий ход
  | 'neighbour'  // −1 балл, следующему участку +1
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
