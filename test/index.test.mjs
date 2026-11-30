import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  buildFootnoteDisclosurePack,
  buildInitialRecognitionJE,
  buildMonthlyCashPayments,
  buildMonthlyJournalEntry,
  computeLeaseSchedule,
  computePresentValue,
  evaluateClassificationTest,
  formatJournalEntryCsv,
  parsePortfolioCsv,
  parsePortfolioJson,
  round2,
} from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(ROOT, 'bin', 'cli.mjs');
const SAMPLE_PORTFOLIO_JSON = path.join(ROOT, 'samples', 'lease_portfolio.json');

test('1. Present Value calculation distinguishes Annuity Due (BEGINNING) vs Ordinary Annuity (END) and handles 0% rate', () => {
  const payments = Array(12).fill(1000);
  const pvBeg = computePresentValue(payments, 6.0, 'BEGINNING');
  const pvEnd = computePresentValue(payments, 6.0, 'END');

  // Annuity due PV = ordinary annuity PV * (1 + r)
  assert.ok(pvBeg > pvEnd, 'BEGINNING timing must yield higher PV than END timing');
  const expectedRatio = round2(pvEnd * (1 + 0.06 / 12));
  assert.ok(Math.abs(pvBeg - expectedRatio) <= 0.02);

  // Exact known textbook values for $1,000/mo x 12 mo @ 6% annual (0.5%/mo)
  assert.equal(pvEnd, 11618.93);
  assert.equal(pvBeg, 11677.03);

  // 0% discount rate equals undiscounted sum
  assert.equal(computePresentValue(payments, 0, 'BEGINNING'), 12000);
  assert.equal(computePresentValue(payments, 0, 'END'), 12000);
});

test('2. buildMonthlyCashPayments applies free-rent abatement, annual escalations, and purchase option', () => {
  const payments = buildMonthlyCashPayments({
    termMonths: 24,
    baseMonthlyPayment: 10000,
    freeRentMonths: 2,
    annualEscalationPct: 3,
    purchaseOptionAmount: 5000,
  });

  assert.equal(payments.length, 24);
  assert.equal(payments[0], 0);
  assert.equal(payments[1], 0);
  assert.equal(payments[2], 10000);
  assert.equal(payments[11], 10000);
  assert.equal(payments[12], 10300); // Year 2 escalated by 3%
  assert.equal(payments[23], 15300); // Year 2 escalated + $5,000 purchase option
});

test('3. ASC 842 Operating Lease schedule handles free rent, escalations, TI, IDC and reconciles to exact $0.00', () => {
  const lease = computeLeaseSchedule({
    id: 'hq-office-60m',
    name: 'HQ Office — Suite 400 (Austin, TX)',
    lessor: 'Capitol Tower Properties LP',
    assetClass: 'Office',
    standard: 'ASC842_OPERATING',
    startDate: '2026-01-01',
    termMonths: 60,
    baseMonthlyPayment: 18500,
    freeRentMonths: 3,
    annualEscalationPct: 3.0,
    paymentTiming: 'BEGINNING',
    discountRateAnnualPct: 6.25,
    prepaidRent: 0,
    initialDirectCosts: 12000,
    leaseIncentives: 45000,
  });

  assert.equal(lease.schedule.length, 60);
  assert.equal(lease.endDate, '2030-12-31');
  // Initial ROU = Initial Liability + Prepaid (0) + IDC (12,000) - TI (45,000)
  assert.equal(lease.initialRouAsset, round2(lease.initialLiability + 12000 - 45000));

  // Free-rent months 1-3 have $0 cash payment and negative liability reduction (interest accretion)
  assert.equal(lease.schedule[0].cashPayment, 0);
  assert.ok(lease.schedule[0].interestExpense > 0);
  assert.ok(lease.schedule[0].principalReduction < 0);
  assert.ok(lease.schedule[0].endLiability > lease.schedule[0].begLiability);

  // Straight-line single lease expense holds on periods 1..59
  assert.equal(lease.schedule[0].totalLeaseExpense, lease.straightLineMonthlyExpense);
  assert.equal(lease.schedule[29].totalLeaseExpense, lease.straightLineMonthlyExpense);

  // Strict $0.00 maturity tie-out
  assert.equal(lease.endingLiabilityAtMaturity, 0);
  assert.equal(lease.endingRouAssetAtMaturity, 0);
  assert.equal(lease.reconcilesToZero, true);
  assert.equal(lease.schedule.at(-1).endLiability, 0);
  assert.equal(lease.schedule.at(-1).endRouAsset, 0);

  // Sum of period expenses equals totalLeaseCost
  const sumExp = round2(lease.schedule.reduce((s, r) => s + r.totalLeaseExpense, 0));
  assert.equal(sumExp, lease.totalLeaseCost);
});

