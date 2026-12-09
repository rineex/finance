import { addMilliseconds, isValid, parseISO } from "date-fns";
import ms from "ms";

const DAY_MS = ms("1 day");
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/;

/**
 * Returns the signed number of whole UTC days since 1970-01-01.
 *
 * @param value - A Gregorian calendar date in `YYYY-MM-DD` format.
 * @throws {RangeError} If the date is invalid or does not match the required format.
 */
export function calendarDay(value: string): number {
  if (!ISO_DATE.test(value)) {
    throw new RangeError("Expected a Gregorian calendar date (YYYY-MM-DD)");
  }
  const date = parseISO(value + "T00:00:00Z");
  if (!isValid(date)) throw new RangeError("Expected a valid Gregorian calendar date");
  return date.getTime() / DAY_MS;
}

const persian = new Intl.DateTimeFormat("en-u-ca-persian-nu-latn", {
  year: "numeric", month: "2-digit", day: "2-digit", timeZone: "UTC",
});

/**
 * Normalizes a PEP deposit date to Gregorian `YYYY-MM-DD`.
 *
 * Converts Persian calendar dates and preserves the calendar date written in
 * Gregorian timestamps, regardless of the timestamp's UTC offset.
 *
 * @param value - A Persian date (`YYYY/MM/DD`), Gregorian date (`YYYY-MM-DD`),
 * or Gregorian ISO timestamp with an optional UTC offset.
 * @throws {RangeError} If the date or timestamp is invalid or its format is unsupported.
 */
export function pepDepositDate(value: string): string {
  if (!/^\d{4}\/\d{2}\/\d{2}$/.test(value)) {
    if (!ISO_DATE.test(value) && !ISO_TIMESTAMP.test(value)) {
      throw new RangeError("Invalid PEP deposit date");
    }
    // PEP's offset-free timestamps represent wall time. Use UTC for validation
    // so the host timezone does not affect the result.
    const iso = ISO_DATE.test(value) ? `${value}T00:00:00` : value;
    const withOffset = /(?:Z|[+-]\d{2}:\d{2})$/.test(iso) ? iso : `${iso}Z`;
    if (!isValid(parseISO(withOffset))) throw new RangeError("Invalid PEP deposit date");
    return value.slice(0, 10);
  }

  const year = Number(value.slice(0, 4));
  const searchStart = parseISO(`${String(year + 621).padStart(4, "0")}-03-18T00:00:00Z`);
  let low = 0;
  let high = 370;
  while (low <= high) {
    const day = Math.floor((low + high) / 2);
    const date = addMilliseconds(searchStart, day * DAY_MS);
    const parts = Object.fromEntries(persian.formatToParts(date).map(part => [part.type, part.value]));
    const formatted = `${parts.year.padStart(4, "0")}/${parts.month}/${parts.day}`;
    if (formatted === value) return date.toISOString().slice(0, 10);
    if (formatted < value) low = day + 1;
    else high = day - 1;
  }
  throw new RangeError("Invalid PEP Persian deposit date");
}
