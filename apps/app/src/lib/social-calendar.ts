import { TZDate } from "@date-fns/tz";

/** Día del calendario en formato `YYYY-MM-DD` (en la zona de la marca). */
export type DayKey = string;

/** Mes visible del calendario (`month` de 1 a 12). */
export interface CalendarMonth {
  year: number;
  month: number;
}

/** Celda de la grilla mensual. */
export interface CalendarDay {
  key: DayKey;
  day: number;
  inMonth: boolean;
}

/** Hora en formato de 12 horas, como la muestra el selector. */
export interface TimeOfDay {
  hour: number;
  minute: number;
  period: "AM" | "PM";
}

const DAY_MS = 86_400_000;
/** Semanas que muestra siempre la grilla (altura estable entre meses). */
export const CALENDAR_WEEKS = 6;

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * Convierte año, mes y día a clave de día.
 * @param year Año.
 * @param month Mes de 1 a 12.
 * @param day Día del mes.
 */
function toKey(year: number, month: number, day: number): DayKey {
  return `${year}-${pad(month)}-${pad(day)}`;
}

/**
 * Separa una clave de día en sus partes numéricas.
 * @param key Clave `YYYY-MM-DD`.
 * @throws Error si la clave no tiene ese formato.
 */
export function parseDayKey(key: DayKey): {
  year: number;
  month: number;
  day: number;
} {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) throw new Error(`Día inválido: ${key}`);
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

/**
 * Suma días a una clave (aritmética de calendario, sin zona horaria).
 * @param key Día de partida.
 * @param days Días a sumar (negativos restan).
 */
export function addDays(key: DayKey, days: number): DayKey {
  const { year, month, day } = parseDayKey(key);
  const date = new Date(Date.UTC(year, month - 1, day) + days * DAY_MS);
  return toKey(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
  );
}

/**
 * Día de la semana con lunes = 0.
 * @param key Día.
 */
function mondayIndex(key: DayKey): number {
  const { year, month, day } = parseDayKey(key);
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
}

/**
 * Lunes de la semana que contiene el día.
 * @param key Día.
 */
export function startOfWeek(key: DayKey): DayKey {
  return addDays(key, -mondayIndex(key));
}

/**
 * Los siete días (lunes a domingo) de la semana del día dado.
 * @param key Día.
 */
export function weekDays(key: DayKey): DayKey[] {
  const monday = startOfWeek(key);
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

/**
 * Grilla de seis semanas (lunes a domingo) que contiene el mes.
 * @param month Mes visible.
 */
export function monthGrid({ year, month }: CalendarMonth): CalendarDay[] {
  const first = startOfWeek(toKey(year, month, 1));
  return Array.from({ length: CALENDAR_WEEKS * 7 }, (_, index) => {
    const key = addDays(first, index);
    const parts = parseDayKey(key);
    return { key, day: parts.day, inMonth: parts.month === month };
  });
}

/**
 * Mes anterior o siguiente.
 * @param current Mes visible.
 * @param delta Meses a moverse.
 */
export function shiftMonth(
  { year, month }: CalendarMonth,
  delta: number,
): CalendarMonth {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/**
 * Día (en la zona de la marca) de un instante.
 * @param instant Fecha ISO o Date.
 * @param timeZone Zona IANA.
 */
export function dayKeyInZone(instant: string | Date, timeZone: string): DayKey {
  const date = new TZDate(new Date(instant).getTime(), timeZone);
  return toKey(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/**
 * Mes que contiene el día.
 * @param key Día.
 */
export function monthOf(key: DayKey): CalendarMonth {
  const { year, month } = parseDayKey(key);
  return { year, month };
}

/**
 * Inicio de un día en la zona dada, como ISO UTC.
 * @param key Día.
 * @param timeZone Zona IANA.
 */
function startOfDayIso(key: DayKey, timeZone: string): string {
  const { year, month, day } = parseDayKey(key);
  return new Date(
    new TZDate(year, month - 1, day, 0, 0, timeZone).getTime(),
  ).toISOString();
}

/**
 * Rango que pide la grilla al servidor (`from` incluido, `to` excluido).
 * @param month Mes visible.
 * @param timeZone Zona de la marca.
 */
export function gridRange(
  month: CalendarMonth,
  timeZone: string,
): { from: string; to: string } {
  const days = monthGrid(month);
  const last = days[days.length - 1]!.key;
  return {
    from: startOfDayIso(days[0]!.key, timeZone),
    to: startOfDayIso(addDays(last, 1), timeZone),
  };
}

/**
 * Hora de un instante en la zona dada, en formato de 12 horas.
 * @param instant Fecha ISO.
 * @param timeZone Zona IANA.
 */
export function timeInZone(instant: string, timeZone: string): TimeOfDay {
  const date = new TZDate(new Date(instant).getTime(), timeZone);
  const hours = date.getHours();
  return {
    hour: hours % 12 === 0 ? 12 : hours % 12,
    minute: date.getMinutes(),
    period: hours >= 12 ? "PM" : "AM",
  };
}

/**
 * Instante (ISO UTC) de un día y hora locales de la zona dada.
 * @param key Día.
 * @param time Hora de 12 horas.
 * @param timeZone Zona IANA.
 */
export function zonedIso(
  key: DayKey,
  time: TimeOfDay,
  timeZone: string,
): string {
  const { year, month, day } = parseDayKey(key);
  const hours = (time.hour % 12) + (time.period === "PM" ? 12 : 0);
  return new Date(
    new TZDate(year, month - 1, day, hours, time.minute, timeZone).getTime(),
  ).toISOString();
}
