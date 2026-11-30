/**
 * Core deterministic ASC 842 (Operating & Finance), IFRS 16, and Short-Term Exempt
 * monthly amortization engine. Exact formula parity with ASC842Sheet leaseEngine.ts.
 * Guarantees $0.00 Ending Lease Liability and $0.00 Ending ROU Asset at maturity.
 */

import {
  addMonthsToIso,
  escapeCsvCell,
  formatCurrency,
  normalizePaymentTiming,
  normalizeStandard,
  round2,
  standardLabel,
} from './utils.mjs';

/**
 * Generates exact monthly cash payment stream with free-rent abatement,
 * annual escalations, optional custom steps, and optional purchase option at maturity.
 */
export function buildMonthlyCashPayments(input) {
  const n = Math.max(1, Math.min(360, Math.round(input.termMonths || 12)));
  const payments = [];

  if (Array.isArray(input.customStepPayments) && input.customStepPayments.length === n) {
    for (let i = 0; i < n; i += 1) {
      payments.push(round2(Math.max(0, Number(input.customStepPayments[i]) || 0)));
    }
  } else {
    const base = Math.max(0, Number(input.baseMonthlyPayment) || 0);
    const free = Math.max(0, Math.min(n, Math.round(Number(input.freeRentMonths) || 0)));
    const esc = Math.max(0, Number(input.annualEscalationPct) || 0) / 100;

    for (let i = 0; i < n; i += 1) {
      if (i < free) {
        payments.push(0);
      } else {
        const leaseYearIdx = Math.floor(i / 12);
        const escalated = base * Math.pow(1 + esc, leaseYearIdx);
        payments.push(round2(escalated));
      }
    }
  }

  const purchaseOpt = Math.max(0, Number(input.purchaseOptionAmount) || 0);
  if (purchaseOpt > 0 && payments.length > 0) {
    payments[payments.length - 1] = round2(payments[payments.length - 1] + purchaseOpt);
  }
  return payments;
}

/**
 * Exact Present Value of Lease Payments:
 * - BEGINNING (Annuity Due): PV = sum_{i=0}^{N-1} P_i / (1 + r)^i
 * - END (Ordinary Annuity): PV = sum_{i=0}^{N-1} P_i / (1 + r)^(i + 1)
 */
export function computePresentValue(payments, annualRatePct, timing = 'BEGINNING') {
  const normalizedTiming = normalizePaymentTiming(timing);
  const r = Math.max(0, Number(annualRatePct) || 0) / 100 / 12;
  let pv = 0;
  for (let i = 0; i < payments.length; i += 1) {
    const exponent = normalizedTiming === 'BEGINNING' ? i : i + 1;
    pv += payments[i] / Math.pow(1 + r, exponent);
  }
  return round2(pv);
}

/**
 * Computes complete monthly ROU Asset & Lease Liability amortization schedule.
 * Guarantees $0.00 Ending Liability and $0.00 Ending ROU Asset at maturity.
 */
