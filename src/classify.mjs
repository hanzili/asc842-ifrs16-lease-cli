/**
 * FASB ASC 842-10-25-2 5-Criteria Lease Classification Test + 12-Month Short-Term
 * Practical Expedient (ASC 842-20-25-2 / IFRS 16 par. 5) & IFRS 16 Single-Model Comparison.
 * Exact formula parity with ASC842Sheet leaseEngine.ts.
 */

import { formatCurrency, round2 } from './utils.mjs';

export function evaluateClassificationTest(input) {
  const leaseTermMonths = Number(input.leaseTermMonths);
  const life = Math.max(1, Number(input.economicLifeMonths) || 1);
  const pv = Number(input.pvOfLeasePayments) || 0;
  const fv = Math.max(1, Number(input.fairValueOfAsset) || 1);
  const framework =
    String(input.framework || 'ASC842').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') === 'IFRS16'
      ? 'IFRS16'
      : 'ASC842';
  const electShortTermExpedient =
    input.electShortTermExpedient === undefined ? true : Boolean(input.electShortTermExpedient);

  const termPct = round2((leaseTermMonths / life) * 100);
  const pvPct = round2((pv / fv) * 100);

  const criteria = [
    {
      id: 'ownership',
      code: 'ASC 842-10-25-2(a)',
      label: 'Transfer of Ownership',
      triggered: Boolean(input.ownershipTransfers),
      detail: input.ownershipTransfers
        ? 'Title transfers to lessee by end of lease term.'
        : 'Title remains with lessor at lease expiration.',
    },
    {
      id: 'purchase_option',
      code: 'ASC 842-10-25-2(b)',
      label: 'Purchase Option Reasonably Certain',
      triggered: Boolean(input.bargainPurchaseOption),
      detail: input.bargainPurchaseOption
        ? 'Lessee is reasonably certain to exercise purchase option.'
        : 'No bargain purchase option or not reasonably certain to exercise.',
    },
    {
      id: 'economic_life',
      code: 'ASC 842-10-25-2(c)',
      label: 'Major Part of Economic Life (>= 75% Bright-Line)',
      triggered: termPct >= 75,
      detail: `${leaseTermMonths} mo / ${life} mo = ${termPct.toFixed(1)}% (threshold >= 75%).`,
    },
    {
      id: 'fair_value',
      code: 'ASC 842-10-25-2(d)',
      label: 'Substantially All Fair Value (>= 90% Bright-Line)',
      triggered: pvPct >= 90,
      detail: `${formatCurrency(pv)} / ${formatCurrency(fv)} = ${pvPct.toFixed(1)}% (threshold >= 90%).`,
    },
    {
      id: 'specialized',
      code: 'ASC 842-10-25-2(e)',
      label: 'Specialized Nature — No Alternative Use',
      triggered: Boolean(input.specializedAsset),
      detail: input.specializedAsset
        ? 'Asset is so specialized it has no alternative use to lessor at term end.'
        : 'Standard asset with alternative commercial use to lessor.',
    },
  ];

  const triggeredCount = criteria.filter((c) => c.triggered).length;
  const shortTermEligible = leaseTermMonths <= 12 && !input.bargainPurchaseOption;

  if (shortTermEligible && electShortTermExpedient) {
    return {
      termPctOfLife: termPct,
      pvPctOfFairValue: pvPct,
      criteria,
      triggeredCount,
      shortTermEligible,
      recommendedStandard: 'SHORT_TERM_EXEMPT',
      classificationLabel: 'Short-Term Exempt Lease (Off-Balance-Sheet)',
      auditRationale:
        'Lease term is <= 12 months with no purchase option reasonably certain to be exercised. Under ASC 842-20-25-2 (and IFRS 16 par. 5), lessee may elect off-balance-sheet straight-line lease expense recognition.',
    };
  }

  if (framework === 'IFRS16') {
    return {
      termPctOfLife: termPct,
      pvPctOfFairValue: pvPct,
      criteria,
      triggeredCount,
      shortTermEligible,
      recommendedStandard: 'IFRS16',
      classificationLabel: 'IFRS 16 On-Balance-Sheet Lease (Single Lessee Model)',
      auditRationale:
        'IFRS 16 eliminates the operating vs. finance distinction for lessees. All leases > 12 months (above low-value threshold) recognize ROU Asset + Lease Liability with front-loaded Interest Expense and Straight-Line ROU Amortization.',
    };
  }

  if (triggeredCount > 0) {
    return {
      termPctOfLife: termPct,
      pvPctOfFairValue: pvPct,
      criteria,
      triggeredCount,
      shortTermEligible,
      recommendedStandard: 'ASC842_FINANCE',
      classificationLabel: 'ASC 842 Finance Lease',
      auditRationale: `Triggered ${triggeredCount} of 5 ASC 842-10-25-2 criteria. Recognize ROU Asset & Finance Lease Liability on the balance sheet; record separate Interest Expense (effective interest) and ROU Asset Amortization (straight-line) on the income statement.`,
    };
  }

  return {
    termPctOfLife: termPct,
    pvPctOfFairValue: pvPct,
    criteria,
    triggeredCount,
    shortTermEligible,
    recommendedStandard: 'ASC842_OPERATING',
    classificationLabel: 'ASC 842 Operating Lease',
    auditRationale:
      'None of the 5 ASC 842-10-25-2 Finance Lease criteria are triggered. Recognize Operating ROU Asset & Operating Lease Liability on the balance sheet; record a single straight-line Operating Lease Expense on the income statement.',
  };
}

export function formatClassificationMarkdown(result) {
  const lines = [
    '# FASB ASC 842-10-25-2 Lease Classification Test',
    '',
    `- **Classification Result:** **${result.classificationLabel}** (\`${result.recommendedStandard}\`)`,
    `- **Criteria Triggered:** ${result.triggeredCount} / 5`,
    `- **Economic Life Ratio:** ${result.termPctOfLife.toFixed(1)}% (75.0% bright-line) | **Fair Value Ratio:** ${result.pvPctOfFairValue.toFixed(1)}% (90.0% bright-line)`,
    `- **12-Month Short-Term Expedient Eligible (ASC 842-20-25-2):** ${result.shortTermEligible ? 'YES' : 'NO'}`,
    '',
    '| Code | Criterion | Result | Detail |',
    '|---|---|---|---|',
  ];

  for (const c of result.criteria) {
    lines.push(
      `| ${c.code} | ${c.label} | ${c.triggered ? '**TRIGGERED**' : 'Pass (No)'} | ${c.detail} |`,
    );
  }

  lines.push(
    '',
    `**Audit Rationale:** ${result.auditRationale}`,
    '',
    '> Preparation worksheet only — not CPA attestation, audit assurance, or formal GAAP/IFRS opinion.',
  );

  return lines.join('\n');
}
