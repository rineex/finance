import assert from "node:assert/strict";
import { test } from "node:test";
import { PepError, PepProvider } from "@rineex/finance";

const query = { from: "2024-09-08T00:00:00", to: "2024-09-10T00:00:00", terminal: 123, pageSize: 1 };
const transaction = {
  TRX_AMT: 100, ExactDateTimeStamp: "2024-09-09T23:05:38.001", IFXName: "پاسخ خرید",
  ResponseCode: 0, CardNumber: "1234******1234", HashedPan: "sensitive",
  TraceNumber: 123, ShopCode: 747, TerminalNo: 123, RRN: 123455, Identifier: "order-ref",
};
const success = result => Response.json({ Success: true, Code: 200, Result: result });
const auth = value => success({ Token: value, ExpireDateUnix: Math.floor(Date.now() / 1000) + 3600 });
const collect = async iterable => {
  const rows = [];
  for await (const row of iterable) rows.push(row);
  return rows;
};
const provider = fetch => new PepProvider({ username: "test-user", password: "test-password", amountUnit: "rial", fetch });

test("lists and reports transactions with authentication and one-based pagination", async () => {
  const operations = [];
  const pep = provider(async request => {
    const operation = request.url.split("/").at(-1);
    operations.push(operation);
    assert.equal(request.method, "POST");
    assert.equal(request.redirect, "error");
    assert.equal(request.headers.get("content-type"), "application/json");
    const body = await request.json();
    if (operation === "getToken") {
      assert.deepEqual(body, { UserName: "test-user", Password: "test-password" });
      return auth("token");
    }
    assert.equal(request.headers.get("tokenAuth"), "token");
    assert.deepEqual(body, {
      FromDate: query.from, ToDate: query.to, PageSize: 1, TerminalNo: 123,
      PageIndex: operation === "GetTransactions" && operations.length === 3 ? 2 : 1,
    });
    const row = { ...transaction, TraceNumber: body.PageIndex };
    return success({ TotalCount: operation === "GetTransactions" ? 2 : 1, Transactions: [row] });
  });
  const rows = await collect(pep.transactions(query));
  assert.equal(rows[0].date, "2024-09-09");
  assert.equal(rows[0].amountRials, 100n);
  assert.equal(rows[0].reference, "order-ref");
  assert.notEqual(rows[0].id, rows[1].id);
  assert.equal("CardNumber" in rows[0], false);
  assert.equal("HashedPan" in rows[0], false);
  await collect(pep.report(query));
  assert.deepEqual(operations, ["getToken", "GetTransactions", "GetTransactions", "GetTransactionReport"]);
});

test("maps each deposit account allocation and converts Persian calendar dates", async () => {
  const pep = provider(async request => {
    if (request.url.endsWith("/getToken")) return auth("token");
    assert.ok(request.url.endsWith("/GetTransactionDetails"));
    return success({ TotalCount: 1, Transactions: [{
      ...transaction, DepositCycle: 1, DepositDate: "1403/06/19",
      DepositAccounts: [{ Iban: " IR01   ", Amount: "75.0" }, { Iban: "IR02", Amount: 25 }],
    }] });
  });
  const rows = await collect(pep.settlements(query));
  assert.deepEqual(rows.map(({ account, amountRials, date, cycle }) => ({ account, amountRials, date, cycle })), [
    { account: "IR01", amountRials: 75n, date: "2024-09-09", cycle: 1 },
    { account: "IR02", amountRials: 25n, date: "2024-09-09", cycle: 1 },
  ]);
  assert.notEqual(rows[0].id, rows[1].id);
});

test("shares login across concurrent calls and retries an unauthorized page once", async () => {
  let logins = 0;
  let pages = 0;
  const pep = provider(async request => {
    if (request.url.endsWith("/getToken")) return auth(String(++logins));
    pages++;
    if (request.headers.get("tokenAuth") === "1") {
      if (request.url.endsWith("/GetTransactions")) return new Response(null, { status: 401 });
      return Response.json({ Success: false, Code: 401, Message: "expired" });
    }
    return success({ TotalCount: 0, Transactions: [] });
  });
  await Promise.all([collect(pep.report(query)), collect(pep.transactions(query))]);
  assert.equal(logins, 2);
  assert.equal(pages, 4);
});

test("rejects inconsistent pagination and does not expose provider error text", async () => {
  const broken = provider(async request => request.url.endsWith("/getToken") ? auth("token") :
    success({ TotalCount: 1, Transactions: [] }));
  await assert.rejects(collect(broken.transactions(query)), PepError);
  const rejected = provider(async () => Response.json({ Success: false, Code: 400, Message: "private detail" }));
  await assert.rejects(collect(rejected.transactions(query)), error =>
    error instanceof PepError && error.code === 400 && !error.message.includes("private detail"));
});

test("maps HTTP failures without retrying or exposing the response body", async () => {
  let pages = 0;
  const pep = provider(async request => {
    if (request.url.endsWith("/getToken")) return auth("token");
    pages++;
    return new Response("private detail", { status: 503 });
  });
  await assert.rejects(collect(pep.report(query)), error =>
    error instanceof PepError && error.code === 503 && !error.message.includes("private detail"));
  assert.equal(pages, 1);
});

test("propagates cancellation of an in-flight report request", async () => {
  const controller = new AbortController();
  const reason = new Error("cancelled");
  const pep = provider(async request => {
    if (request.url.endsWith("/getToken")) return auth("token");
    const aborted = new Promise((_, reject) => {
      request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true });
    });
    controller.abort(reason);
    return aborted;
  });
  await assert.rejects(collect(pep.report({ ...query, signal: controller.signal })), error => error === reason);
});
