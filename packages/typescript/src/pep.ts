import { isValid, parseISO } from "date-fns";
import ky, { isHTTPError, type KyInstance } from "ky";
import { calendarDay, pepDepositDate } from "./date.js";
import { RialAmount } from "./rial-amount.js";
import type { ProviderTransaction, ReportingProvider, ReportQuery, Settlement } from "./types.js";

export interface PepOptions {
  username: string;
  password: string;
  /** Confirm the unit with PEP for the merchant account before reconciling. */
  amountUnit: "rial" | "toman";
  /** Optional transport for tests or server-side HTTP configuration. */
  fetch?: typeof globalThis.fetch;
}

export class PepError extends Error {
  constructor(public readonly operation: string, public readonly code?: number) {
    super(code == null ? `Invalid or unavailable PEP response for ${operation}` :
      `PEP ${operation} failed with code ${code}`);
    this.name = "PepError";
  }
}

type JsonObject = Record<string, unknown>;
type ReportOperation = "GetTransactions" | "GetTransactionReport" | "GetTransactionDetails";

function object(value: unknown): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TypeError("Expected object");
  return value as JsonObject;
}

function integer(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new TypeError("Expected safe integer");
  return value;
}

function string(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new TypeError("Expected non-empty text");
  return value.trim();
}

function identifier(value: unknown): string {
  return typeof value === "number" ? String(integer(value)) : string(value);
}

function optionalText(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== "string") throw new TypeError("Expected text");
  return value.trim() || undefined;
}

interface Token {
  value: string;
  expiresAt: number;
}

const BASE_URL = "https://mmsapi.pep.co.ir/api/";

export class PepProvider implements ReportingProvider {
  private readonly http: KyInstance;
  private readonly credentials: { UserName: string; Password: string };
  private readonly amountUnit: PepOptions["amountUnit"];
  private token?: Token;
  private login?: Promise<Token>;

  constructor(options: PepOptions) {
    if (!options.username || !options.password) throw new TypeError("PEP credentials are required");
    if (options.amountUnit !== "rial" && options.amountUnit !== "toman") throw new TypeError("Specify the PEP amount unit");
    this.http = ky.create({
      fetch: options.fetch,
      redirect: "error",
      retry: 0,
      totalTimeout: 30_000,
      timeout: false,
    });
    this.credentials = { UserName: options.username, Password: options.password };
    this.amountUnit = options.amountUnit;
  }