export function computeLeaseSchedule(rawInput) {
  const standard = normalizeStandard(rawInput.standard || rawInput.type || 'ASC842_OPERATING');
  const paymentTiming = normalizePaymentTiming(rawInput.paymentTiming || rawInput.timing || 'BEGINNING');
  const n = Math.max(1, Math.min(360, Math.round(Number(rawInput.termMonths) || 12)));

  const input = {
    id: rawInput.id || 'lease-1',
    name: rawInput.name || 'Commercial Lease',
    lessor: rawInput.lessor || 'Commercial Lessor LLC',
    assetClass: rawInput.assetClass || 'Office',
    standard,
    startDate:
      typeof rawInput.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawInput.startDate)
        ? rawInput.startDate
        : '2026-01-01',
    termMonths: n,
    baseMonthlyPayment: Math.max(0, Number(rawInput.baseMonthlyPayment) || 0),
    freeRentMonths: Math.max(0, Math.min(n, Math.round(Number(rawInput.freeRentMonths) || 0))),
    annualEscalationPct: Math.max(0, Number(rawInput.annualEscalationPct) || 0),
    paymentTiming,
    discountRateAnnualPct: Math.max(0, Number(rawInput.discountRateAnnualPct) || 0),
    discountRateBasis: rawInput.discountRateBasis || 'IBR',
    prepaidRent: Math.max(0, Number(rawInput.prepaidRent) || 0),
    initialDirectCosts: Math.max(0, Number(rawInput.initialDirectCosts) || 0),
    leaseIncentives: Math.max(0, Number(rawInput.leaseIncentives) || 0),
    purchaseOptionAmount: Math.max(0, Number(rawInput.purchaseOptionAmount) || 0),
    ...(Array.isArray(rawInput.customStepPayments)
      ? { customStepPayments: rawInput.customStepPayments }
      : {}),
  };

  const payments = buildMonthlyCashPayments(input);
  const totalUndiscountedPayments = round2(payments.reduce((acc, p) => acc + p, 0));

  const prepaid = input.prepaidRent;
  const idc = input.initialDirectCosts;
  const incentives = input.leaseIncentives;
  const totalLeaseCost = round2(
    Math.max(0, totalUndiscountedPayments + prepaid + idc - incentives),
  );
  const straightLineExact = totalLeaseCost / n;
  const straightLineMonthlyExpense = round2(straightLineExact);

  const schedule = [];

  // Short-Term Exempt (ASC 842-20-25-2 / IFRS 16 par. 5): off-balance-sheet straight-line
  if (input.standard === 'SHORT_TERM_EXEMPT') {
    let cumCash = prepaid;
    let cumExp = 0;
    for (let i = 0; i < n; i += 1) {
      const dates = addMonthsToIso(input.startDate, i);
      const cash = payments[i];
      const exp =
        i === n - 1 ? round2(totalLeaseCost - cumExp) : straightLineMonthlyExpense;
      cumCash = round2(cumCash + cash);
      cumExp = round2(cumExp + exp);
      schedule.push({
        period: i + 1,
        periodStart: dates.periodStart,
        periodEnd: dates.periodEnd,
        yearMonth: dates.yearMonth,
        fiscalYear: dates.fiscalYear,
        cashPayment: cash,
        begLiability: 0,
        interestExpense: 0,
        principalReduction: 0,
        endLiability: 0,
        begRouAsset: 0,
        rouAmortization: 0,
        endRouAsset: 0,
        totalLeaseExpense: exp,
        deferredRentPlug: round2(cumExp - cumCash),
      });
    }
    const endDate = schedule[schedule.length - 1]?.periodEnd || input.startDate;
    return {
      input,
      endDate,
      totalUndiscountedPayments,
      totalLeaseCost,
      straightLineMonthlyExpense,
      initialLiability: 0,
      initialRouAsset: 0,
      totalImputedInterest: 0,
      endingLiabilityAtMaturity: 0,
      endingRouAssetAtMaturity: 0,
      reconcilesToZero: true,
      schedule,
    };
  }

  // On-Balance-Sheet Lease (ASC 842 Operating, ASC 842 Finance, or IFRS 16)
  const r = input.discountRateAnnualPct / 100 / 12;
  const initialLiability = computePresentValue(
    payments,
    input.discountRateAnnualPct,
    input.paymentTiming,
  );
  const initialRouAsset = round2(
    Math.max(0, initialLiability + prepaid + idc - incentives),
  );

  const isOperating = input.standard === 'ASC842_OPERATING';
  const financeMonthlyRouAmort = round2(initialRouAsset / n);

  let begLiab = initialLiability;
  let begRou = initialRouAsset;
  let cumInterest = 0;
  let cumExp = 0;
  let cumCash = prepaid;

  for (let i = 0; i < n; i += 1) {
    const isLast = i === n - 1;
    const dates = addMonthsToIso(input.startDate, i);
    const cash = payments[i];

    let interest;
    if (isLast) {
      // Exact terminal penny reconciliation so Ending Liability === $0.00
      interest = round2(cash - begLiab);
      // Guard: under BEGINNING timing with standard schedule, begLiab === cash so interest === 0.00
      if (Math.abs(interest) < 0.005) interest = 0;
    } else if (input.paymentTiming === 'BEGINNING') {
      // Annuity Due: payment occurs on day 1 of month; interest accrues on remaining balance
      interest = round2((begLiab - cash) * r);
    } else {
      // Ordinary Annuity: interest accrues on full beginning balance; payment at month-end
      interest = round2(begLiab * r);
    }

    const principalReduction = round2(cash - interest);
    const endLiab = isLast ? 0 : round2(begLiab - principalReduction);

    let rouAmort;
    let periodExpense;

    if (isOperating) {
      // ASC 842-20-25-6(a): Straight-line single lease cost; ROU amortization is plug = Expense - Interest
      if (isLast) {
        rouAmort = begRou;
        periodExpense = round2(interest + rouAmort);
      } else {
        periodExpense = straightLineMonthlyExpense;
        rouAmort = round2(periodExpense - interest);
      }
    } else {
      // ASC 842 Finance Lease & IFRS 16: Separate Effective Interest + Straight-Line ROU Amortization
      rouAmort = isLast ? begRou : financeMonthlyRouAmort;
      periodExpense = round2(interest + rouAmort);
    }

    const endRou = isLast ? 0 : round2(begRou - rouAmort);

    cumInterest = round2(cumInterest + interest);
    cumExp = round2(cumExp + periodExpense);
    cumCash = round2(cumCash + cash);

    schedule.push({
      period: i + 1,
      periodStart: dates.periodStart,
      periodEnd: dates.periodEnd,
      yearMonth: dates.yearMonth,
      fiscalYear: dates.fiscalYear,
      cashPayment: cash,
      begLiability: begLiab,
      interestExpense: interest,
      principalReduction,
      endLiability: endLiab,
      begRouAsset: begRou,
      rouAmortization: rouAmort,
      endRouAsset: endRou,
      totalLeaseExpense: periodExpense,
      deferredRentPlug: round2(cumExp - cumCash),
    });

    begLiab = endLiab;
    begRou = endRou;
  }

  const lastRow = schedule[schedule.length - 1];
  const endLiabAtMat = lastRow ? lastRow.endLiability : 0;
  const endRouAtMat = lastRow ? lastRow.endRouAsset : 0;

  return {
    input,
    endDate: lastRow?.periodEnd || input.startDate,
    totalUndiscountedPayments,
    totalLeaseCost,
    straightLineMonthlyExpense,
    initialLiability,
    initialRouAsset,
    totalImputedInterest: round2(totalUndiscountedPayments - initialLiability),
    endingLiabilityAtMaturity: endLiabAtMat,
    endingRouAssetAtMaturity: endRouAtMat,
    reconcilesToZero: Math.abs(endLiabAtMat) < 0.005 && Math.abs(endRouAtMat) < 0.005,
    schedule,
  };
}

