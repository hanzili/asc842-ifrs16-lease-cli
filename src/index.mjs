/**
 * asc842-ifrs16-lease-cli — Zero-dependency, 100% offline FASB ASC 842 & IFRS 16
 * lease amortization, 5-criteria classification, footnote disclosure, and ERP journal entry library.
 */

export {
  addMonthsToIso,
  escapeCsvCell,
  formatCurrency,
  formatCurrencyPlain,
  isFinanceLike,
  normalizeErpFormat,
  normalizePaymentTiming,
  normalizeStandard,
  parseIsoDate,
  round2,
  round4,
  standardLabel,
} from './utils.mjs';

export {
  buildMonthlyCashPayments,
  computeLeaseSchedule,
  computePresentValue,
  formatAmortizationCsv,
  formatAmortizationMarkdown,
} from './amortize.mjs';

export {
  evaluateClassificationTest,
  formatClassificationMarkdown,
} from './classify.mjs';

export {
  buildFootnoteDisclosurePack,
  formatDisclosuresMarkdown,
} from './disclosures.mjs';

export {
  buildInitialRecognitionJE,
  buildMonthlyJournalEntry,
  formatJournalEntryCsv,
  formatJournalMarkdown,
} from './journal.mjs';

export {
  normalizeLeaseInput,
  parsePortfolioCsv,
  parsePortfolioJson,
} from './portfolio.mjs';