  private async post(
    path: string, operation: string, body: JsonObject, token?: Token, signal?: AbortSignal,
  ): Promise<JsonObject> {
    try {
      const envelope = object(await this.http.post(BASE_URL + path, {
        json: body,
        headers: token ? { tokenAuth: token.value } : undefined,
        signal,
      }).json<unknown>());
      if (envelope.Success !== true || envelope.Code !== 200) {
        throw new PepError(operation, typeof envelope.Code === "number" ? envelope.Code : undefined);
      }
      return object(envelope.Result);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof PepError) throw error;
      if (isHTTPError(error)) throw new PepError(operation, error.response.status);
      throw new PepError(operation);
    }
  }

  private async accessToken(): Promise<Token> {
    if (this.token && this.token.expiresAt > Date.now() + 30_000) return this.token;
    this.login ??= this.post("Account/getToken", "getToken", this.credentials)
      .then(result => {
        try {
          const token = { value: string(result.Token), expiresAt: integer(result.ExpireDateUnix) * 1000 };
          if (token.expiresAt <= Date.now()) throw new RangeError("Expired token");
          this.token = token;
          return token;
        } catch {
          throw new PepError("getToken");
        }
      })
      .finally(() => { this.login = undefined; });
    return this.login;
  }

  private async getPage(operation: ReportOperation, body: JsonObject, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const token = await this.accessToken();
    const path = "v1.0/TransactionInfo/" + operation;
    try {
      return await this.post(path, operation, body, token, signal);
    } catch (error) {
      if (!(error instanceof PepError) || error.code !== 401) throw error;
      if (this.token === token) this.token = undefined;
      signal?.throwIfAborted();
      return this.post(path, operation, body, await this.accessToken(), signal);
    }
  }

  private async *readRows<T>(
    operation: ReportOperation, query: ReportQuery, normalize: (row: JsonObject) => T[],
  ): AsyncGenerator<T> {
    const size = query.pageSize ?? 200;
    if (!Number.isSafeInteger(size) || size < 1 || size > 1000) throw new RangeError("Invalid PEP page size");
    const filters = [query.merchant, query.terminal];
    if (filters.every(value => value === undefined) ||
        filters.some(value => value !== undefined && (!Number.isSafeInteger(value) || value <= 0))) {
      throw new RangeError("Provide a positive PEP merchant or terminal number");
    }
    const from = string(query.from);
    const to = string(query.to);
    const fromDate = parseISO(from);
    const toDate = parseISO(to);
    if (!isValid(fromDate) || !isValid(toDate) || fromDate > toDate) {
      throw new RangeError("Invalid PEP reporting date range");
    }
    let expectedTotal: number | undefined;
    let seen = 0;
    for (let page = 1; expectedTotal === undefined || seen < expectedTotal; page++) {
      const result = await this.getPage(operation, {
        FromDate: from, ToDate: to, PageSize: size, PageIndex: page,
        ShopCode: query.merchant, TerminalNo: query.terminal,
      }, query.signal);

      let records: T[];
      try {
        const total = integer(result.TotalCount);
        const rows = result.Transactions;
        expectedTotal ??= total;
        if (total < 0 || total !== expectedTotal || !Array.isArray(rows) ||
            rows.length !== Math.min(size, total - seen)) {
          throw new RangeError("Inconsistent report pagination");
        }
        seen += rows.length;
        records = rows.flatMap(row => normalize(object(row)));
      } catch {
        throw new PepError(operation);
      }
      for (const record of records) {
        query.signal?.throwIfAborted();
        yield record;
      }
    }
  }

  private amount(value: unknown): bigint {
    if (typeof value !== "number" && typeof value !== "string") {
      throw new TypeError("Expected a PEP amount");
    }
    return RialAmount.fromInteger(value, this.amountUnit).toRials();
  }

  private identity(row: JsonObject) {
    const merchant = identifier(row.ShopCode);
    const terminal = identifier(row.TerminalNo);
    const retrievalReference = identifier(row.RRN);
    const traceNumber = identifier(row.TraceNumber);
    const timestamp = string(row.ExactDateTimeStamp);
    const date = timestamp.slice(0, 10);
    calendarDay(date);
    return {
      id: JSON.stringify(["pep", merchant, terminal, timestamp, retrievalReference, traceNumber]),
      merchant, terminal, retrievalReference, traceNumber, date,
    };
  }

  private transaction(row: JsonObject): ProviderTransaction {
    return {
      ...this.identity(row),
      amountRials: this.amount(row.TRX_AMT),
      reference: optionalText(row.Identifier),
      responseCode: integer(row.ResponseCode),
      operation: optionalText(row.IFXName),
    };
  }

  transactions(query: ReportQuery): AsyncIterable<ProviderTransaction> {
    return this.readRows("GetTransactions", query, row => [this.transaction(row)]);
  }

  report(query: ReportQuery): AsyncIterable<ProviderTransaction> {
    return this.readRows("GetTransactionReport", query, row => [this.transaction(row)]);
  }

  settlements(query: ReportQuery): AsyncIterable<Settlement> {
    return this.readRows("GetTransactionDetails", query, row => {
      if (row.DepositAccounts == null) return [];
      if (!Array.isArray(row.DepositAccounts)) throw new TypeError("Invalid deposit accounts");
      if (row.DepositAccounts.length === 0) return [];
      const { id } = this.identity(row);
      const rawDate = optionalText(row.DepositDate);
      const date = rawDate ? pepDepositDate(rawDate) : undefined;
      const cycle = row.DepositCycle == null ? undefined : integer(row.DepositCycle);
      return row.DepositAccounts.map((value, index) => {
        const account = object(value);
        return {
          id: JSON.stringify([id, index]), account: optionalText(account.Iban),
          amountRials: this.amount(account.Amount), date, cycle,
        };
      });
    });
  }
}