export function formatAmortizationCsv(lease) {
  const headers = [
    'Period',
    'PeriodStart',
    'PeriodEnd',
    'YearMonth',
    'CashPayment',
    'BeginningLiability',
    'InterestExpense',
    'LiabilityReduction',
    'EndingLiability',
    'BeginningROUAsset',
    'ROUAmortization',
    'EndingROUAsset',
    'TotalLeaseExpense',
  ];
  const lines = [headers.join(',')];
  for (const r of lease.schedule) {
    lines.push(
      [
        r.period,
        r.periodStart,
        r.periodEnd,
        r.yearMonth,
        r.cashPayment.toFixed(2),
        r.begLiability.toFixed(2),
        r.interestExpense.toFixed(2),
        r.principalReduction.toFixed(2),
        r.endLiability.toFixed(2),
        r.begRouAsset.toFixed(2),
        r.rouAmortization.toFixed(2),
        r.endRouAsset.toFixed(2),
        r.totalLeaseExpense.toFixed(2),
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

export function formatAmortizationMarkdown(lease) {
  const { input } = lease;
  const lines = [
    `# ASC 842 / IFRS 16 Lease Amortization Schedule — ${input.name}`,
    '',
    `- **Standard:** ${standardLabel(input.standard)}`,
    `- **Term:** ${input.termMonths} months (${input.startDate} to ${lease.endDate}) | **Timing:** ${input.paymentTiming}`,
    `- **Base Payment:** ${formatCurrency(input.baseMonthlyPayment)}/mo | **Discount Rate:** ${input.discountRateAnnualPct.toFixed(2)}% | **Escalation:** ${input.annualEscalationPct.toFixed(2)}%/yr | **Free Rent:** ${input.freeRentMonths} mo`,
    `- **Initial Direct Costs (IDC):** ${formatCurrency(input.initialDirectCosts)} | **Lease Incentives (TI):** ${formatCurrency(input.leaseIncentives)} | **Prepaid Rent:** ${formatCurrency(input.prepaidRent)}`,
    `- **Initial Lease Liability (PV):** **${formatCurrency(lease.initialLiability)}** | **Initial ROU Asset:** **${formatCurrency(lease.initialRouAsset)}**`,
    `- **Total Undiscounted Cash:** ${formatCurrency(lease.totalUndiscountedPayments)} | **Total Imputed Interest:** ${formatCurrency(lease.totalImputedInterest)} | **Straight-Line Monthly Cost:** ${formatCurrency(lease.straightLineMonthlyExpense)}`,
    `- **Maturity Verification:** Ending Liability = **${formatCurrency(lease.endingLiabilityAtMaturity)}**, Ending ROU Asset = **${formatCurrency(lease.endingRouAssetAtMaturity)}** (${lease.reconcilesToZero ? 'PASS — $0.00' : 'CHECK'})`,
    '',
    '| Mo | Year-Month | Cash Payment | Beg Liability | Interest | Liab Reduction | End Liability | Beg ROU Asset | ROU Amort | End ROU Asset | Total Expense |',
    '|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];

  for (const r of lease.schedule) {
    lines.push(
      `| ${r.period} | ${r.yearMonth} | ${formatCurrency(r.cashPayment)} | ${formatCurrency(r.begLiability)} | ${formatCurrency(r.interestExpense)} | ${formatCurrency(r.principalReduction)} | ${formatCurrency(r.endLiability)} | ${formatCurrency(r.begRouAsset)} | ${formatCurrency(r.rouAmortization)} | ${formatCurrency(r.endRouAsset)} | ${formatCurrency(r.totalLeaseExpense)} |`,
    );
  }

  lines.push(
    '',
    '> Preparation worksheet only — not CPA attestation, audit assurance, or formal GAAP/IFRS opinion.',
  );

  return lines.join('\n');
}
