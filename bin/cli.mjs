#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  buildFootnoteDisclosurePack,
  buildInitialRecognitionJE,
  buildMonthlyJournalEntry,
  computeLeaseSchedule,
  evaluateClassificationTest,
  formatAmortizationCsv,
  formatAmortizationMarkdown,
  formatClassificationMarkdown,
  formatDisclosuresMarkdown,
  formatJournalEntryCsv,
  formatJournalMarkdown,
  normalizeErpFormat,
  normalizePaymentTiming,
  normalizeStandard,
  parsePortfolioCsv,
  parsePortfolioJson,
} from '../src/index.mjs';

const VERSION = '1.0.0';

function printHelp() {
  console.log(`asc842-ifrs16-lease v${VERSION}
Zero-dependency, 100% offline CLI for FASB ASC 842 & IFRS 16 lease accounting:
monthly ROU Asset & Lease Liability amortization ($0.00 maturity tie-out),
ASC 842-10-25-2 5-criteria classification & 12-month short-term expedient tests,
Balance Sheet Current/Non-Current & 5-year maturity disclosures, and balanced ERP journals.

USAGE:
  asc842-ifrs16-lease <command> [options]

COMMANDS:
  amortize     Generate complete monthly ROU Asset & Lease Liability amortization schedule ($0.00 end)
  classify     Run FASB ASC 842-10-25-2 5-criteria Operating vs Finance + 12-month Short-Term test
  disclosures  Generate Balance Sheet Current/Non-Current split, 5-yr maturity table & weighted averages
  journal      Generate balanced (Debits = Credits, $0.00 variance) monthly ERP journal entries

AMORTIZE OPTIONS:
  --payment <usd>                     Base monthly lease payment in USD (required)
  --months <n>                        Lease term in months, 1-360 (required)
  --rate <pct>                        Annual discount rate / IBR in % (required)
  --type <operating|finance|ifrs16|short-term>  Lease standard (default: "operating")
  --timing <beginning|end>            Annuity Due ("beginning") or Ordinary ("end") (default: "beginning")
  --free-months <n>                   Free-rent abatement months at start (default: 0)
  --escalation <pct>                  Annual rent escalation % (default: 0)
  --ti <usd>                          Tenant improvement / lease incentive allowance (default: 0)
  --idc <usd>                         Initial direct costs / broker commissions (default: 0)
  --prepaid <usd>                     Prepaid rent paid at commencement (default: 0)
  --purchase-option <usd>             Reasonably certain purchase option at maturity (default: 0)
  --start-date <YYYY-MM-DD>           Commencement date (default: "2026-01-01")
  --name <label>                      Lease display name (default: "Commercial Lease")
  --format <markdown|json|csv>        Output format (default: "markdown")

CLASSIFY OPTIONS:
  --transfer-ownership <true|false>   Title transfers to lessee at end of term (default: false)
  --purchase-option <true|false>      Bargain / reasonably certain purchase option (default: false)
  --term-months <n>                   Lease term in months (required)
  --econ-life-months <n>              Remaining economic life of asset in months (required)
  --pv <usd>                          Present value of lease payments (required)
  --fair-value <usd>                  Fair value of underlying asset (required)
  --specialized <true|false>          Specialized asset with no alternative use (default: false)
  --short-term-expedient <true|false> Elect <=12-month off-balance-sheet expedient (default: true)
  --framework <asc842|ifrs16>         Reporting framework (default: "asc842")
  --format <markdown|json>            Output format (default: "markdown")

DISCLOSURES OPTIONS:
  <portfolio-json>                    Path to portfolio JSON (or CSV) file (required)
  --as-of <YYYY-MM-DD>                Balance Sheet reporting date (default: "2026-12-31")
  --entity <name>                     Override entity / client display name
  --format <markdown|json>            Output format (default: "markdown")

JOURNAL OPTIONS:
  <portfolio-json>                    Path to portfolio JSON (or CSV) file (required)
  --period <YYYY-MM>                  Monthly accounting period (required, e.g. "2026-01")
  --erp <qbo|xero|netsuite>           ERP CSV column schema (default: "qbo")
  --include-initial <true|false>      Include Initial Recognition JEs for leases starting in period (default: false)
  --entity <name>                     Subsidiary / entity name for NetSuite & headers
  --format <csv|markdown|json>        Output format (default: "csv")

COMMON OPTIONS:
  -o, --output <path>                 Write output to file instead of stdout
  -h, --help                          Show help
  -v, --version                       Show version

EXAMPLES:
  asc842-ifrs16-lease amortize --payment 18500 --months 60 --rate 6.25 --type operating --timing beginning --free-months 3 --escalation 3 --ti 45000 --idc 12000
  asc842-ifrs16-lease classify --transfer-ownership false --purchase-option false --term-months 60 --econ-life-months 120 --pv 920000 --fair-value 2500000 --specialized false
  asc842-ifrs16-lease disclosures samples/lease_portfolio.json --as-of 2026-12-31
  asc842-ifrs16-lease journal samples/lease_portfolio.json --period 2026-01 --erp qbo --format csv`);
}

