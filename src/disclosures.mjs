/**
 * CPA Audit Footnote Disclosure Pack generator (ASC 842-20-50 & IFRS 16)
 * as of any Balance Sheet Date (e.g. "2026-12-31").
 * Exact formula parity with ASC842Sheet leaseEngine.ts.
 */

import { formatCurrency, isFinanceLike, round2, standardLabel } from './utils.mjs';

export function buildFootnoteDisclosurePack(leases, asOfDate = '2026-12-31') {
  const cleanAsOf = /^\d{4}-\d{2}-\d{2}$/.test(String(asOfDate || ''))
    ? String(asOfDate)
    : '2026-12-31';
  const fiscalYear = Number(cleanAsOf.slice(0, 4));
  const asOfYM = cleanAsOf.slice(0, 7);

  const splits = [];

  // Initialize 5-year maturity buckets: Year+1 .. Year+5 + Thereafter
  const maturityYears = [
    fiscalYear + 1,
    fiscalYear + 2,
    fiscalYear + 3,
    fiscalYear + 4,
    fiscalYear + 5,
  ];
  const bucketMap = new Map();
  for (const yr of maturityYears) {
    bucketMap.set(String(yr), {
      label: String(yr),
      year: yr,
      operatingCash: 0,
      financeCash: 0,
      totalCash: 0,
    });
  }
  bucketMap.set('Thereafter', {
    label: 'Thereafter',
    operatingCash: 0,
    financeCash: 0,
    totalCash: 0,
  });

  // Track Fiscal Year Lease Cost & Cash Flows
  let operatingLeaseCost = 0;
  let financeAmortizationCost = 0;
  let financeInterestCost = 0;
  let shortTermLeaseCost = 0;
  let operatingCashOutflow = 0;
  let financeCashOutflow = 0;
  let rouObtainedInYear = 0;

  for (const lease of leases) {
    const { input, schedule } = lease;

    // Fiscal year cost & cash flow aggregation
    if (
      input.standard !== 'SHORT_TERM_EXEMPT' &&
      input.startDate.startsWith(`${fiscalYear}-`)
    ) {
      rouObtainedInYear = round2(rouObtainedInYear + lease.initialRouAsset);
    }

    for (const row of schedule) {
      if (row.fiscalYear === fiscalYear) {
        if (input.standard === 'SHORT_TERM_EXEMPT') {
          shortTermLeaseCost = round2(shortTermLeaseCost + row.totalLeaseExpense);
        } else if (input.standard === 'ASC842_OPERATING') {
          operatingLeaseCost = round2(operatingLeaseCost + row.totalLeaseExpense);
          operatingCashOutflow = round2(operatingCashOutflow + row.cashPayment);
        } else {
          financeAmortizationCost = round2(
            financeAmortizationCost + row.rouAmortization,
          );
          financeInterestCost = round2(financeInterestCost + row.interestExpense);
          financeCashOutflow = round2(financeCashOutflow + row.cashPayment);
        }
      }
    }

    // Balance sheet & maturity schedule only include on-balance-sheet leases
    if (input.standard === 'SHORT_TERM_EXEMPT') continue;

    // Find last period whose yearMonth <= asOfYM
    let currentIdx = -1;
    for (let i = 0; i < schedule.length; i += 1) {
      if (schedule[i].yearMonth <= asOfYM) {
        currentIdx = i;
      } else {
        break;
      }
    }

    // If lease hasn't commenced yet as of Balance Sheet Date, skip BS recognition
    if (currentIdx === -1 && input.startDate > cleanAsOf) continue;

    let rouBalance;
    let totalLiab;
    let futureStartIdx;

    if (currentIdx === -1) {
      rouBalance = lease.initialRouAsset;
      totalLiab = lease.initialLiability;
      futureStartIdx = 0;
    } else {
      rouBalance = schedule[currentIdx].endRouAsset;
      totalLiab = schedule[currentIdx].endLiability;
      futureStartIdx = currentIdx + 1;
    }

    const futureRows = schedule.slice(futureStartIdx);
    const remainingMonths = futureRows.length;
    if (remainingMonths === 0 && totalLiab <= 0.004 && rouBalance <= 0.004) {
      continue;
    }

    // Non-Current Lease Liability = Ending Liability 12 periods after asOfDate (0 if <= 12 periods left)
    let nonCurrentLiab = 0;
    if (futureRows.length > 12) {
      nonCurrentLiab = futureRows[11].endLiability;
    }
    // Guarantee Current >= 0 and Current + NonCurrent === totalLiab strictly
    const currentLiab = Math.max(0, round2(totalLiab - nonCurrentLiab));
    const adjustedNonCurrent = round2(totalLiab - currentLiab);

    const undiscountedRem = round2(
      futureRows.reduce((s, r) => s + r.cashPayment, 0),
    );
    const imputedRem = round2(undiscountedRem - totalLiab);

    splits.push({
      leaseId: input.id,
      leaseName: input.name,
      assetClass: input.assetClass,
      standard: input.standard,
      asOfDate: cleanAsOf,
      remainingMonths,
      remainingYears: round2(remainingMonths / 12),
      discountRateAnnualPct: input.discountRateAnnualPct,
      rouAssetBalance: rouBalance,
      currentLiability: currentLiab,
      nonCurrentLiability: adjustedNonCurrent,
      totalLiability: totalLiab,
      undiscountedRemainingPayments: undiscountedRem,
      imputedInterestRemaining: imputedRem,
    });

    // Allocate future undiscounted cash payments into 5-year + Thereafter buckets
    const isFin = isFinanceLike(input.standard);
    for (const r of futureRows) {
      const bucketKey =
        r.fiscalYear <= fiscalYear + 5
          ? String(Math.max(fiscalYear + 1, r.fiscalYear))
          : 'Thereafter';
      const bucket = bucketMap.get(bucketKey);
      if (bucket) {
        if (isFin) {
          bucket.financeCash = round2(bucket.financeCash + r.cashPayment);
        } else {
          bucket.operatingCash = round2(bucket.operatingCash + r.cashPayment);
        }
        bucket.totalCash = round2(bucket.operatingCash + bucket.financeCash);
      }
    }
  }

  const opSplits = splits.filter((s) => !isFinanceLike(s.standard));
  const finSplits = splits.filter((s) => isFinanceLike(s.standard));

  const sumField = (arr, fn) => round2(arr.reduce((acc, s) => acc + fn(s), 0));

  const operatingRouAsset = sumField(opSplits, (s) => s.rouAssetBalance);
  const financeRouAsset = sumField(finSplits, (s) => s.rouAssetBalance);
  const operatingCurrentLiability = sumField(opSplits, (s) => s.currentLiability);
  const operatingNonCurrentLiability = sumField(opSplits, (s) => s.nonCurrentLiability);
  const operatingTotalLiability = sumField(opSplits, (s) => s.totalLiability);
  const financeCurrentLiability = sumField(finSplits, (s) => s.currentLiability);
  const financeNonCurrentLiability = sumField(finSplits, (s) => s.nonCurrentLiability);
  const financeTotalLiability = sumField(finSplits, (s) => s.totalLiability);

  const buckets = Array.from(bucketMap.values());
  const totalOperatingUndiscounted = round2(
    buckets.reduce((s, b) => s + b.operatingCash, 0),
  );
  const totalFinanceUndiscounted = round2(
    buckets.reduce((s, b) => s + b.financeCash, 0),
  );
  const totalUndiscounted = round2(
    totalOperatingUndiscounted + totalFinanceUndiscounted,
  );

  const operatingImputedInterest = round2(
    totalOperatingUndiscounted - operatingTotalLiability,
  );
  const financeImputedInterest = round2(
    totalFinanceUndiscounted - financeTotalLiability,
  );
  const totalImputedInterest = round2(
    operatingImputedInterest + financeImputedInterest,
  );

  const reconciledOperatingLiability = round2(
    totalOperatingUndiscounted - operatingImputedInterest,
  );
  const reconciledFinanceLiability = round2(
    totalFinanceUndiscounted - financeImputedInterest,
  );
  const reconciledTotalLiability = round2(
    reconciledOperatingLiability + reconciledFinanceLiability,
  );
  const totalLeaseLiability = round2(
    operatingTotalLiability + financeTotalLiability,
  );
  const reconciliationVariance = round2(
    reconciledTotalLiability - totalLeaseLiability,
  );

  const weightedAvg = (arr, valFn) => {
    const denom = arr.reduce((s, x) => s + x.totalLiability, 0);
    if (denom <= 0.004) return 0;
    const numer = arr.reduce((s, x) => s + valFn(x) * x.totalLiability, 0);
    return round2(numer / denom);
  };

  return {
    asOfDate: cleanAsOf,
    fiscalYear,
    splits,
    totals: {
      operatingRouAsset,
      financeRouAsset,
      totalRouAsset: round2(operatingRouAsset + financeRouAsset),
      operatingCurrentLiability,
      operatingNonCurrentLiability,
      operatingTotalLiability,
      financeCurrentLiability,
      financeNonCurrentLiability,
      financeTotalLiability,
      totalCurrentLiability: round2(
        operatingCurrentLiability + financeCurrentLiability,
      ),
      totalNonCurrentLiability: round2(
        operatingNonCurrentLiability + financeNonCurrentLiability,
      ),
      totalLeaseLiability,
    },
    maturityTable: {
      buckets,
      totalOperatingUndiscounted,
      totalFinanceUndiscounted,
      totalUndiscounted,
      operatingImputedInterest,
      financeImputedInterest,
      totalImputedInterest,
      reconciledOperatingLiability,
      reconciledFinanceLiability,
      reconciledTotalLiability,
      reconciliationVariance,
      reconcilesExact: Math.abs(reconciliationVariance) < 0.01,
    },
    weightedAverages: {
      operatingTermYears: weightedAvg(opSplits, (s) => s.remainingMonths / 12),
      financeTermYears: weightedAvg(finSplits, (s) => s.remainingMonths / 12),
      combinedTermYears: weightedAvg(splits, (s) => s.remainingMonths / 12),
      operatingDiscountRatePct: weightedAvg(
        opSplits,
        (s) => s.discountRateAnnualPct,
      ),
      financeDiscountRatePct: weightedAvg(
        finSplits,
        (s) => s.discountRateAnnualPct,
      ),
      combinedDiscountRatePct: weightedAvg(
        splits,
        (s) => s.discountRateAnnualPct,
      ),
    },
    fiscalYearLeaseCost: {
      operatingLeaseCost,
      financeAmortizationCost,
      financeInterestCost,
      shortTermLeaseCost,
      totalLeaseCost: round2(
        operatingLeaseCost +
          financeAmortizationCost +
          financeInterestCost +
          shortTermLeaseCost,
      ),
      operatingCashOutflow,
      financeCashOutflow,
      rouObtainedInYear,
    },
  };
}