test('4. ASC 842 Finance Lease schedule produces front-loaded expense and reconciles to exact $0.00', () => {
  const lease = computeLeaseSchedule({
    id: 'forklift-fleet-36m',
    name: 'Electric Forklift Fleet (4 Units)',
    standard: 'ASC842_FINANCE',
    startDate: '2026-01-01',
    termMonths: 36,
    baseMonthlyPayment: 2850,
    paymentTiming: 'END',
    discountRateAnnualPct: 5.75,
    initialDirectCosts: 1200,
  });

  assert.equal(lease.schedule.length, 36);
  assert.equal(lease.initialRouAsset, round2(lease.initialLiability + 1200));
  // Front-loaded expense: period 1 interest > period 35 interest, and ROU amortization is straight-line
  assert.ok(lease.schedule[0].interestExpense > lease.schedule[34].interestExpense);
  assert.equal(lease.schedule[0].rouAmortization, lease.schedule[18].rouAmortization);
  assert.ok(lease.schedule[0].totalLeaseExpense > lease.schedule[34].totalLeaseExpense);

  // Exact $0.00 maturity tie-out
  assert.equal(lease.endingLiabilityAtMaturity, 0);
  assert.equal(lease.endingRouAssetAtMaturity, 0);
  assert.equal(lease.reconcilesToZero, true);
});

test('5. IFRS 16 single-model schedule matches Finance front-loaded pattern and reconciles to exact $0.00', () => {
  const ifrs = computeLeaseSchedule({
    name: 'London Office (IFRS 16)',
    standard: 'IFRS16',
    startDate: '2026-01-01',
    termMonths: 48,
    baseMonthlyPayment: 12500,
    freeRentMonths: 2,
    annualEscalationPct: 2.0,
    paymentTiming: 'BEGINNING',
    discountRateAnnualPct: 5.5,
    initialDirectCosts: 6000,
    leaseIncentives: 15000,
  });

  assert.equal(ifrs.schedule.length, 48);
  assert.equal(ifrs.endingLiabilityAtMaturity, 0);
  assert.equal(ifrs.endingRouAssetAtMaturity, 0);
  assert.equal(ifrs.reconcilesToZero, true);
  // Straight-line ROU amortization across non-terminal periods
  assert.equal(ifrs.schedule[0].rouAmortization, ifrs.schedule[20].rouAmortization);
  assert.equal(
    ifrs.schedule[5].totalLeaseExpense,
    round2(ifrs.schedule[5].interestExpense + ifrs.schedule[5].rouAmortization),
  );
});

test('6. Short-Term Exempt (<=12m) lease stays off-balance-sheet with $0.00 ROU & Liability', () => {
  const shortTerm = computeLeaseSchedule({
    id: 'copier-12m-exempt',
    name: 'HQ Multifunction Copier Fleet (12-Mo)',
    standard: 'SHORT_TERM_EXEMPT',
    startDate: '2026-01-01',
    termMonths: 12,
    baseMonthlyPayment: 650,
    paymentTiming: 'BEGINNING',
    discountRateAnnualPct: 4.35,
  });

  assert.equal(shortTerm.initialLiability, 0);
  assert.equal(shortTerm.initialRouAsset, 0);
  assert.equal(shortTerm.endingLiabilityAtMaturity, 0);
  assert.equal(shortTerm.endingRouAssetAtMaturity, 0);
  assert.equal(shortTerm.reconcilesToZero, true);
  assert.equal(shortTerm.totalLeaseCost, 7800);
  assert.equal(shortTerm.schedule[0].totalLeaseExpense, 650);
  assert.equal(shortTerm.schedule[0].endLiability, 0);
  assert.equal(shortTerm.schedule[0].endRouAsset, 0);
});

test('7. Sample 4-lease portfolio JSON loads cleanly and every lease reconciles to $0.00 at maturity', () => {
  const jsonText = fs.readFileSync(SAMPLE_PORTFOLIO_JSON, 'utf8');
  const portfolio = parsePortfolioJson(jsonText);
  assert.equal(portfolio.leases.length, 4);

  const computed = portfolio.leases.map((l) => computeLeaseSchedule(l));
  for (const lease of computed) {
    assert.equal(lease.reconcilesToZero, true, `${lease.input.id} must reconcile to $0.00`);
    assert.equal(lease.endingLiabilityAtMaturity, 0);
    assert.equal(lease.endingRouAssetAtMaturity, 0);
  }
});

