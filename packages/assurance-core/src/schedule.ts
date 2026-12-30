/**
 * Occupancy from operating schedules (operating_schedules, *_rules, *_exceptions), evaluated in
 * each schedule's own time zone.
 *
 * - An exception on the local date wins: without times it covers the whole day; with times it
 *   covers [startTime, endTime).
 * - Otherwise a rule matches when the local weekday is listed and the local time is in
 *   [startTime, endTime). A rule whose end is not after its start runs past midnight: its
 *   after-midnight part belongs to the previous weekday.
 * - Nothing matching means UNOCCUPIED.
 * For several schedules (an AHU serving several areas) the most demanding state wins:
 * OCCUPIED > SETBACK > HOLIDAY > UNOCCUPIED. No schedule at all gives null (unknown).
 * Phase 5: a schedule may apply between local dates only (seasonal, temporary; inclusive), and
 * an exception may cover several days (date .. endDate, inclusive). A schedule out of its dates
 * does not count; if none is in effect the occupancy is unknown (null).
 */
export type Occupancy = 'OCCUPIED' | 'UNOCCUPIED' | 'SETBACK' | 'HOLIDAY';

export interface ScheduleInput {
  timezone: string;
  rules: { daysOfWeek: number[]; startTime: string; endTime: string; occupancyState: Occupancy }[];
  exceptions: { date: string; endDate?: string | null; startTime?: string | null; endTime?: string | null; occupancyState: Occupancy }[];
  /** Local dates (YYYY-MM-DD, inclusive) the schedule applies between; null = open. */
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
}

const RANK: Record<Occupancy, number> = { OCCUPIED: 3, SETBACK: 2, HOLIDAY: 1, UNOCCUPIED: 0 };
const WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

const minutes = (hhmm: string): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) throw new Error(`invalid time ${hhmm}`);
  return Number(m[1]) * 60 + Number(m[2]);
};

/** Local date (YYYY-MM-DD), ISO weekday and minutes after midnight of an instant in a time zone. */
export function localTime(at: string, timezone: string): { date: string; weekday: number; minute: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(at))
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, weekday: WEEKDAY[parts.weekday!]!, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

export function scheduleStateAt(s: ScheduleInput, at: string): Occupancy {
  const { date, weekday, minute } = localTime(at, s.timezone);
  const exceptions = s.exceptions.filter((e) => e.date.slice(0, 10) <= date && date <= (e.endDate ?? e.date).slice(0, 10));
  for (const e of exceptions) {
    if (!e.startTime || !e.endTime) return e.occupancyState;
    if (minute >= minutes(e.startTime) && minute < minutes(e.endTime)) return e.occupancyState;
  }
  const previous = weekday === 1 ? 7 : weekday - 1;
  let best: Occupancy = 'UNOCCUPIED';
  for (const r of s.rules) {
    const a = minutes(r.startTime);
    const b = minutes(r.endTime);
    const hit = b > a
      ? r.daysOfWeek.includes(weekday) && minute >= a && minute < b
      : (r.daysOfWeek.includes(weekday) && minute >= a) || (r.daysOfWeek.includes(previous) && minute < b);
    if (hit && RANK[r.occupancyState] > RANK[best]) best = r.occupancyState;
  }
  return best;
}

/** Whether a schedule applies on the local date of an instant (its own time zone). */
export function scheduleInEffect(s: ScheduleInput, at: string): boolean {
  if (!s.effectiveFrom && !s.effectiveTo) return true;
  const { date } = localTime(at, s.timezone);
  return (!s.effectiveFrom || s.effectiveFrom.slice(0, 10) <= date) && (!s.effectiveTo || date <= s.effectiveTo.slice(0, 10));
}

export function occupancyAt(schedules: ScheduleInput[], at: string): Occupancy | null {
  const inEffect = schedules.filter((s) => scheduleInEffect(s, at));
  if (!inEffect.length) return null;
  return inEffect.map((s) => scheduleStateAt(s, at)).reduce((x, y) => (RANK[y] > RANK[x] ? y : x));
}