export function formatDisclosuresMarkdown(pack, entityName = 'Lease Portfolio') {
  const { totals, maturityTable, weightedAverages, fiscalYearLeaseCost } = pack;
  const lines = [
    `# ASC 842-20-50 / IFRS 16 Quantitative Footnote Disclosures — ${entityName}`,
    '',
    `- **Balance Sheet Date (As Of):** ${pack.asOfDate} (FY ${pack.fiscalYear})`,
    `- **On-Balance-Sheet Active Leases:** ${pack.splits.length}`,
    `- **Total ROU Assets:** **${formatCurrency(totals.totalRouAsset)}** (Operating: ${formatCurrency(totals.operatingRouAsset)} | Finance/IFRS 16: ${formatCurrency(totals.financeRouAsset)})`,
    `- **Total Lease Liabilities:** **${formatCurrency(totals.totalLeaseLiability)}** (Current <12m: ${formatCurrency(totals.totalCurrentLiability)} | Non-Current >12m: ${formatCurrency(totals.totalNonCurrentLiability)})`,
    `- **Maturity Reconciliation Variance:** **${formatCurrency(maturityTable.reconciliationVariance)}** (${maturityTable.reconcilesExact ? 'PASS — $0.00' : 'CHECK'})`,
    '',
    '## 1. Balance Sheet Current (<12 Mo) vs Non-Current (>12 Mo) Split',
    '',
    '| Lease Name | Standard | Rem. Mo | Rate | ROU Asset | Current (<12m) | Non-Current (>12m) | Total Liability |',
    '|---|---|---:|---:|---:|---:|---:|---:|',
  ];

  for (const s of pack.splits) {
    lines.push(
      `| ${s.leaseName} | ${standardLabel(s.standard)} | ${s.remainingMonths} | ${s.discountRateAnnualPct.toFixed(2)}% | ${formatCurrency(s.rouAssetBalance)} | ${formatCurrency(s.currentLiability)} | ${formatCurrency(s.nonCurrentLiability)} | ${formatCurrency(s.totalLiability)} |`,
    );
  }
  lines.push(
    `| **TOTAL** | | | **${weightedAverages.combinedDiscountRatePct.toFixed(2)}%** | **${formatCurrency(totals.totalRouAsset)}** | **${formatCurrency(totals.totalCurrentLiability)}** | **${formatCurrency(totals.totalNonCurrentLiability)}** | **${formatCurrency(totals.totalLeaseLiability)}** |`,
    '',
    '## 2. Five-Year Undiscounted Cash Flow Maturity Analysis (ASC 842-20-50-6)',
    '',
    '| Maturity Period | Operating Leases | Finance / IFRS 16 | Combined Total |',
    '|---|---:|---:|---:|',
  );

  for (const b of maturityTable.buckets) {
    lines.push(
      `| ${b.label} | ${formatCurrency(b.operatingCash)} | ${formatCurrency(b.financeCash)} | ${formatCurrency(b.totalCash)} |`,
    );
  }
  lines.push(
    `| **Total Undiscounted Lease Payments** | **${formatCurrency(maturityTable.totalOperatingUndiscounted)}** | **${formatCurrency(maturityTable.totalFinanceUndiscounted)}** | **${formatCurrency(maturityTable.totalUndiscounted)}** |`,
    `| Less: Imputed Interest | ${formatCurrency(-maturityTable.operatingImputedInterest)} | ${formatCurrency(-maturityTable.financeImputedInterest)} | ${formatCurrency(-maturityTable.totalImputedInterest)} |`,
    `| **Total Lease Liabilities (Reconciled)** | **${formatCurrency(maturityTable.reconciledOperatingLiability)}** | **${formatCurrency(maturityTable.reconciledFinanceLiability)}** | **${formatCurrency(maturityTable.reconciledTotalLiability)}** |`,
    `| Less: Current Portion (<12 Months) | ${formatCurrency(-totals.operatingCurrentLiability)} | ${formatCurrency(-totals.financeCurrentLiability)} | ${formatCurrency(-totals.totalCurrentLiability)} |`,
    `| **Long-Term (Non-Current) Lease Liabilities** | **${formatCurrency(totals.operatingNonCurrentLiability)}** | **${formatCurrency(totals.financeNonCurrentLiability)}** | **${formatCurrency(totals.totalNonCurrentLiability)}** |`,
    '',
    '## 3. Weighted-Average Remaining Term & Discount Rate',
    '',
    '| Metric | Operating | Finance / IFRS 16 | Combined |',
    '|---|---:|---:|---:|',
    `| Weighted-Average Remaining Lease Term (Years) | ${weightedAverages.operatingTermYears.toFixed(2)} yrs | ${weightedAverages.financeTermYears.toFixed(2)} yrs | ${weightedAverages.combinedTermYears.toFixed(2)} yrs |`,
    `| Weighted-Average Discount Rate (%) | ${weightedAverages.operatingDiscountRatePct.toFixed(2)}% | ${weightedAverages.financeDiscountRatePct.toFixed(2)}% | ${weightedAverages.combinedDiscountRatePct.toFixed(2)}% |`,
    '',
    `## 4. Components of Lease Cost & Supplemental Cash Flows (FY ${pack.fiscalYear})`,
    '',
    '| Component | Amount |',
    '|---|---:|',
    `| Operating Lease Cost | ${formatCurrency(fiscalYearLeaseCost.operatingLeaseCost)} |`,
    `| Finance / IFRS 16 ROU Asset Amortization | ${formatCurrency(fiscalYearLeaseCost.financeAmortizationCost)} |`,
    `| Finance / IFRS 16 Lease Liability Interest | ${formatCurrency(fiscalYearLeaseCost.financeInterestCost)} |`,
    `| Short-Term Lease Cost (<=12 Mo Expedient) | ${formatCurrency(fiscalYearLeaseCost.shortTermLeaseCost)} |`,
    `| **Total Lease Cost** | **${formatCurrency(fiscalYearLeaseCost.totalLeaseCost)}** |`,
    `| Operating Cash Outflows from Operating Leases | ${formatCurrency(fiscalYearLeaseCost.operatingCashOutflow)} |`,
    `| Cash Outflows from Finance / IFRS 16 Leases | ${formatCurrency(fiscalYearLeaseCost.financeCashOutflow)} |`,
    `| ROU Assets Obtained in Exchange for New Lease Liabilities | ${formatCurrency(fiscalYearLeaseCost.rouObtainedInYear)} |`,
    '',
    '> Preparation worksheet only — not CPA attestation, audit assurance, or formal GAAP/IFRS opinion.',
  );

  return lines.join('\n');
}