test('8. ASC 842-10-25-2 5-criteria classification test identifies Operating vs Finance leases across all 5 criteria', () => {
  // 0 criteria triggered -> ASC 842 Operating
  const op = evaluateClassificationTest({
    leaseTermMonths: 60,
    economicLifeMonths: 120,
    pvOfLeasePayments: 920000,
    fairValueOfAsset: 2500000,
    ownershipTransfers: false,
    bargainPurchaseOption: false,
    specializedAsset: false,
  });
  assert.equal(op.triggeredCount, 0);
  assert.equal(op.recommendedStandard, 'ASC842_OPERATING');
  assert.equal(op.termPctOfLife, 50);
  assert.equal(op.pvPctOfFairValue, 36.8);

  // Criterion (a): Transfer of ownership -> Finance
  const finA = evaluateClassificationTest({
    leaseTermMonths: 36,
    economicLifeMonths: 120,
    pvOfLeasePayments: 10000,
    fairValueOfAsset: 100000,
    ownershipTransfers: true,
    bargainPurchaseOption: false,
    specializedAsset: false,
  });
  assert.equal(finA.recommendedStandard, 'ASC842_FINANCE');
  assert.equal(finA.triggeredCount, 1);

  // Criterion (c): >= 75% economic life bright-line -> Finance
  const finC = evaluateClassificationTest({
    leaseTermMonths: 90,
    economicLifeMonths: 120,
    pvOfLeasePayments: 50000,
    fairValueOfAsset: 100000,
    ownershipTransfers: false,
    bargainPurchaseOption: false,
    specializedAsset: false,
  });
  assert.equal(finC.termPctOfLife, 75);
  assert.equal(finC.recommendedStandard, 'ASC842_FINANCE');

  // Criterion (d): >= 90% fair value bright-line -> Finance
  const finD = evaluateClassificationTest({
    leaseTermMonths: 36,
    economicLifeMonths: 120,
    pvOfLeasePayments: 90000,
    fairValueOfAsset: 100000,
    ownershipTransfers: false,
    bargainPurchaseOption: false,
    specializedAsset: false,
  });
  assert.equal(finD.pvPctOfFairValue, 90);
  assert.equal(finD.recommendedStandard, 'ASC842_FINANCE');

  // Criterion (e): Specialized asset -> Finance
  const finE = evaluateClassificationTest({
    leaseTermMonths: 36,
    economicLifeMonths: 120,
    pvOfLeasePayments: 40000,
    fairValueOfAsset: 100000,
    ownershipTransfers: false,
    bargainPurchaseOption: false,
    specializedAsset: true,
  });
  assert.equal(finE.recommendedStandard, 'ASC842_FINANCE');
});

test('9. 12-Month Short-Term Practical Expedient & IFRS 16 Single-Model classification rules', () => {
  // 12 months, no purchase option -> Short-Term Exempt when elected
  const shortTerm = evaluateClassificationTest({
    leaseTermMonths: 12,
    economicLifeMonths: 60,
    pvOfLeasePayments: 7500,
    fairValueOfAsset: 25000,
    ownershipTransfers: false,
    bargainPurchaseOption: false,
    specializedAsset: false,
    electShortTermExpedient: true,
  });
  assert.equal(shortTerm.shortTermEligible, true);
  assert.equal(shortTerm.recommendedStandard, 'SHORT_TERM_EXEMPT');

  // 12 months WITH reasonably certain purchase option -> NOT short-term eligible, Finance Lease
  const withPurchaseOpt = evaluateClassificationTest({
    leaseTermMonths: 12,
    economicLifeMonths: 60,
    pvOfLeasePayments: 7500,
    fairValueOfAsset: 25000,
    ownershipTransfers: false,
    bargainPurchaseOption: true,
    specializedAsset: false,
    electShortTermExpedient: true,
  });
  assert.equal(withPurchaseOpt.shortTermEligible, false);
  assert.equal(withPurchaseOpt.recommendedStandard, 'ASC842_FINANCE');

  // IFRS 16 framework for >12m lease -> IFRS16 single model even when 0 criteria triggered
  const ifrs = evaluateClassificationTest({
    leaseTermMonths: 36,
    economicLifeMonths: 120,
    pvOfLeasePayments: 40000,
    fairValueOfAsset: 200000,
    ownershipTransfers: false,
    bargainPurchaseOption: false,
    specializedAsset: false,
    framework: 'IFRS16',
  });
  assert.equal(ifrs.recommendedStandard, 'IFRS16');
});