function parseBoolValue(raw, defaultValue = false) {
  if (raw === undefined || raw === null) return defaultValue;
  if (typeof raw === 'boolean') return raw;
  const s = String(raw).trim().toLowerCase();
  if (['true', '1', 'yes', 'y'].includes(s)) return true;
  if (['false', '0', 'no', 'n'].includes(s)) return false;
  throw new RangeError(`Invalid boolean value "${raw}". Expected "true" or "false".`);
}

function parseRequiredNumber(flags, key, { min = -Infinity, max = Infinity } = {}) {
  if (flags[key] === undefined) {
    throw new Error(`Missing required option --${key}.`);
  }
  const n = Number(flags[key]);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new RangeError(`Invalid --${key} "${flags[key]}". Expected a valid number.`);
  }
  return n;
}

function parseOptionalNumber(flags, key, defaultValue = 0, { min = -Infinity, max = Infinity } = {}) {
  if (flags[key] === undefined) return defaultValue;
  const n = Number(flags[key]);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new RangeError(`Invalid --${key} "${flags[key]}". Expected a valid number.`);
  }
  return n;
}

function isNegativeNumberToken(token) {
  return typeof token === 'string' && /^-\d+(\.\d+)?$/.test(token);
}

function parseFlags(argv) {
  const flags = {};
  const positionals = [];
  const booleanKeys = new Set([
    'help',
    'version',
    'transfer-ownership',
    'purchase-option',
    'specialized',
    'short-term-expedient',
    'include-initial',
  ]);

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '-h' || token === '--help') {
      flags.help = true;
    } else if (token === '-v' || token === '--version') {
      flags.version = true;
    } else if (token === '-o' || token === '--output') {
      flags.output = argv[++i];
    } else if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx !== -1) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (booleanKeys.has(key)) {
          if (
            next !== undefined &&
            ['true', 'false', '1', '0', 'yes', 'no'].includes(next.toLowerCase())
          ) {
            flags[key] = next;
            i += 1;
          } else if (key === 'purchase-option' && next !== undefined && /^\d+(\.\d+)?$/.test(next)) {
            // Support numeric --purchase-option <usd> on amortize as well as boolean on classify
            flags[key] = next;
            i += 1;
          } else {
            flags[key] = true;
          }
        } else if (next === undefined || (next.startsWith('-') && !isNegativeNumberToken(next))) {
          flags[key] = true;
        } else {
          flags[key] = next;
          i += 1;
        }
      }
    } else {
      positionals.push(token);
    }
  }
  return { flags, positionals };
}

function loadPortfolioFile(filePath) {
  const resolved = path.resolve(filePath);
  const rawText = fs.readFileSync(resolved, 'utf8');
  if (resolved.toLowerCase().endsWith('.csv')) {
    return {
      entityName: path.basename(resolved, path.extname(resolved)),
      leases: parsePortfolioCsv(rawText),
    };
  }
  return parsePortfolioJson(rawText);
}

function writeOut(content, outputPath) {
  if (outputPath) {
    const resolved = path.resolve(outputPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, content, 'utf8');
  } else {
    process.stdout.write(content);
  }
}

