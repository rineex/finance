import assert from "node:assert/strict";
import { test } from "node:test";
import { reconcileSettlements, reconcileTransactions } from "@rineex/finance";

function record(id, amountRials, overrides = {}) {
  return { id, amountRials, date: "2024-09-09", ...overrides };
}

test("reference links discrepant amounts before considering fallback candidates", () => {
  const payment = record("payment", 990_000n, { reference: "ref" });
  const entry = record("entry", 1_000_000n, { reference: "ref", date: "2024-09-08" });
  const unrelated = record("other", 990_000n);
  const result = reconcileTransactions([payment], [unrelated, entry]);
  assert.deepEqual(result.matches, [{
    source: payment, target: entry, method: "reference",
    status: "amountDiscrepancy", differenceRials: -10_000n,
  }]);
  assert.deepEqual(result.unmatchedTarget, [unrelated]);
});

test("unique amount match uses same-day default and supports a wider window", () => {
  const payment = record("payment", 100n);
  const entry = record("entry", 100n, { date: "2024-09-10" });
  assert.equal(reconcileTransactions([payment], [entry]).matches.length, 0);
  assert.equal(reconcileTransactions([payment], [entry], { dateWindowDays: 1 }).matches[0].method, "amountAndDate");
});

test("competing candidates are reviewed without reusing records", () => {
  const first = record("first", 100n);
  const second = record("second", 100n);
  const entry = record("entry", 100n);
  for (const sources of [[first, second], [second, first]]) {
    const result = reconcileTransactions(sources, [entry]);
    assert.equal(result.matches.length, 0);
    assert.deepEqual(result.review.map(item => item.candidates), [[entry], [entry]]);
    assert.equal(result.unmatchedTarget.length, 0);
  }
  assert.equal(reconcileTransactions([entry], [first, second]).review[0].candidates.length, 2);
});

test("ambiguous shared references remain in review even if amounts distinguish them", () => {
  const left = record("left", 100n, { reference: "ref" });
  const targets = [record("first", 100n, { reference: "ref" }), record("second", 200n, { reference: "ref" })];
  const result = reconcileTransactions([left], targets);
  assert.equal(result.matches.length, 0);
  assert.equal(result.review[0].reason, "ambiguousReference");
});

test("different explicit references are kept unmatched", () => {
  const left = record("left", 100n, { reference: "left-reference" });
  const right = record("right", 100n, { reference: "right-reference" });
  const result = reconcileTransactions([left], [right]);
  assert.deepEqual(result.unmatchedSource, [left]);
  assert.deepEqual(result.unmatchedTarget, [right]);
});

test("settlements group by normalized account, date and cycle, with incomplete rows flagged", () => {
  const settlement = (id, amount, changes) => record(id, amount, { account: "ir 01", cycle: 1, ...changes });
  const rows = [
    settlement("s1", 6_000_000n), settlement("s2", 4_000_000n),
    settlement("s3", 10_000_000n, { cycle: 2 }),
    settlement("s4", 10_000_000n, { account: "IR02" }),
    settlement("s5", 10_000_000n, { cycle: undefined }),
  ];
  const deposit = record("deposit", 10_000_000n, { account: "IR01" });
  const ambiguous = reconcileSettlements(rows, [deposit]);
  assert.equal(ambiguous.matches.length, 0);
  assert.equal(ambiguous.review.length, 2);
  assert.deepEqual(ambiguous.incompleteSettlements, [rows[4]]);
  const unique = reconcileSettlements([rows[0], rows[1], rows[3], rows[4]], [deposit]);
  assert.deepEqual(unique.matches[0].source.settlements, rows.slice(0, 2));
  assert.equal(unique.unmatchedSource[0].account, "IR02");

  const nextDay = { ...deposit, date: "2024-09-10" };
  assert.equal(reconcileSettlements(rows.slice(0, 2), [nextDay]).matches.length, 0);
  assert.equal(reconcileSettlements(rows.slice(0, 2), [nextDay], { dateWindowDays: 1 }).matches.length, 1);
});

test("invalid calendar days and duplicate input IDs fail before matching", () => {
  const entry = record("id", 100n);
  assert.throws(() => reconcileTransactions([], [{ ...entry, date: "2024-02-30" }]), RangeError);
  assert.throws(() => reconcileTransactions([], [entry, entry]), /unique/);
});
