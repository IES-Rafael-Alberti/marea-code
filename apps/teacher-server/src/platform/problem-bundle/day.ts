const two = (value: number) => String(value).padStart(2, "0");

/**
 * The `YYYY-MM-DD` day of an instant in the server's local time zone: the day problem reports are
 * protected by and learning notes are dated with.
 */
export function localDay(instant: Date): string {
  return `${String(instant.getFullYear())}-${two(instant.getMonth() + 1)}-${two(instant.getDate())}`;
}

/** One server-local day: `from` is its first instant and `to` the first of the next day (UTC). */
export interface BundleDay {
  readonly day: string;
  readonly zone: string;
  readonly from: string;
  readonly to: string;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/u;

/** The local midnight starting a real `YYYY-MM-DD` day and a function to move from it by days. */
function calendarDay(day: string) {
  const match = DAY.exec(day);
  if (match === null) return undefined;
  const [year, month, date] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const start = new Date(year, month, date);
  if (start.getFullYear() !== year || start.getMonth() !== month || start.getDate() !== date)
    return undefined;
  return (offset: number) => new Date(year, month, date + offset);
}

/** The day `offset` days after a valid `day`, in the same local calendar. */
export function shiftDay(day: string, offset: number): string {
  const at = calendarDay(day);
  if (at === undefined) throw new RangeError("Invalid day.");
  return localDay(at(offset));
}

/** The local zone's IANA name, as the bundle records it. */
export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * The server-local day `day` (default: the day of `now`), or undefined when it is not a real
 * `YYYY-MM-DD` date. Days with a daylight-saving change last 23 or 25 hours.
 */
export function bundleDay(
  day: string | undefined,
  now: Date,
  zone = localZone(),
): BundleDay | undefined {
  const selected = day ?? localDay(now);
  const at = calendarDay(selected);
  if (at === undefined) return undefined;
  return { day: selected, zone, from: at(0).toISOString(), to: at(1).toISOString() };
}
