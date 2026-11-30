/**
 * Portfolio JSON & CSV parsers matching ASC842Sheet schemas.
 */

import { normalizePaymentTiming, normalizeStandard } from './utils.mjs';

export function normalizeLeaseInput(raw, index = 0) {
  if (!raw || typeof raw !== 'object') {
    throw new TypeError(`Lease entry at index ${index} must be an object.`);
  }
  const standard = normalizeStandard(raw.standard || raw.type || 'ASC842_OPERATING');
  const paymentTiming = normalizePaymentTiming(raw.paymentTiming || raw.timing || 'BEGINNING');
  const termMonths = Math.max(1, Math.min(360, Math.round(Number(raw.termMonths ?? raw.months) || 12)));
  const discountRateAnnualPct = Math.max(
    0,
    Number(raw.discountRateAnnualPct ?? raw.discountRate ?? raw.rate ?? 0) || 0,
  );
  const startDate =
    typeof raw.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.startDate)
      ? raw.startDate
      : '2026-01-01';

  return {
    id: String(raw.id || `lease-${index + 1}`),
    name: String(raw.name || `Lease #${index + 1}`),
    lessor: String(raw.lessor || 'Commercial Lessor LLC'),
    assetClass: String(raw.assetClass || 'Office'),
    standard,
    startDate,
    termMonths,
    baseMonthlyPayment: Math.max(
      0,
      Number(raw.baseMonthlyPayment ?? raw.monthlyPayment ?? raw.payment ?? 0) || 0,
    ),
    freeRentMonths: Math.max(
      0,
      Math.min(termMonths, Math.round(Number(raw.freeRentMonths ?? raw.freeMonths ?? 0) || 0)),
    ),
    annualEscalationPct: Math.max(
      0,
      Number(raw.annualEscalationPct ?? raw.escalation ?? 0) || 0,
    ),
    paymentTiming,
    discountRateAnnualPct,
    discountRateBasis:
      raw.discountRateBasis || (discountRateAnnualPct <= 4.75 ? 'RISK_FREE_TREASURY' : 'IBR'),
    prepaidRent: Math.max(0, Number(raw.prepaidRent ?? raw.prepaid ?? 0) || 0),
    initialDirectCosts: Math.max(0, Number(raw.initialDirectCosts ?? raw.idc ?? 0) || 0),
    leaseIncentives: Math.max(0, Number(raw.leaseIncentives ?? raw.ti ?? 0) || 0),
    purchaseOptionAmount: Math.max(0, Number(raw.purchaseOptionAmount ?? 0) || 0),
    ...(Array.isArray(raw.customStepPayments)
      ? { customStepPayments: raw.customStepPayments.map((v) => Number(v) || 0) }
      : {}),
  };
}

/**
 * Parses either a JSON array of leases or a `{ entityName, leases: [...] }` portfolio object.
 */
export function parsePortfolioJson(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    throw new SyntaxError(`Invalid portfolio JSON: ${err.message}`);
  }

  let entityName = 'Lease Portfolio';
  let rawLeases;

  if (Array.isArray(parsed)) {
    rawLeases = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.leases)) {
    entityName = parsed.entityName || parsed.entity || 'Lease Portfolio';
    rawLeases = parsed.leases;
  } else {
    throw new TypeError(
      'Portfolio JSON must be an array of lease objects or an object with a "leases" array.',
    );
  }

  const leases = rawLeases.map((item, idx) => normalizeLeaseInput(item, idx));
  return { entityName, leases };
}

/**
 * Parses a local CSV portfolio matching ASC842Sheet's parsePortfolioCsv.
 */