export function runCli(argv = process.argv.slice(2)) {
  if (argv.length === 0 || argv[0] === '-h' || argv[0] === '--help' || argv[0] === 'help') {
    printHelp();
    return 0;
  }
  if (argv[0] === '-v' || argv[0] === '--version') {
    console.log(VERSION);
    return 0;
  }

  const command = argv[0].toLowerCase();
  const { flags, positionals } = parseFlags(argv.slice(1));
  if (flags.help) {
    printHelp();
    return 0;
  }

  try {
    if (command === 'amortize') {
      const payment = parseRequiredNumber(flags, 'payment', { min: 0 });
      const months = parseRequiredNumber(flags, 'months', { min: 1, max: 360 });
      const rate = parseRequiredNumber(flags, 'rate', { min: 0, max: 100 });

      const standard = normalizeStandard(flags.type || 'operating');
      const paymentTiming = normalizePaymentTiming(flags.timing || 'beginning');
      const freeRentMonths = parseOptionalNumber(flags, 'free-months', 0, { min: 0, max: months });
      const annualEscalationPct = parseOptionalNumber(flags, 'escalation', 0, { min: 0, max: 100 });
      const leaseIncentives = parseOptionalNumber(flags, 'ti', 0, { min: 0 });
      const initialDirectCosts = parseOptionalNumber(flags, 'idc', 0, { min: 0 });
      const prepaidRent = parseOptionalNumber(flags, 'prepaid', 0, { min: 0 });
      const purchaseOptionAmount = parseOptionalNumber(flags, 'purchase-option', 0, { min: 0 });

      const startDate = flags['start-date'] || '2026-01-01';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(startDate))) {
        throw new RangeError(`Invalid --start-date "${startDate}". Expected YYYY-MM-DD.`);
      }

      const format = String(flags.format || 'markdown').toLowerCase();
      if (!['markdown', 'json', 'csv'].includes(format)) {
        throw new RangeError(`Invalid --format "${format}". Expected "markdown", "json", or "csv".`);
      }

      const lease = computeLeaseSchedule({
        id: 'cli-lease',
        name: flags.name || 'Commercial Lease',
        lessor: flags.lessor || 'Commercial Lessor LLC',
        assetClass: flags['asset-class'] || 'Office',
        standard,
        startDate,
        termMonths: months,
        baseMonthlyPayment: payment,
        freeRentMonths,
        annualEscalationPct,
        paymentTiming,
        discountRateAnnualPct: rate,
        discountRateBasis: rate <= 4.75 ? 'RISK_FREE_TREASURY' : 'IBR',
        prepaidRent,
        initialDirectCosts,
        leaseIncentives,
        purchaseOptionAmount,
      });

      let output;
      if (format === 'json') {
        output = `${JSON.stringify(lease, null, 2)}\n`;
      } else if (format === 'csv') {
        output = formatAmortizationCsv(lease);
      } else {
        output = `${formatAmortizationMarkdown(lease)}\n`;
      }
      writeOut(output, flags.output);
      return 0;
    }

    if (command === 'classify') {
      const leaseTermMonths = parseRequiredNumber(flags, 'term-months', { min: 1 });
      const economicLifeMonths = parseRequiredNumber(flags, 'econ-life-months', { min: 1 });
      const pvOfLeasePayments = parseRequiredNumber(flags, 'pv', { min: 0 });
      const fairValueOfAsset = parseRequiredNumber(flags, 'fair-value', { min: 1 });

      const ownershipTransfers = parseBoolValue(flags['transfer-ownership'], false);
      const bargainPurchaseOption = parseBoolValue(flags['purchase-option'], false);
      const specializedAsset = parseBoolValue(flags.specialized, false);
      const electShortTermExpedient = parseBoolValue(flags['short-term-expedient'], true);

      const rawFramework = String(flags.framework || 'asc842').trim().toLowerCase();
      if (!['asc842', 'asc-842', 'ifrs16', 'ifrs-16'].includes(rawFramework)) {
        throw new RangeError(`Invalid --framework "${flags.framework}". Expected "asc842" or "ifrs16".`);
      }
      const framework = rawFramework.includes('ifrs') ? 'IFRS16' : 'ASC842';

      const format = String(flags.format || 'markdown').toLowerCase();
      if (!['markdown', 'json'].includes(format)) {
        throw new RangeError(`Invalid --format "${format}". Expected "markdown" or "json".`);
      }

      const result = evaluateClassificationTest({
        leaseTermMonths,
        economicLifeMonths,
        pvOfLeasePayments,
        fairValueOfAsset,
        ownershipTransfers,
        bargainPurchaseOption,
        specializedAsset,
        electShortTermExpedient,
        framework,
      });

      const output =
        format === 'json'
          ? `${JSON.stringify(result, null, 2)}\n`
          : `${formatClassificationMarkdown(result)}\n`;
      writeOut(output, flags.output);
      return 0;
    }

    if (command === 'disclosures') {
      const inputPath = positionals[0] || flags.input;
      if (!inputPath) {
        throw new Error(
          'Provide a portfolio JSON path. Usage: asc842-ifrs16-lease disclosures <portfolio-json> --as-of YYYY-MM-DD',
        );
      }

      const asOfDate = String(flags['as-of'] || '2026-12-31');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) {
        throw new RangeError(`Invalid --as-of "${asOfDate}". Expected YYYY-MM-DD (e.g., 2026-12-31).`);
      }

      const format = String(flags.format || 'markdown').toLowerCase();
      if (!['markdown', 'json'].includes(format)) {
        throw new RangeError(`Invalid --format "${format}". Expected "markdown" or "json".`);
      }

      const portfolio = loadPortfolioFile(inputPath);
      const entityName = flags.entity || portfolio.entityName;
      const computedLeases = portfolio.leases.map((l) => computeLeaseSchedule(l));
      const pack = buildFootnoteDisclosurePack(computedLeases, asOfDate);

      const output =
        format === 'json'
          ? `${JSON.stringify({ entityName, ...pack }, null, 2)}\n`
          : `${formatDisclosuresMarkdown(pack, entityName)}\n`;
      writeOut(output, flags.output);
      return 0;
    }

    if (command === 'journal') {
      const inputPath = positionals[0] || flags.input;
      if (!inputPath) {
        throw new Error(
          'Provide a portfolio JSON path. Usage: asc842-ifrs16-lease journal <portfolio-json> --period YYYY-MM',
        );
      }

      if (!flags.period) {
        throw new Error('Missing required option --period <YYYY-MM> (e.g., --period 2026-01).');
      }
      const period = String(flags.period);
      if (!/^\d{4}-\d{2}$/.test(period)) {
        throw new RangeError(`Invalid --period "${period}". Expected YYYY-MM (e.g., 2026-01).`);
      }

      const erp = normalizeErpFormat(flags.erp || 'qbo');
      const includeInitial = parseBoolValue(flags['include-initial'], false);
      const format = String(flags.format || 'csv').toLowerCase();
      if (!['csv', 'markdown', 'json'].includes(format)) {
        throw new RangeError(`Invalid --format "${format}". Expected "csv", "markdown", or "json".`);
      }

      const portfolio = loadPortfolioFile(inputPath);
      const entityName = flags.entity || portfolio.entityName;
      const computedLeases = portfolio.leases.map((l) => computeLeaseSchedule(l));

      const packets = [];
      if (includeInitial) {
        for (const lease of computedLeases) {
          if (lease.input.startDate.startsWith(`${period}-`)) {
            const initJe = buildInitialRecognitionJE(lease);
            if (initJe.lines.length > 0) packets.push(initJe);
          }
        }
      }
      const monthly = buildMonthlyJournalEntry(computedLeases, period);
      packets.push(monthly);

      let output;
      if (format === 'json') {
        output = `${JSON.stringify({ entityName, erp, period, packets, monthlyEntry: monthly }, null, 2)}\n`;
      } else if (format === 'markdown') {
        output = `${formatJournalMarkdown(packets, erp, entityName)}\n`;
      } else {
        output = formatJournalEntryCsv(packets, erp, entityName);
      }
      writeOut(output, flags.output);
      return 0;
    }

    throw new Error(`Unknown command "${command}". Run "asc842-ifrs16-lease --help" for usage.`);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 1;
  }
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isDirectRun) {
  process.exitCode = runCli();
}
