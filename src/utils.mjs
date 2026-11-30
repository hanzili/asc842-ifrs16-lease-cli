/**
 * Shared rounding, currency formatting, date arithmetic, CSV helpers,
 * and standard normalizers with exact formula parity to ASC842Sheet.
 */

export const round2 = (n) => {
  const v = Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
  return v === 0 ? 0 : v;
};

export const round4 = (n) => {
  const v = Math.round((Number.isFinite(n) ? n : 0) * 10000) / 10000;
  return v === 0 ? 0 : v;
};

export function formatCurrency(val) {
  const num = Number.isFinite(val) ? val : 0;
  const abs = Math.abs(num);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < -0.004 ? `($${formatted})` : `$${formatted}`;
}

export function formatCurrencyPlain(val) {
  const num = Number.isFinite(val) ? val : 0;
  return num.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function standardLabel(std) {
  switch (std) {
    case 'ASC842_OPERATING':
      return 'ASC 842 Operating';
    case 'ASC842_FINANCE':
      return 'ASC 842 Finance';
    case 'IFRS16':
      return 'IFRS 16 (ROU)';
    case 'SHORT_TERM_EXEMPT':
      return 'Short-Term Exempt (<=12m)';
    default:
      return String(std || 'ASC 842 Operating');
  }
}

export function isFinanceLike(std) {
  return std === 'ASC842_FINANCE' || std === 'IFRS16';
}

export function normalizeStandard(raw = 'operating') {
  const s = String(raw || 'operating').trim().toLowerCase();
  if (['operating', 'asc842_operating', 'asc842-operating', 'op'].includes(s)) {
    return 'ASC842_OPERATING';
  }
  if (['finance', 'asc842_finance', 'asc842-finance', 'fin', 'capital'].includes(s)) {
    return 'ASC842_FINANCE';
  }
  if (['ifrs16', 'ifrs-16', 'ifrs'].includes(s)) {
    return 'IFRS16';
  }
  if (['short-term', 'short_term', 'short_term_exempt', 'short-term-exempt', 'exempt'].includes(s)) {
    return 'SHORT_TERM_EXEMPT';
  }
  throw new RangeError(
    `Invalid lease --type "${raw}". Expected "operating", "finance", "ifrs16", or "short-term".`,
  );
}

export function normalizePaymentTiming(raw = 'beginning') {
  const s = String(raw || 'beginning').trim().toLowerCase();
  if (['beginning', 'beg', 'due', 'annuity_due', 'advance'].includes(s)) {
    return 'BEGINNING';
  }
  if (['end', 'arrears', 'ordinary', 'ordinary_annuity'].includes(s)) {
    return 'END';
  }
  throw new RangeError(`Invalid --timing "${raw}". Expected "beginning" or "end".`);
}

export function normalizeErpFormat(raw = 'qbo') {
  const s = String(raw || 'qbo').trim().toLowerCase();
  if (['qbo', 'quickbooks', 'quickbooks-online'].includes(s)) return 'QBO';
  if (['xero'].includes(s)) return 'XERO';
  if (['netsuite', 'ns', 'oracle-netsuite'].includes(s)) return 'NETSUITE';
  throw new RangeError(`Invalid --erp "${raw}". Expected "qbo", "xero", or "netsuite".`);
}

export function parseIsoDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return { year: 2026, month: 1, day: 1 };
  return {
    year: Math.max(1990, Math.min(2099, Number(m[1]))),
    month: Math.max(1, Math.min(12, Number(m[2]))),
    day: Math.max(1, Math.min(31, Number(m[3]))),
  };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function daysInMonth(year, month1To12) {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

export function addMonthsToIso(iso, monthsToAdd) {
  const { year, month, day } = parseIsoDate(iso);
  const totalMonths = year * 12 + (month - 1) + monthsToAdd;
  const startY = Math.floor(totalMonths / 12);
  const startM = (totalMonths % 12) + 1;
  const maxDayStart = daysInMonth(startY, startM);
  const startD = Math.min(day, maxDayStart);

  // Month-end date for clean monthly accounting period
  const endD = daysInMonth(startY, startM);
  return {
    periodStart: `${startY}-${pad2(startM)}-${pad2(startD)}`,
    periodEnd: `${startY}-${pad2(startM)}-${pad2(endD)}`,
    yearMonth: `${startY}-${pad2(startM)}`,
    fiscalYear: startY,
  };
}

export function escapeCsvCell(value) {
  const s = String(value ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
