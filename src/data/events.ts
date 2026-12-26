// Колода событий: 24 карты, по одной в квартал, без возврата. Последний квартал —
// всегда годовая сверка, карта не открывается. Доля рисковых — развилка У-04:
// больше count у рисковых — больше удачи.

export type CalmEvent =
  | 'redaction'   // новая редакция: у половины участков меняется один запрет
  | 'revision'    // ревизия отчёта и сейфа у всех
  | 'seals'       // всем печать
  | 'arrivals'    // всем по делу
  | 'quiet'       // квартал без выездов, собраний и самовывозов
  | 'short'       // у всех меньше действий
  | 'amnesty'     // самая полная зона пустеет
  | 'jubilee';    // толстые дела дороже

export interface CalmCard { kind: 'calm'; event: CalmEvent; count: number; title: string; text: string }
export interface RiskCard { kind: 'risk'; gain: number; loss: number; count: number; title: string; text: string }
export type EventCard = CalmCard | RiskCard;

export const EVENTS: readonly EventCard[] = [
  { kind: 'calm', event: 'redaction', count: 4, title: 'Новая редакция', text: 'Свист разрешён. Молчание — по записи.' },
  { kind: 'calm', event: 'revision',  count: 3, title: 'Ревизия', text: 'Проверяющий ищет гр. Боброва. Все трое расписались.' },
  { kind: 'calm', event: 'seals',     count: 2, title: 'Поставка печатей', text: 'Каждому по одной. Подушка к печати — в следующем году.' },
  { kind: 'calm', event: 'arrivals',  count: 1, title: 'План повышен', text: 'Наверху сочли, что выявляете мало. Каждому по делу.' },
  { kind: 'calm', event: 'quiet',     count: 1, title: 'Тихий час', text: 'Мегафон в поверке.' },
  { kind: 'calm', event: 'short',     count: 1, title: 'Совещание о совещаниях', text: 'Действием меньше: остаток дня все ищут протокол прошлого.' },
  { kind: 'calm', event: 'amnesty',   count: 1, title: 'Всем справки', text: 'Принтер заело: бумаги у всех, самая полная зона пуста.' },
  { kind: 'calm', event: 'jubilee',   count: 1, title: 'Юбилей архива', text: 'За каждое толстое дело — балл сверху. Архив принимает на вес.' },

  { kind: 'risk', gain: 3, loss: 2, count: 4, title: 'Пилотный проект', text: 'Электронная очередь в живую.' },
  { kind: 'risk', gain: 4, loss: 3, count: 3, title: 'Прямой эфир', text: 'Вопросы граждан не согласованы.' },
  { kind: 'risk', gain: 5, loss: 4, count: 2, title: 'Показательный отдел', text: 'Делегация в четверг. Фасад готов, стены — потом.' },
  { kind: 'risk', gain: 2, loss: 1, count: 1, title: 'Субботник', text: 'Одна лопата, подотчётная.' },
];
