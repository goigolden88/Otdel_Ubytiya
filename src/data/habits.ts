// Привычки: у зверя две из шести, регламент участка запрещает две. Вид зверя —
// только картинка: ни на что не влияет.

export type Habit = 'tail' | 'sleep' | 'stock' | 'burrow' | 'whistle' | 'moult';

export const HABITS: Readonly<Record<Habit, { short: string; full: string }>> = {
  tail:    { short: 'хвост',  full: 'просрочена справка о хвосте' },
  sleep:   { short: 'сон',    full: 'спит в неприёмные часы' },
  stock:   { short: 'запасы', full: 'запасы без описи' },
  burrow:  { short: 'нора',   full: 'нора не по форме' },
  whistle: { short: 'свист',  full: 'свист без разрешения' },
  moult:   { short: 'линька', full: 'линяет вне графика' },
};

export const HABIT_IDS = Object.keys(HABITS) as Habit[];