test('10. Initial Recognition & Monthly Recurring Journal Entries balance to $0.00 across all 60 months of sample portfolio', () => {
  const portfolio = parsePortfolioJson(fs.readFileSync(SAMPLE_PORTFOLIO_JSON, 'utf8'));
  const computed = portfolio.leases.map((l) => computeLeaseSchedule(l));

  for (const lease of computed) {
    const initJe = buildInitialRecognitionJE(lease);
    assert.equal(initJe.isBalanced, true, `Initial JE for ${lease.input.id} must balance`);
    assert.equal(initJe.variance, 0);
    assert.equal(initJe.totalDebits, initJe.totalCredits);
  }

  // Verify every unique YYYY-MM across all 60 months (2026-01 through 2030-12)
  const yms = Array.from(
    new Set(computed.flatMap((l) => l.schedule.map((r) => r.yearMonth))),
  ).sort();
  assert.equal(yms.length, 60);

  for (const ym of yms) {
    const je = buildMonthlyJournalEntry(computed, ym);
    assert.equal(je.isBalanced, true, `Monthly JE for ${ym} must balance`);
    assert.equal(je.variance, 0);
    assert.equal(je.totalDebits, je.totalCredits);
    assert.ok(je.lines.length > 0);
    // No negative debits or credits allowed
    for (const line of je.lines) {
      assert.ok(line.debit >= 0 && line.credit >= 0);
    }
  }
});

test('11. ERP CSV exporters (QBO, Xero, NetSuite) produce valid schemas with balanced totals', () => {
  const portfolio = parsePortfolioJson(fs.readFileSync(SAMPLE_PORTFOLIO_JSON, 'utf8'));
  const computed = portfolio.leases.map((l) => computeLeaseSchedule(l));
  const pkt = buildMonthlyJournalEntry(computed, '2026-04');

  const qboCsv = formatJournalEntryCsv([pkt], 'QBO', portfolio.entityName);
  assert.match(qboCsv, /^JournalNo,JournalDate,AccountName,Debits,Credits,Description,Name,Class/);
  assert.match(qboCsv, /JE-202604/);

  const xeroCsv = formatJournalEntryCsv([pkt], 'XERO', portfolio.entityName);
  assert.match(xeroCsv, /^\*Narration,\*Date,Description,\*AccountCode,\*TaxRate,\*Amount/);
  // Sum of signed *Amount column in Xero must equal $0.00
  const xeroRows = xeroCsv.trim().split('\n').slice(1);
  let xeroSignedSum = 0;
  for (const row of xeroRows) {
    const m = row.match(/Tax Exempt \(0%\),(-?\d+\.\d{2}),/);
    assert.ok(m, `Expected signed amount in Xero row: ${row}`);
    xeroSignedSum += Number(m[1]);
  }
  assert.equal(round2(xeroSignedSum), 0);

  const nsCsv = formatJournalEntryCsv([pkt], 'NETSUITE', portfolio.entityName);
  assert.match(nsCsv, /^External ID,TranDate,Subsidiary,Currency,Account,Debit,Credit,Memo,Department,Class/);
  assert.match(nsCsv, /Acme Logistics Holdings LLC/);
});

