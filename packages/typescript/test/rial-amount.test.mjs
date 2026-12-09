import assert from "node:assert/strict";
import { test } from "node:test";
import { RialAmount } from "@rineex/finance";

test("rial amounts preserve large values and normalize integer tomans exactly", () => {
  const amount = RialAmount.fromInteger("9007199254740993.00", "toman");
  assert.equal(amount.toRials(), 90071992547409930n);
  const tenRials = RialAmount.fromInteger(1, "toman");
  assert.equal(amount.add(tenRials).subtract(amount).equals(tenRials), true);
  assert.equal(tenRials.subtract(amount).toRials(), -90071992547409920n);
  assert.equal(amount.toRials(), 90071992547409930n);
});

test("rial amounts reject fractional and unsafe numeric inputs", () => {
  assert.throws(() => RialAmount.fromInteger("10.1", "rial"), TypeError);
  assert.throws(() => RialAmount.fromInteger(Number.MAX_SAFE_INTEGER + 1, "rial"), TypeError);
  assert.throws(() => RialAmount.fromRials(10), TypeError);
});

test("rial amounts compare signed values across source units", () => {
  const rials = RialAmount.fromRials(-50n);
  const tomans = RialAmount.fromInteger("-5.00", "toman");
  assert.ok(rials.equals(tomans));
  assert.equal(rials.equals(RialAmount.fromInteger(5, "rial")), false);
  assert.equal(rials.add(RialAmount.fromInteger(5, "toman")).toRials(), 0n);
});

test("rial amount parsing respects the safe-integer boundary", () => {
  assert.equal(RialAmount.fromInteger(Number.MAX_SAFE_INTEGER, "rial").toRials(), 9_007_199_254_740_991n);
  assert.equal(RialAmount.fromInteger("9007199254740992", "rial").toRials(), 9_007_199_254_740_992n);
  for (const value of [NaN, Infinity, 1.5, "", "1e3"]) {
    assert.throws(() => RialAmount.fromInteger(value, "rial"), TypeError, String(value));
  }
  assert.throws(() => RialAmount.fromInteger(1, "invalid"), TypeError);
});
