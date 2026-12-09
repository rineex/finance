import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarDay, pepDepositDate } from "../dist/date.js";

test("calendarDay counts whole UTC days from the Unix epoch", () => {
  assert.equal(calendarDay("1969-12-31"), -1);
  assert.equal(calendarDay("1970-01-01"), 0);
  assert.equal(calendarDay("1970-01-02"), 1);
  assert.equal(calendarDay("2024-03-01") - calendarDay("2024-02-28"), 2);
});

test("calendarDay rejects invalid Gregorian dates and non-date inputs", () => {
  for (const value of ["", "2024-2-29", "2024-02-30", "2023-02-29", "2024-13-01", "2024-02-29T00:00:00Z"]) {
    assert.throws(() => calendarDay(value), RangeError, value);
  }
});

test("pepDepositDate preserves the Gregorian date written in a PEP timestamp", () => {
  assert.equal(pepDepositDate("2024-09-09"), "2024-09-09");
  assert.equal(pepDepositDate("2024-09-09T00:15:00+03:30"), "2024-09-09");
  assert.equal(pepDepositDate("2024-03-10T02:30:00.001"), "2024-03-10");
});

test("pepDepositDate converts Persian dates across leap day and New Year", () => {
  const cases = [
    ["1399/12/30", "2021-03-20"],
    ["1400/01/01", "2021-03-21"],
    ["1403/06/19", "2024-09-09"],
  ];
  for (const [persianDate, gregorianDate] of cases) {
    assert.equal(pepDepositDate(persianDate), gregorianDate);
  }
});

test("pepDepositDate rejects impossible dates and unsupported formats", () => {
  for (const value of ["1400/12/30", "1403/07/31", "1403/6/19", "2024-02-30", "2024-09-09 extra"]) {
    assert.throws(() => pepDepositDate(value), RangeError, value);
  }
});

test("pepDepositDate validates the full Gregorian timestamp", () => {
  for (const value of [
    "2024-09-09T25:00",
    "2024-09-09T00:60",
    "2024-09-09T00:15+25:00",
    "2024-09-09T00:15:00garbage",
  ]) {
    assert.throws(() => pepDepositDate(value), RangeError, value);
  }
});
