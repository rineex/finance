export interface MoneyRecord {
  id: string;
  amountRials: bigint;
}

/** A local Gregorian calendar date (YYYY-MM-DD) in the merchant's reporting timezone. */
export type CalendarDate = string;

export interface DatedRecord extends MoneyRecord {
  date: CalendarDate;
  /** A shared reference scoped to the batch being reconciled. */
  reference?: string;
}

export interface ProviderTransaction extends DatedRecord {
  terminal: string;
  merchant: string;
  retrievalReference: string;
  traceNumber: string;
  responseCode: number;
  operation?: string;
}

export interface Settlement extends MoneyRecord {
  account?: string;
  date?: CalendarDate;
  cycle?: number;
}

export interface BankDeposit extends DatedRecord {
  account: string;
}

export interface ReportQuery {
  from: string;
  to: string;
  merchant?: number;
  terminal?: number;
  pageSize?: number;
  signal?: AbortSignal;
}

export interface ReportingProvider {
  transactions(query: ReportQuery): AsyncIterable<ProviderTransaction>;
  report(query: ReportQuery): AsyncIterable<ProviderTransaction>;
  settlements(query: ReportQuery): AsyncIterable<Settlement>;
}
