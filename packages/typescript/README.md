# @rineex/finance

TypeScript library for PEP transaction reporting and payment reconciliation. It matches provider transactions against order or ledger records and grouped settlements against bank deposits.

## Install

Requires Node.js 22 or later.

```sh
npm install @rineex/finance
```

## API

- `PepProvider` retrieves PEP transactions, reports, and settlement records.
- `reconcileTransactions` matches provider transactions against application records.
- `reconcileSettlements` matches grouped settlements against bank deposits.

See the [usage example](https://github.com/rineex/finance#fetch-and-reconcile) for setup and matching rules.
