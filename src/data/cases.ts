// Тексты дел. Толщина и место — случай партии, на текст не влияют; пара привычек
// выбирает строку. Пар пятнадцать, здесь — четыре из концепта, остальные добавит
// задача о текстах; нет строки — дело показывается без неё.

import type { Habit } from './habits.ts';

export interface CaseText { name: string; habits: readonly [Habit, Habit]; text: string }

export const CASES: readonly CaseText[] = [
  { name: 'гр. Ежов',    habits: ['sleep', 'stock'],   text: 'Опись съел.' },
  { name: 'гр. Тетерев', habits: ['whistle', 'moult'], text: 'Ждёт поезда, который отменили вы.' },
  { name: 'гр. Лось',    habits: ['tail', 'burrow'],   text: 'Предъявить отказался.' },
  { name: 'гр. Бобров',  habits: ['stock', 'burrow'],  text: 'Плотина есть в плане, плана нет.' },
];
