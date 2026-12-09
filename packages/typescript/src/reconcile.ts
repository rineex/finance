import { calendarDay } from "./date.js";
import { RialAmount } from "./rial-amount.js";
import type { BankDeposit, DatedRecord, MoneyRecord, Settlement } from "./types.js";

export interface Match<L, R> {
  source: L;
  target: R;
  method: "reference" | "amountAndDate";
  /** Source amount minus target amount. */
  differenceRials: bigint;
  status: "matched" | "amountDiscrepancy";
}

export interface Reconciliation<L, R> {
  matches: Match<L, R>[];
  unmatchedSource: L[];
  unmatchedTarget: R[];
  review: { source: L; candidates: R[]; reason: "ambiguousReference" | "ambiguousAmountAndDate" }[];
}

export interface MatchOptions {
  /** Maximum absolute difference in calendar days. Defaults to zero. */
  dateWindowDays?: number;
}

export interface SettlementGroup extends DatedRecord {
  account: string;
  cycle: number;
  settlements: Settlement[];
}

function validateRecords(records: readonly MoneyRecord[]): void {
  const ids = new Set<string>();
  for (const record of records) {
    if (!record.id?.trim() || ids.has(record.id) || typeof record.amountRials !== "bigint") {
      throw new TypeError("Records require unique non-empty IDs and bigint rial amounts");
    }
    ids.add(record.id);
  }
}

function reconcile<L extends DatedRecord, R extends DatedRecord>(
  source: readonly L[],
  target: readonly R[],
  options: MatchOptions,
  sameScope: (left: L, right: R) => boolean,
): Reconciliation<L, R> {
  validateRecords(source);
  validateRecords(target);
  const window = options.dateWindowDays ?? 0;
  if (!Number.isSafeInteger(window) || window < 0) throw new RangeError("Invalid date window");
  const sourceAmounts = source.map(record => RialAmount.fromRials(record.amountRials));
  const targetAmounts = target.map(record => RialAmount.fromRials(record.amountRials));
  const sourceDays = source.map(record => calendarDay(record.date));
  const targetDays = target.map(record => calendarDay(record.date));
  const result: Reconciliation<L, R> = { matches: [], unmatchedSource: [], unmatchedTarget: [], review: [] };
  const matchedSource = new Set<number>();
  const matchedTarget = new Set<number>();
  const reviewSource = new Set<number>();
  const reviewTarget = new Set<number>();

  function matchPass(method: Match<L, R>["method"], eligible: (i: number, j: number) => boolean) {
    const candidates = new Map<number, number[]>();
    const claims = new Map<number, number>();
    for (const [i, left] of source.entries()) {
      if (matchedSource.has(i) || reviewSource.has(i)) continue;
      for (const [j, right] of target.entries()) {
        if (matchedTarget.has(j) || reviewTarget.has(j) || !sameScope(left, right) || !eligible(i, j)) continue;
        const options = candidates.get(i) ?? [];
        options.push(j);
        candidates.set(i, options);
        claims.set(j, (claims.get(j) ?? 0) + 1);
      }
    }

    for (const [i, options] of candidates) {
      const left = source[i];
      const j = options[0];
      if (options.length !== 1 || claims.get(j) !== 1) {
        reviewSource.add(i);
        for (const candidate of options) reviewTarget.add(candidate);
        result.review.push({
          source: left, candidates: options.map(index => target[index]),
          reason: method === "reference" ? "ambiguousReference" : "ambiguousAmountAndDate",
        });
        continue;
      }
      const right = target[j];
      matchedSource.add(i);
      matchedTarget.add(j);
      const differenceRials = sourceAmounts[i].subtract(targetAmounts[j]).toRials();
      result.matches.push({
        source: left, target: right, method, differenceRials,
        status: differenceRials === 0n ? "matched" : "amountDiscrepancy",
      });
    }
  }

  matchPass("reference", (i, j) => Boolean(source[i].reference && source[i].reference === target[j].reference));
  matchPass("amountAndDate", (i, j) => {
    const left = source[i];
    const right = target[j];
    return !(left.reference && right.reference) && sourceAmounts[i].equals(targetAmounts[j]) &&
      Math.abs(sourceDays[i] - targetDays[j]) <= window;
  });
  result.unmatchedSource = source.filter((_, i) => !matchedSource.has(i) && !reviewSource.has(i));
  result.unmatchedTarget = target.filter((_, j) => !matchedTarget.has(j) && !reviewTarget.has(j));
  return result;
}

export function reconcileTransactions<L extends DatedRecord, R extends DatedRecord>(
  transactions: readonly L[], entries: readonly R[], options: MatchOptions = {},
): Reconciliation<L, R> {
  return reconcile(transactions, entries, options, () => true);
}

function accountKey(account: string | undefined): string {
  return account?.replace(/\s+/g, "").toUpperCase() ?? "";
}

export function reconcileSettlements(
  settlements: readonly Settlement[], deposits: readonly BankDeposit[], options: MatchOptions = {},
): Reconciliation<SettlementGroup, BankDeposit> & { incompleteSettlements: Settlement[] } {
  validateRecords(settlements);
  if (deposits.some(deposit => !accountKey(deposit.account))) {
    throw new TypeError("Bank deposits require a destination account");
  }
  const groups = new Map<string, SettlementGroup>();
  const incompleteSettlements: Settlement[] = [];
  for (const settlement of settlements) {
    const account = accountKey(settlement.account);
    const { date, cycle } = settlement;
    if (!account || !date || cycle == null || !Number.isSafeInteger(cycle)) {
      incompleteSettlements.push(settlement);
      continue;
    }
    const id = JSON.stringify([account, date, cycle]);
    const group = groups.get(id) ?? { id, account, date, cycle, amountRials: 0n, settlements: [] };
    group.amountRials = RialAmount.fromRials(group.amountRials)
      .add(RialAmount.fromRials(settlement.amountRials)).toRials();
    group.settlements.push(settlement);
    groups.set(id, group);
  }

  return {
    ...reconcile([...groups.values()], deposits, options, (group, deposit) => group.account === accountKey(deposit.account)),
    incompleteSettlements,
  };
}