test('12. Footnote Disclosure Pack computes Current/Non-Current split, 5-year maturity table ($0.00 variance), and weighted averages', () => {
  const portfolio = parsePortfolioJson(fs.readFileSync(SAMPLE_PORTFOLIO_JSON, 'utf8'));
  const computed = portfolio.leases.map((l) => computeLeaseSchedule(l));
  const pack = buildFootnoteDisclosurePack(computed, '2026-12-31');

  // 3 on-balance-sheet leases remain active after 2026-12-31 (copier-12m-exempt is off-BS)
  assert.equal(pack.splits.length, 3);
  assert.equal(pack.fiscalYear, 2026);

  // Every lease's Current + Non-Current === Total Liability
  for (const s of pack.splits) {
    assert.equal(round2(s.currentLiability + s.nonCurrentLiability), s.totalLiability);
    assert.ok(s.currentLiability >= 0 && s.nonCurrentLiability >= 0);
  }

  // Portfolio Current + Non-Current === Total Lease Liability
  assert.equal(
    round2(pack.totals.totalCurrentLiability + pack.totals.totalNonCurrentLiability),
    pack.totals.totalLeaseLiability,
  );

  // 5-Year Maturity Table + Thereafter - Imputed Interest reconciles strictly ($0.00 variance)
  assert.equal(pack.maturityTable.buckets.length, 6);
  assert.deepEqual(
    pack.maturityTable.buckets.map((b) => b.label),
    ['2027', '2028', '2029', '2030', '2031', 'Thereafter'],
  );
  assert.equal(pack.maturityTable.reconcilesExact, true);
  assert.equal(pack.maturityTable.reconciliationVariance, 0);
  assert.equal(pack.maturityTable.reconciledTotalLiability, pack.totals.totalLeaseLiability);

  // Weighted averages are within portfolio min/max bounds
  assert.ok(pack.weightedAverages.combinedTermYears > 2 && pack.weightedAverages.combinedTermYears < 4.5);
  assert.ok(pack.weightedAverages.combinedDiscountRatePct >= 5.75 && pack.weightedAverages.combinedDiscountRatePct <= 6.25);

  // Short-term copier cost ($7,800) included in FY2026 lease cost disclosures
  assert.equal(pack.fiscalYearLeaseCost.shortTermLeaseCost, 7800);
  assert.ok(pack.fiscalYearLeaseCost.totalLeaseCost > 300000);
});

test('13. CSV portfolio parser matches JSON portfolio inputs', () => {
  const csv = [
    'LeaseName,Lessor,AssetClass,Standard,StartDate,TermMonths,MonthlyPayment,FreeRentMonths,AnnualEscalationPct,PaymentTiming,DiscountRatePct,PrepaidRent,InitialDirectCosts,TIAllowance',
    '"HQ Office — Suite 400 (Austin, TX)","Capitol Tower Properties LP",Office,ASC842_OPERATING,2026-01-01,60,18500,3,3.0,BEGINNING,6.25,0,12000,45000',
  ].join('\n');
  const parsed = parsePortfolioCsv(csv);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].standard, 'ASC842_OPERATING');
  assert.equal(parsed[0].freeRentMonths, 3);
  assert.equal(parsed[0].leaseIncentives, 45000);
  const sched = computeLeaseSchedule(parsed[0]);
  assert.equal(sched.reconcilesToZero, true);
});

