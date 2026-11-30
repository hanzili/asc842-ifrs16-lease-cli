/**
 * Exact balanced (Debits === Credits, $0.00 variance) Initial Recognition &
 * Monthly Recurring Journal Entry generators and QuickBooks Online, Xero,
 * and NetSuite CSV formatters. Exact parity with ASC842Sheet leaseEngine.ts.
 */

import {
  escapeCsvCell,
  formatCurrency,
  isFinanceLike,
  normalizeErpFormat,
  round2,
} from './utils.mjs';

export function buildInitialRecognitionJE(lease) {
  const { input, initialLiability, initialRouAsset } = lease;
  const lines = [];

  if (input.standard === 'SHORT_TERM_EXEMPT') {
    if (input.prepaidRent > 0) {
      lines.push({
        accountCode: '1310',
        accountName: 'Prepaid Rent — Short-Term Lease',
        debit: round2(input.prepaidRent),
        credit: 0,
        memo: `${input.name} — Short-term exempt prepaid rent`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
      lines.push({
        accountCode: '1010',
        accountName: 'Cash',
        debit: 0,
        credit: round2(input.prepaidRent),
        memo: `${input.name} — Cash paid at commencement`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
    }
  } else {
    const isFin = isFinanceLike(input.standard);
    const rouAcct = isFin
      ? { code: '1620', name: 'Right-of-Use (ROU) Asset — Finance / IFRS 16' }
      : { code: '1610', name: 'Right-of-Use (ROU) Asset — Operating' };
    const liabAcct = isFin
      ? { code: '2420', name: 'Lease Liability — Finance / IFRS 16' }
      : { code: '2410', name: 'Lease Liability — Operating' };

    if (initialRouAsset > 0) {
      lines.push({
        accountCode: rouAcct.code,
        accountName: rouAcct.name,
        debit: initialRouAsset,
        credit: 0,
        memo: `${input.name} — Initial ROU Asset (PV + Prepaid + IDC - TI Allowance)`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
    }

    if (input.leaseIncentives > 0) {
      lines.push({
        accountCode: '1010',
        accountName: 'Cash / Lease Incentive Receivable (TI Allowance)',
        debit: round2(input.leaseIncentives),
        credit: 0,
        memo: `${input.name} — Tenant Improvement / Lease Incentive received`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
    }

    if (initialLiability > 0) {
      lines.push({
        accountCode: liabAcct.code,
        accountName: liabAcct.name,
        debit: 0,
        credit: initialLiability,
        memo: `${input.name} — Initial Lease Liability (PV @ ${input.discountRateAnnualPct.toFixed(2)}%)`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
    }

    if (input.prepaidRent > 0) {
      lines.push({
        accountCode: '1310',
        accountName: 'Prepaid Rent (Reclassified to ROU Asset)',
        debit: 0,
        credit: round2(input.prepaidRent),
        memo: `${input.name} — Prepaid rent capitalized into ROU Asset`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
    }

    if (input.initialDirectCosts > 0) {
      lines.push({
        accountCode: '1010',
        accountName: 'Cash — Initial Direct Costs (IDC)',
        debit: 0,
        credit: round2(input.initialDirectCosts),
        memo: `${input.name} — Broker commissions / IDC capitalized into ROU Asset`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
    }
  }

  const totalDebits = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCredits = round2(lines.reduce((s, l) => s + l.credit, 0));
  const variance = round2(totalDebits - totalCredits);

  return {
    entryId: `INIT-${input.id.toUpperCase().slice(0, 8)}`,
    date: input.startDate,
    narration: `ASC 842 / IFRS 16 Initial Recognition — ${input.name}`,
    type: 'INITIAL_RECOGNITION',
    lines,
    totalDebits,
    totalCredits,
    variance,
    isBalanced: Math.abs(variance) < 0.005,
  };
}

export function buildMonthlyJournalEntry(leases, yearMonth) {
  if (!/^\d{4}-\d{2}$/.test(String(yearMonth || ''))) {
    throw new RangeError(`Invalid --period "${yearMonth}". Expected YYYY-MM (e.g., 2026-01).`);
  }

  const lines = [];
  let entryDate = `${yearMonth}-28`;

  for (const lease of leases) {
    const row = lease.schedule.find((r) => r.yearMonth === yearMonth);
    if (!row) continue;
    entryDate = row.periodEnd;
    const { input } = lease;

    if (input.standard === 'SHORT_TERM_EXEMPT') {
      lines.push({
        accountCode: '6230',
        accountName: 'Short-Term Lease Expense',
        debit: row.totalLeaseExpense,
        credit: 0,
        memo: `${input.name} — Period ${row.period} straight-line rent`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
      if (row.cashPayment > 0) {
        lines.push({
          accountCode: '1010',
          accountName: 'Cash',
          debit: 0,
          credit: row.cashPayment,
          memo: `${input.name} — Period ${row.period} cash rent payment`,
          leaseName: input.name,
          assetClass: input.assetClass,
        });
      }
      const diff = round2(row.totalLeaseExpense - row.cashPayment);
      if (Math.abs(diff) >= 0.005) {
        lines.push({
          accountCode: '2150',
          accountName: 'Accrued / Prepaid Rent — Short-Term',
          debit: diff < 0 ? Math.abs(diff) : 0,
          credit: diff > 0 ? diff : 0,
          memo: `${input.name} — Period ${row.period} timing difference`,
          leaseName: input.name,
          assetClass: input.assetClass,
        });
      }
      continue;
    }

    if (input.standard === 'ASC842_OPERATING') {
      if (row.totalLeaseExpense > 0) {
        lines.push({
          accountCode: '6210',
          accountName: 'Operating Lease Expense',
          debit: row.totalLeaseExpense,
          credit: 0,
          memo: `${input.name} — Period ${row.period} straight-line lease cost`,
          leaseName: input.name,
          assetClass: input.assetClass,
        });
      }

      if (row.principalReduction > 0.004) {
        lines.push({
          accountCode: '2410',
          accountName: 'Lease Liability — Operating',
          debit: row.principalReduction,
          credit: 0,
          memo: `${input.name} — Period ${row.period} liability reduction (Cash - Interest)`,
          leaseName: input.name,
          assetClass: input.assetClass,
        });
      } else if (row.principalReduction < -0.004) {
        lines.push({
          accountCode: '2410',
          accountName: 'Lease Liability — Operating',
          debit: 0,
          credit: Math.abs(row.principalReduction),
          memo: `${input.name} — Period ${row.period} interest accretion during rent abatement`,
          leaseName: input.name,
          assetClass: input.assetClass,
        });
      }

      if (row.cashPayment > 0.004) {
        lines.push({
          accountCode: '1010',
          accountName: 'Cash',
          debit: 0,
          credit: row.cashPayment,
          memo: `${input.name} — Period ${row.period} lease payment to ${input.lessor}`,
          leaseName: input.name,
          assetClass: input.assetClass,
        });
      }

      if (row.rouAmortization > 0.004) {
        lines.push({
          accountCode: '1615',
          accountName: 'Accumulated Amortization — Operating ROU Asset',
          debit: 0,
          credit: row.rouAmortization,
          memo: `${input.name} — Period ${row.period} ROU amortization (SL Exp - Interest)`,
          leaseName: input.name,
          assetClass: input.assetClass,
        });
      } else if (row.rouAmortization < -0.004) {
        lines.push({
          accountCode: '1615',
          accountName: 'Accumulated Amortization — Operating ROU Asset',
          debit: Math.abs(row.rouAmortization),
          credit: 0,
          memo: `${input.name} — Period ${row.period} ROU adjustment`,
          leaseName: input.name,
          assetClass: input.assetClass,
        });
      }
      continue;
    }

    // ASC 842 Finance Lease OR IFRS 16
    if (row.interestExpense > 0.004) {
      lines.push({
        accountCode: '7110',
        accountName: 'Interest Expense — Lease Liability',
        debit: row.interestExpense,
        credit: 0,
        memo: `${input.name} — Period ${row.period} effective interest (${input.discountRateAnnualPct.toFixed(2)}%)`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
    } else if (row.interestExpense < -0.004) {
      lines.push({
        accountCode: '7110',
        accountName: 'Interest Expense — Lease Liability',
        debit: 0,
        credit: Math.abs(row.interestExpense),
        memo: `${input.name} — Period ${row.period} final rounding adjustment`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
    }

    if (row.rouAmortization > 0.004) {
      lines.push({
        accountCode: '6220',
        accountName: 'Amortization Expense — Finance / IFRS 16 ROU Asset',
        debit: row.rouAmortization,
        credit: 0,
        memo: `${input.name} — Period ${row.period} straight-line ROU amortization`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
    }

    if (row.principalReduction > 0.004) {
      lines.push({
        accountCode: '2420',
        accountName: 'Lease Liability — Finance / IFRS 16',
        debit: row.principalReduction,
        credit: 0,
        memo: `${input.name} — Period ${row.period} principal reduction`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
    } else if (row.principalReduction < -0.004) {
      lines.push({
        accountCode: '2420',
        accountName: 'Lease Liability — Finance / IFRS 16',
        debit: 0,
        credit: Math.abs(row.principalReduction),
        memo: `${input.name} — Period ${row.period} interest accretion`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
    }

    if (row.cashPayment > 0.004) {
      lines.push({
        accountCode: '1010',
        accountName: 'Cash',
        debit: 0,
        credit: row.cashPayment,
        memo: `${input.name} — Period ${row.period} lease payment to ${input.lessor}`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
    }

    if (row.rouAmortization > 0.004) {
      lines.push({
        accountCode: '1625',
        accountName: 'Accumulated Amortization — Finance / IFRS 16 ROU Asset',
        debit: 0,
        credit: row.rouAmortization,
        memo: `${input.name} — Period ${row.period} ROU accumulated amortization`,
        leaseName: input.name,
        assetClass: input.assetClass,
      });
    }
  }

  const totalDebits = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCredits = round2(lines.reduce((s, l) => s + l.credit, 0));
  const variance = round2(totalDebits - totalCredits);

  return {
    entryId: `JE-${yearMonth.replace('-', '')}`,
    date: entryDate,
    narration: `Monthly ASC 842 / IFRS 16 Lease Accounting Entry (${yearMonth})`,
    type: 'MONTHLY_RECURRING',
    lines,
    totalDebits,
    totalCredits,
    variance,
    isBalanced: Math.abs(variance) < 0.005,
  };
}

export function formatJournalEntryCsv(packets, erp = 'QBO', entityName = 'Parent Subsidiary') {
  const normalizedErp = normalizeErpFormat(erp);
  const rows = [];

  if (normalizedErp === 'QBO') {
    rows.push('JournalNo,JournalDate,AccountName,Debits,Credits,Description,Name,Class');
    for (const pkt of packets) {
      for (const l of pkt.lines) {
        rows.push(
          [
            pkt.entryId,
            pkt.date,
            `${l.accountCode} ${l.accountName}`,
            l.debit > 0 ? l.debit.toFixed(2) : '',
            l.credit > 0 ? l.credit.toFixed(2) : '',
            l.memo,
            l.leaseName,
            l.assetClass,
          ]
            .map(escapeCsvCell)
            .join(','),
        );
      }
    }
  } else if (normalizedErp === 'XERO') {
    rows.push(
      '*Narration,*Date,Description,*AccountCode,*TaxRate,*Amount,TrackingName1,TrackingOption1',
    );
    for (const pkt of packets) {
      for (const l of pkt.lines) {
        const signedAmt = l.debit > 0 ? l.debit : -l.credit;
        rows.push(
          [
            pkt.narration,
            pkt.date,
            l.memo,
            l.accountCode,
            'Tax Exempt (0%)',
            signedAmt.toFixed(2),
            'Asset Class',
            l.assetClass,
          ]
            .map(escapeCsvCell)
            .join(','),
        );
      }
    }
  } else {
    // NETSUITE
    rows.push(
      'External ID,TranDate,Subsidiary,Currency,Account,Debit,Credit,Memo,Department,Class',
    );
    for (const pkt of packets) {
      for (const l of pkt.lines) {
        rows.push(
          [
            pkt.entryId,
            pkt.date,
            entityName || 'Parent Subsidiary',
            'USD',
            `${l.accountCode} ${l.accountName}`,
            l.debit > 0 ? l.debit.toFixed(2) : '',
            l.credit > 0 ? l.credit.toFixed(2) : '',
            l.memo,
            'Lease Accounting',
            l.assetClass,
          ]
            .map(escapeCsvCell)
            .join(','),
        );
      }
    }
  }

  return `${rows.join('\n')}\n`;
}

export function formatJournalMarkdown(packets, erp = 'QBO', entityName = 'Lease Portfolio') {
  const normalizedErp = normalizeErpFormat(erp);
  const lines = [
    `# ASC 842 / IFRS 16 Journal Entry Pack — ${entityName}`,
    '',
    `- **ERP Format Mapping:** ${normalizedErp}`,
    `- **Journal Packets:** ${packets.length}`,
    '',
  ];

  for (const pkt of packets) {
    lines.push(
      `## ${pkt.entryId} — ${pkt.narration}`,
      '',
      `- **Date:** ${pkt.date} | **Type:** ${pkt.type} | **Total Debits:** ${formatCurrency(pkt.totalDebits)} | **Total Credits:** ${formatCurrency(pkt.totalCredits)} | **Variance:** ${formatCurrency(pkt.variance)} (${pkt.isBalanced ? 'BALANCED — $0.00' : 'OUT OF BALANCE'})`,
      '',
      '| Account Code | Account Name | Debit | Credit | Lease | Class | Memo |',
      '|---|---|---:|---:|---|---|---|',
    );
    for (const l of pkt.lines) {
      lines.push(
        `| ${l.accountCode} | ${l.accountName} | ${l.debit > 0 ? formatCurrency(l.debit) : ''} | ${l.credit > 0 ? formatCurrency(l.credit) : ''} | ${l.leaseName} | ${l.assetClass} | ${l.memo} |`,
      );
    }
    lines.push(
      `| **TOTAL** | | **${formatCurrency(pkt.totalDebits)}** | **${formatCurrency(pkt.totalCredits)}** | | | **Variance: ${formatCurrency(pkt.variance)}** |`,
      '',
    );
  }

  lines.push(
    '> Preparation worksheet only — not CPA attestation, audit assurance, or formal GAAP/IFRS opinion.',
  );

  return lines.join('\n');
}