export function parsePortfolioCsv(csvText) {
  const lines = String(csvText || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const splitRow = (line) => {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitRow(lines[0]).map((h) =>
    h.toLowerCase().replace(/[^a-z0-9]/g, ''),
  );
  const findCol = (candidates) =>
    headers.findIndex((h) => candidates.some((c) => h.includes(c)));

  const idxName = findCol(['leasename', 'name', 'description', 'property']);
  const idxLessor = findCol(['lessor', 'landlord', 'vendor']);
  const idxClass = findCol(['assetclass', 'class', 'category', 'type']);
  const idxStd = findCol(['standard', 'classification', 'leasekind']);
  const idxStart = findCol(['startdate', 'commencement', 'start']);
  const idxTerm = findCol(['term', 'months']);
  const idxRent = findCol(['monthlypayment', 'baserent', 'payment', 'rent']);
  const idxFree = findCol(['freerent', 'abatement']);
  const idxEsc = findCol(['escalation', 'annualincrease', 'bump']);
  const idxTiming = findCol(['timing', 'annuity']);
  const idxRate = findCol(['discountrate', 'ibr', 'rate']);
  const idxPrepaid = findCol(['prepaid']);
  const idxIdc = findCol(['idc', 'initialdirect', 'commission']);
  const idxTi = findCol(['incentive', 'tiallowance', 'allowance']);

  const toNum = (v) => {
    const n = Number(String(v || '').replace(/[$,%\s]/g, ''));
    return Number.isFinite(n) ? n : 0;
  };

  const results = [];
  for (let r = 1; r < lines.length; r += 1) {
    const cols = splitRow(lines[r]);
    if (cols.every((c) => !c)) continue;

    const rawStd = (idxStd >= 0 ? cols[idxStd] : '').toLowerCase();
    let standard = 'ASC842_OPERATING';
    if (rawStd.includes('ifrs')) standard = 'IFRS16';
    else if (rawStd.includes('fin')) standard = 'ASC842_FINANCE';
    else if (rawStd.includes('short') || rawStd.includes('exempt')) {
      standard = 'SHORT_TERM_EXEMPT';
    }

    const rawTiming = (idxTiming >= 0 ? cols[idxTiming] : '').toLowerCase();
    const paymentTiming = rawTiming.includes('end') ? 'END' : 'BEGINNING';

    const rawClass = (idxClass >= 0 ? cols[idxClass] : '').toLowerCase();
    let assetClass = 'Office';
    if (rawClass.includes('ware') || rawClass.includes('ind')) assetClass = 'Warehouse';
    else if (rawClass.includes('equip') || rawClass.includes('fork')) assetClass = 'Equipment';
    else if (rawClass.includes('veh') || rawClass.includes('fleet')) assetClass = 'Vehicle';
    else if (rawClass.includes('ret')) assetClass = 'Retail';
    else if (rawClass.includes('cop') || rawClass.includes('it')) assetClass = 'Copier/IT';

    const rawStart = idxStart >= 0 ? cols[idxStart] : '2026-01-01';
    const startDate = /^\d{4}-\d{2}-\d{2}$/.test(rawStart) ? rawStart : '2026-01-01';

    const termMonths = Math.max(
      1,
      Math.round(toNum(idxTerm >= 0 ? cols[idxTerm] : '36') || 36),
    );
    const baseMonthlyPayment = Math.max(
      0,
      toNum(idxRent >= 0 ? cols[idxRent] : '5000'),
    );
    const discountRateAnnualPct = Math.max(
      0,
      toNum(idxRate >= 0 ? cols[idxRate] : '6.0') || 6.0,
    );

    results.push({
      id: `csv-lease-${r}`,
      name: (idxName >= 0 ? cols[idxName] : '') || `Imported Lease #${r}`,
      lessor: (idxLessor >= 0 ? cols[idxLessor] : '') || 'Commercial Lessor LLC',
      assetClass,
      standard,
      startDate,
      termMonths,
      baseMonthlyPayment,
      freeRentMonths: Math.max(
        0,
        Math.round(toNum(idxFree >= 0 ? cols[idxFree] : '0')),
      ),
      annualEscalationPct: Math.max(0, toNum(idxEsc >= 0 ? cols[idxEsc] : '0')),
      paymentTiming,
      discountRateAnnualPct,
      discountRateBasis: discountRateAnnualPct <= 4.75 ? 'RISK_FREE_TREASURY' : 'IBR',
      prepaidRent: Math.max(0, toNum(idxPrepaid >= 0 ? cols[idxPrepaid] : '0')),
      initialDirectCosts: Math.max(0, toNum(idxIdc >= 0 ? cols[idxIdc] : '0')),
      leaseIncentives: Math.max(0, toNum(idxTi >= 0 ? cols[idxTi] : '0')),
      purchaseOptionAmount: 0,
    });
  }

  return results;
}
