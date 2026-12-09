# Finance

Finance is an Nx multi-language monorepo for provider reporting and reconciliation. The first release is the server-side TypeScript package `@rineex/finance`, with PEP as its first provider. Source and tests for each language live under `packages/`.

## Develop

Use Node.js 22 or later.

```sh
npm ci
npm test       # Nx builds first, then runs the unit tests
npm run build  # Nx builds all packages with a build target
npm pack --workspace @rineex/finance
```

Run a single project with `npx nx run @rineex/finance:test`. Nx caches the build output and test results.

The package is ESM and includes TypeScript declarations. Install the generated tarball in the consuming application to try it locally.

## Release

CI checks pull requests and pushes to `main`. From a clean, up-to-date `main`,
use Nx Release to preview and prepare a stable release:

```sh
npx nx release patch --skip-publish --dry-run
npx nx release patch --skip-publish
# Replace v0.1.2 with the tag reported by Nx.
git push --atomic origin main v0.1.2
```

Nx updates the package manifest and lockfile, creates the release commit, and
tags it as `v<version>`. The tag triggers the GitHub workflow, which builds and
tests the tagged checkout before running `nx release publish` with npm OIDC.
The npm package is public. GitHub repository visibility is configured
independently. The package metadata retains the repository URL for npm's
trusted publisher validation.

After the initial package exists and `publish.yml` is on GitHub, configure
[npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for
`@rineex/finance`. Select GitHub Actions, set the organization to `rineex`,
the repository to `finance`, and the workflow filename to `publish.yml`.
Leave the environment blank and enable **Allow npm publish**. Push the first
release tag within two days of saving the configuration.

For the one-time bootstrap, use an npm account with publish access to the
`@rineex` scope. Publish a temporary package named `@rineex/finance` at
`0.0.0-bootstrap.0` from a separate directory with
`npm publish --access public --tag bootstrap`. This reserves the package name
and leaves `0.1.0` available for the first workflow release.

## Fetch and reconcile

```ts
import {
  PepProvider,
  reconcileSettlements,
  reconcileTransactions,
  type BankDeposit,
  type DatedRecord,
} from "@rineex/finance";

const pep = new PepProvider({
  username: process.env.PEP_USERNAME!,
  password: process.env.PEP_PASSWORD!,
  amountUnit: "rial", // Confirm the source unit for your PEP account.
});

const query = {
  from: "2024-09-08T00:00:00",
  to: "2024-09-10T00:00:00",
  terminal: 123,
};

const entries: DatedRecord[] = [
  { id: "order-1", reference: "order-ref", amountRials: 1_000_000n, date: "2024-09-09" },
];
const deposits: BankDeposit[] = [
  { id: "deposit-1", account: "IR001111222233334444555566", amountRials: 1_000_000n, date: "2024-09-09" },
];

const transactions = await Array.fromAsync(pep.transactions(query));
const settlements = await Array.fromAsync(pep.settlements(query));

// Scope eligibility to the records and successful operations your ledger expects.
const eligibleTransactions = transactions.filter(
  row => row.responseCode === 0 && row.operation === "پاسخ خرید",
);
const orderResults = reconcileTransactions(eligibleTransactions, entries);
const settlementResults = reconcileSettlements(settlements, deposits, { dateWindowDays: 1 });
```

`transactions()`, `report()`, and `settlements()` page through the PEP transaction list, delayed report, and transaction-details endpoints respectively. The PEP guide says the delayed report reflects data up to 30 minutes earlier. The settlement query filters by **transaction dates** and yields one record per deposit account allocation. Fetch enough transaction history to cover the full settlement cycles you plan to reconcile. Discard a partially consumed report if pagination fails. A future adapter can implement the same `ReportingProvider` interface.

## Matching contract

- Amounts are integer rials represented by `bigint`. Use `RialAmount.fromInteger(value, "rial" | "toman").toRials()` to convert a source amount exactly. Serialize them explicitly as decimal strings if exporting results as JSON. Calendar dates are Gregorian `YYYY-MM-DD` strings in the same merchant reporting timezone. The PEP adapter converts Persian deposit dates to Gregorian and preserves the local day of PEP transaction timestamps.
- For transactions, a unique shared reference links records first. PEP's `Identifier` is exposed as `reference`. Use a consistent reference namespace on both inputs. A linked amount difference is reported as an `amountDiscrepancy` with both source records and the signed difference (provider minus application).
- When a shared reference is absent, exact amount and calendar-day proximity must identify a unique pair across both sides. The window defaults to the same calendar day and can be widened separately for either reconciliation call. Ties go to `review`.
- For settlements, the destination account, settlement date, and cycle form a group. The matcher checks the group's combined amount against deposits to the same account. Rows missing a grouping field are returned in `incompleteSettlements`.
- Submit complete batches with unique IDs. Scope caller and provider records to the same reconciliation population. An unresolved record is returned under `review`, `incompleteSettlements`, `unmatchedSource`, or `unmatchedTarget` depending on how it was evaluated.

The caller contract is provisional until it can be checked against redacted order or ledger records and bank deposits from the first application. The tests use synthetic records and mocked PEP responses. Validate account-specific amount units, reference behavior, and settlement grouping before using real reconciliation results.
