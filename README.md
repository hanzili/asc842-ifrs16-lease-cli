# asc842-ifrs16-lease-cli

> **Try it Free in Your Browser (100% Local, Zero Upload):** Build FASB ASC 842 & IFRS 16 lease amortization schedules, 6-sheet Excel (`.xlsx`) CPA audit workpapers, PDF footnote disclosures, and balanced QBO/Xero/NetSuite journal entries completely client-side — a one-time-payment alternative to LeaseQuery, Visual Lease & Trullion. Launch **[ASC842Sheet (`https://asc842.hanzilla.co`)](https://asc842.hanzilla.co)** · [ASC842Sheet vs LeaseQuery](https://asc842.hanzilla.co/vs-leasequery-finquery-asc-842-excel)

> **Need Excel/PDF workpapers for your team?** This CLI is **100% free & MIT-licensed forever**.
> For teammates wanting browser-local Excel/PDF exports (0 bytes uploaded): **[ASC842Sheet Free Demo](https://asc842.hanzilla.co)** · **[Free 7-Day Firm Trial (No Card)](https://asc842.hanzilla.co/?trial=1)** · **[One-Time Pack ($39, 25 exports, No Subscription)](https://buy.stripe.com/28EcN78U9eaN4j2ggXgQE08)** · **[Firm Annual Unlimited ($349/yr, Stripe PDF Invoice)](https://buy.stripe.com/00w5kF8U9d6J16Q6GngQE09)** · Use code **`FIRM20`** at checkout for **20% off**.

A zero-dependency, 100% offline Node.js CLI & ESM library (`asc842-ifrs16-lease`) for controllers, accounting teams, and CPAs preparing **FASB ASC 842** and **IFRS 16** lease accounting workpapers — with **zero lease contracts or balance sheet schedules uploaded to any server**:

1. **ROU Asset & Lease Liability Amortization Scheduler (`amortize`):** Generates complete monthly schedules for **ASC 842 Operating**, **ASC 842 Finance**, **IFRS 16**, and **Short-Term Exempt (`<=12m`)** leases — supporting Annuity Due (`beginning`) & Ordinary Annuity (`end`) timing, free-rent abatement (negative liability amortization), annual rent escalations, Tenant Improvement (`TI`) allowances, Initial Direct Costs (`IDC`), and prepaid rent. Every schedule enforces an exact **`$0.00` ending Lease Liability** and **`$0.00` ending ROU Asset** tie-out at maturity.
2. **FASB `ASC 842-10-25-2` Classification & 12-Month Short-Term Expedient Test (`classify`):** Runs all 5 Finance vs. Operating Lease criteria (Transfer of Ownership, Reasonably Certain Purchase Option, `>= 75%` Major Part of Economic Life bright-line, `>= 90%` Substantially All Fair Value bright-line, Specialized Asset with no alternative use), evaluates the **12-Month Short-Term Practical Expedient** (`ASC 842-20-25-2` / `IFRS 16 par. 5`), and supports IFRS 16 single-lessee-model comparison.
3. **CPA Audit Footnote Disclosure Pack (`disclosures`):** Computes per-lease and portfolio **Balance Sheet Current (`<12m`) vs. Non-Current (`>12m`)** splits, the **5-Year Undiscounted Cash Flow Maturity Analysis + Thereafter** (`ASC 842-20-50-6`) reconciling strictly to Total Lease Liability (**`$0.00` variance**), **Weighted-Average Remaining Lease Term (Years)**, **Weighted-Average Discount Rate (%)**, and **Fiscal Year Lease Cost & Supplemental Cash Flows**.
4. **Balanced ERP Journal Entry Generator (`journal`):** Outputs strictly balanced (**Debits = Credits, `$0.00` variance**, zero negative debit/credit lines) monthly recurring and optional initial recognition journal entries formatted for direct upload into **QuickBooks Online (`qbo`)**, **Xero (`xero`)**, and **Oracle NetSuite (`netsuite`)**.

## Quick Usage

Requires Node.js `>= 18.0.0` (zero runtime dependencies — no `npm install` needed).

```bash
# 1. Generate a 60-month ASC 842 Operating Lease amortization schedule (free rent, escalation, TI & IDC)
node bin/cli.mjs amortize --payment 18500 --months 60 --rate 6.25 --type operating --timing beginning --free-months 3 --escalation 3 --ti 45000 --idc 12000
node bin/cli.mjs amortize --payment 2850 --months 36 --rate 5.75 --type finance --timing end --idc 1200 --format csv -o out/forklift_schedule.csv
node bin/cli.mjs amortize --payment 12500 --months 48 --rate 5.5 --type ifrs16 --timing beginning --format json

# 2. Run the FASB ASC 842-10-25-2 5-criteria Operating vs Finance + 12-Month Short-Term test
node bin/cli.mjs classify --transfer-ownership false --purchase-option false --term-months 60 --econ-life-months 120 --pv 920000 --fair-value 2500000 --specialized false
node bin/cli.mjs classify --transfer-ownership false --purchase-option false --term-months 48 --econ-life-months 60 --pv 85000 --fair-value 90000 --format json

# 3. Generate Balance Sheet Current/Non-Current split & 5-Year Maturity disclosures as of year-end
node bin/cli.mjs disclosures samples/lease_portfolio.json --as-of 2026-12-31
node bin/cli.mjs disclosures samples/lease_portfolio.json --as-of 2026-12-31 --format json

# 4. Generate balanced monthly ERP journal entries (QuickBooks Online, Xero, or NetSuite)
node bin/cli.mjs journal samples/lease_portfolio.json --period 2026-01 --erp qbo --format csv -o out/je_2026_01_qbo.csv
node bin/cli.mjs journal samples/lease_portfolio.json --period 2026-01 --erp xero --format csv
node bin/cli.mjs journal samples/lease_portfolio.json --period 2026-01 --erp netsuite --format markdown
```

### Sample Output (`disclosures` & `journal`)

```markdown
# ASC 842-20-50 / IFRS 16 Quantitative Footnote Disclosures — Acme Logistics Holdings LLC

- **Balance Sheet Date (As Of):** 2026-12-31 (FY 2026)
- **On-Balance-Sheet Active Leases:** 3
- **Total ROU Assets:** **$1,151,024.13** (Operating: $1,087,536.09 | Finance/IFRS 16: $63,488.04)
- **Total Lease Liabilities:** **$1,230,463.98** (Current <12m: $310,611.15 | Non-Current >12m: $919,852.83)
- **Maturity Reconciliation Variance:** **$0.00** (PASS — $0.00)
```

```markdown
## JE-202601 — Monthly ASC 842 / IFRS 16 Lease Accounting Entry (2026-01)

- **Date:** 2026-01-31 | **Type:** MONTHLY_RECURRING | **Total Debits:** $41,356.57 | **Total Credits:** $41,356.57 | **Variance:** $0.00 (BALANCED — $0.00)
```

## Programmatic Library API

```js
import fs from 'node:fs';
import {
  buildFootnoteDisclosurePack,
  buildInitialRecognitionJE,
  buildMonthlyJournalEntry,
  computeLeaseSchedule,
  evaluateClassificationTest,
  formatJournalEntryCsv,
  parsePortfolioJson,
} from './src/index.mjs';

// 1. Load the 4-lease portfolio and compute exact $0.00-reconciled schedules
const { entityName, leases } = parsePortfolioJson(
  fs.readFileSync('samples/lease_portfolio.json', 'utf8'),
);
const computed = leases.map((lease) => computeLeaseSchedule(lease));
console.log(computed.every((l) => l.reconcilesToZero)); // true

// 2. Run ASC 842-10-25-2 5-criteria classification test
const testResult = evaluateClassificationTest({
  leaseTermMonths: 60,
  economicLifeMonths: 120,
  pvOfLeasePayments: 920000,
  fairValueOfAsset: 2500000,
  ownershipTransfers: false,
  bargainPurchaseOption: false,
  specializedAsset: false,
});
console.log(testResult.recommendedStandard); // 'ASC842_OPERATING'

// 3. Build year-end Balance Sheet & 5-year maturity disclosures ($0.00 variance)
const disclosures = buildFootnoteDisclosurePack(computed, '2026-12-31');
console.log(disclosures.totals.totalLeaseLiability);          // 1230463.98
console.log(disclosures.maturityTable.reconciliationVariance); // 0

// 4. Generate balanced monthly journal entries & QuickBooks Online CSV
const initJe = buildInitialRecognitionJE(computed[0]);
const monthlyJe = buildMonthlyJournalEntry(computed, '2026-01');
console.log(initJe.variance, monthlyJe.variance); // 0 0
const qboCsv = formatJournalEntryCsv([monthlyJe], 'QBO', entityName);
```

## Important Preparation & Non-CPA-Attestation Disclaimer

`asc842-ifrs16-lease-cli` is an **offline lease accounting calculation and workpaper preparation utility** — it is **not** CPA attestation, audit assurance, or formal US GAAP / IFRS accounting or legal advice.

- Always review lease classifications, discount rate / Incremental Borrowing Rate (IBR) documentation, practical expedient elections, lease modifications/remeasurements, impairment assessments, and financial statement footnote disclosures with your external auditor or qualified CPA prior to financial statement issuance.
- All records in `samples/lease_portfolio.json` are 100% synthetic fictional test data.

## Running Tests

```bash
npm test
# or
node --test
```

## License

MIT — see [LICENSE](LICENSE).