test('14. CLI integration: amortize command (markdown, json, csv, and -o output) across Operating, Finance & IFRS 16', () => {
  const jsonRaw = execFileSync(
    process.execPath,
    [
      CLI_PATH,
      'amortize',
      '--payment',
      '18500',
      '--months',
      '60',
      '--rate',
      '6.25',
      '--type',
      'operating',
      '--timing',
      'beginning',
      '--free-months',
      '3',
      '--escalation',
      '3',
      '--ti',
      '45000',
      '--idc',
      '12000',
      '--format',
      'json',
    ],
    { encoding: 'utf8' },
  );
  const op = JSON.parse(jsonRaw);
  assert.equal(op.reconcilesToZero, true);
  assert.equal(op.endingLiabilityAtMaturity, 0);
  assert.equal(op.endingRouAssetAtMaturity, 0);
  assert.equal(op.schedule.length, 60);

  const ifrsRaw = execFileSync(
    process.execPath,
    [
      CLI_PATH,
      'amortize',
      '--payment',
      '5000',
      '--months',
      '36',
      '--rate',
      '5.5',
      '--type',
      'ifrs16',
      '--timing',
      'end',
      '--format',
      'json',
    ],
    { encoding: 'utf8' },
  );
  const ifrs = JSON.parse(ifrsRaw);
  assert.equal(ifrs.input.standard, 'IFRS16');
  assert.equal(ifrs.endingLiabilityAtMaturity, 0);
  assert.equal(ifrs.endingRouAssetAtMaturity, 0);

  // CSV file output via -o
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asc842-cli-'));
  const outCsv = path.join(tmpDir, 'schedule.csv');
  try {
    execFileSync(
      process.execPath,
      [
        CLI_PATH,
        'amortize',
        '--payment',
        '2850',
        '--months',
        '36',
        '--rate',
        '5.75',
        '--type',
        'finance',
        '--timing',
        'end',
        '--format',
        'csv',
        '-o',
        outCsv,
      ],
      { encoding: 'utf8' },
    );
    const written = fs.readFileSync(outCsv, 'utf8');
    const lines = written.trim().split('\n');
    assert.equal(lines.length, 37); // header + 36 periods
    assert.match(lines[0], /^Period,PeriodStart,PeriodEnd,YearMonth,CashPayment/);
    // Last period ending liability & ROU asset are 0.00
    assert.match(lines[36], /,0\.00,.*,0\.00,/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('15. CLI integration: classify command evaluates 5 criteria and short-term expedient', () => {
  const outOp = execFileSync(
    process.execPath,
    [
      CLI_PATH,
      'classify',
      '--transfer-ownership',
      'false',
      '--purchase-option',
      'false',
      '--term-months',
      '60',
      '--econ-life-months',
      '120',
      '--pv',
      '920000',
      '--fair-value',
      '2500000',
      '--specialized',
      'false',
      '--format',
      'json',
    ],
    { encoding: 'utf8' },
  );
  const parsedOp = JSON.parse(outOp);
  assert.equal(parsedOp.recommendedStandard, 'ASC842_OPERATING');
  assert.equal(parsedOp.triggeredCount, 0);

  const outFin = execFileSync(
    process.execPath,
    [
      CLI_PATH,
      'classify',
      '--transfer-ownership',
      'false',
      '--purchase-option',
      'false',
      '--term-months',
      '48',
      '--econ-life-months',
      '60',
      '--pv',
      '85000',
      '--fair-value',
      '90000',
      '--specialized',
      'false',
      '--format',
      'markdown',
    ],
    { encoding: 'utf8' },
  );
  assert.match(outFin, /ASC 842 Finance Lease/);
  assert.match(outFin, /\*\*TRIGGERED\*\*/);
});

test('16. CLI integration: disclosures command generates reconciled Balance Sheet split & 5-year maturity pack', () => {
  const outJson = execFileSync(
    process.execPath,
    [
      CLI_PATH,
      'disclosures',
      SAMPLE_PORTFOLIO_JSON,
      '--as-of',
      '2026-12-31',
      '--format',
      'json',
    ],
    { encoding: 'utf8' },
  );
  const parsed = JSON.parse(outJson);
  assert.equal(parsed.asOfDate, '2026-12-31');
  assert.equal(parsed.maturityTable.reconcilesExact, true);
  assert.equal(parsed.maturityTable.reconciliationVariance, 0);
  assert.equal(parsed.splits.length, 3);

  const outMd = execFileSync(
    process.execPath,
    [CLI_PATH, 'disclosures', SAMPLE_PORTFOLIO_JSON, '--as-of', '2026-12-31'],
    { encoding: 'utf8' },
  );
  assert.match(outMd, /Five-Year Undiscounted Cash Flow Maturity Analysis/);
  assert.match(outMd, /PASS — \$0\.00/);
});

test('17. CLI integration: journal command outputs balanced QBO/Xero/NetSuite entries & rejects bad inputs cleanly', () => {
  const outQbo = execFileSync(
    process.execPath,
    [
      CLI_PATH,
      'journal',
      SAMPLE_PORTFOLIO_JSON,
      '--period',
      '2026-01',
      '--erp',
      'qbo',
      '--format',
      'csv',
    ],
    { encoding: 'utf8' },
  );
  assert.match(outQbo, /^JournalNo,JournalDate,AccountName,Debits,Credits/);
  assert.match(outQbo, /JE-202601/);

  const outJson = execFileSync(
    process.execPath,
    [
      CLI_PATH,
      'journal',
      SAMPLE_PORTFOLIO_JSON,
      '--period',
      '2026-01',
      '--erp',
      'netsuite',
      '--include-initial',
      'true',
      '--format',
      'json',
    ],
    { encoding: 'utf8' },
  );
  const parsed = JSON.parse(outJson);
  assert.equal(parsed.erp, 'NETSUITE');
  assert.equal(parsed.monthlyEntry.isBalanced, true);
  assert.equal(parsed.monthlyEntry.variance, 0);
  // 3 on-BS initial recognition entries + 1 monthly recurring entry
  assert.equal(parsed.packets.length, 4);
  for (const pkt of parsed.packets) {
    assert.equal(pkt.isBalanced, true);
    assert.equal(pkt.variance, 0);
  }

  // Invalid period returns exit code 1 with clear error message
  const badRun = spawnSync(
    process.execPath,
    [CLI_PATH, 'journal', SAMPLE_PORTFOLIO_JSON, '--period', '2026-1'],
    { encoding: 'utf8' },
  );
  assert.equal(badRun.status, 1);
  assert.match(badRun.stderr, /Invalid --period/);
});
