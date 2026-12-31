// Поле на 2–6 игроков. Соседство — кольцо: участок граничит с предыдущим и
// следующим; переселить и переслать можно только соседу. Вдвоём в кольцо
// третьим встаёт автомат «Смежник».

export interface Table {
  quarters: number;
  zones: readonly string[];
  smezhnik: boolean;
  minutes: number;            // прикидка длины из расчёта
  usual: number;              // сколько баллов обычно у победителя: замер tools/intrigue.mjs без приказов, до пяти
}

export type Players = 2 | 3 | 4 | 5 | 6;

export const TABLES: Readonly<Record<Players, Table>> = {
  2: { quarters: 8, zones: ['Вокзал', 'Поляна'], smezhnik: true, minutes: 18, usual: 75 },
  3: { quarters: 7, zones: ['Вокзал', 'Поляна', 'Санаторий'], smezhnik: false, minutes: 22, usual: 75 },
  4: { quarters: 7, zones: ['Вокзал', 'Поляна', 'Санаторий'], smezhnik: false, minutes: 28, usual: 80 },
  5: { quarters: 6, zones: ['Вокзал', 'Поляна', 'Санаторий', 'Рынок'], smezhnik: false, minutes: 29, usual: 70 },
  6: { quarters: 6, zones: ['Вокзал', 'Поляна', 'Санаторий', 'Рынок', 'Аэродром'], smezhnik: false, minutes: 35, usual: 70 },
};

// Участки: имя, начальник, цвет и приметы — всё под одним номером; в правилах участки равны.
export const DISTRICTS = ['Опушка', 'Овраг', 'Болото', 'Бурелом', 'Просека', 'Камыши'] as const;

// Начальники — в том же порядке. Участком, который достался человеку, начальствует он сам.
export const CHIEFS = ['Лиса', 'Крот', 'Сова', 'Выдра', 'Цапля', 'Хомяк'] as const;

export const YOU = 'Вы';
export const SMEZHNIK = 'Смежник';
