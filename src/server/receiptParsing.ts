/**
 * Heuristic field extraction from receipt text (embedded PDF text or OCR
 * output). All input is treated as untrusted — it only ever becomes
 * structured data through these narrow, validated regexes; it is never
 * interpolated into SQL, HTML, or shell commands, and nothing here ever
 * "guesses" a value that isn't clearly present. When a field can't be
 * determined confidently, we return null rather than fabricate one.
 */

export interface ParsedReceiptFields {
  merchant: string | null;
  date: string | null; // ISO yyyy-mm-dd
  amount: string | null; // decimal string, positive
  currency: string | null;
  billedTo: string | null;
}

const CURRENCY_SYMBOL_MAP: Record<string, string> = {
  "$": "USD",
  "€": "EUR",
  "£": "GBP",
  "¥": "JPY",
};

const TOTAL_PRIORITY: Array<{ pattern: RegExp; weight: number }> = [
  { pattern: /grand\s*total/i, weight: 4 },
  { pattern: /total\s*due/i, weight: 4 },
  { pattern: /amount\s*due/i, weight: 4 },
  { pattern: /balance\s*due/i, weight: 4 },
  { pattern: /\btotal\b(?!.*subtotal)/i, weight: 3 },
];

const SUBTOTAL_OR_TAX = /\b(sub\s*total|sales\s*tax|^tax\b)/i;

const AMOUNT_RE = /([$€£¥])?\s?(-?\d{1,3}(?:,\d{3})*\.\d{2})\s?(USD|EUR|GBP|CAD|AUD|JPY)?/g;

function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

function parseAmountAndCurrency(text: string): { amount: string | null; currency: string | null } {
  const lines = splitLines(text);
  type Candidate = { value: number; raw: string; currency: string | null; weight: number };
  const candidates: Candidate[] = [];

  for (const line of lines) {
    if (SUBTOTAL_OR_TAX.test(line) && !/total\s*due|balance\s*due/i.test(line)) continue;

    let weight = 0;
    for (const { pattern, weight: w } of TOTAL_PRIORITY) {
      if (pattern.test(line)) weight = Math.max(weight, w);
    }

    let match: RegExpExecArray | null;
    const re = new RegExp(AMOUNT_RE);
    while ((match = re.exec(line))) {
      const [, symbol, numStr, code] = match;
      const value = Number(numStr.replace(/,/g, ""));
      if (!Number.isFinite(value)) continue;
      const currency = code ?? (symbol ? CURRENCY_SYMBOL_MAP[symbol] ?? null : null);
      candidates.push({ value, raw: numStr, currency, weight: weight || 1 });
    }
  }

  if (candidates.length === 0) return { amount: null, currency: null };

  const maxWeight = Math.max(...candidates.map((c) => c.weight));
  const topCandidates = candidates.filter((c) => c.weight === maxWeight);
  const distinctValues = new Set(topCandidates.map((c) => c.value.toFixed(2)));

  if (distinctValues.size > 1) {
    // Several differently-labeled or unlabeled amounts with no clear winner —
    // ambiguous, so don't guess.
    return { amount: null, currency: null };
  }

  const chosen = topCandidates[0];
  const currency = topCandidates.find((c) => c.currency)?.currency ?? detectAnyCurrency(text);
  return { amount: chosen.value.toFixed(2), currency };
}

function detectAnyCurrency(text: string): string | null {
  for (const [symbol, code] of Object.entries(CURRENCY_SYMBOL_MAP)) {
    if (text.includes(symbol)) return code;
  }
  const codeMatch = text.match(/\b(USD|EUR|GBP|CAD|AUD|JPY)\b/);
  return codeMatch ? codeMatch[1] : null;
}

const MONTH_NAMES =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

const DATE_PATTERNS: RegExp[] = [
  /\b(\d{4})-(\d{2})-(\d{2})\b/, // ISO
  /\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/, // MM/DD/YYYY
  /\b(\d{1,2})-(\d{1,2})-(\d{2,4})\b/, // MM-DD-YYYY
  new RegExp(`\\b(${MONTH_NAMES})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`, "i"), // Month DD, YYYY
  new RegExp(`\\b(\\d{1,2})\\s+(${MONTH_NAMES})\\.?\\s+(\\d{4})\\b`, "i"), // DD Month YYYY
];

function toIsoDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y.toString().padStart(4, "0")}-${m.toString().padStart(2, "0")}-${d.toString().padStart(2, "0")}`;
}

const MONTH_INDEX: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function parseDate(text: string): string | null {
  const lines = splitLines(text);
  type Candidate = { iso: string; labeled: boolean };
  const candidates: Candidate[] = [];

  for (const line of lines) {
    const labeled = /\bdate\b/i.test(line);
    for (const pattern of DATE_PATTERNS) {
      const match = line.match(pattern);
      if (!match) continue;
      let iso: string | null = null;

      if (pattern === DATE_PATTERNS[0]) {
        iso = toIsoDate(Number(match[1]), Number(match[2]), Number(match[3]));
      } else if (pattern === DATE_PATTERNS[1] || pattern === DATE_PATTERNS[2]) {
        let year = Number(match[3]);
        if (year < 100) year += year < 70 ? 2000 : 1900;
        iso = toIsoDate(year, Number(match[1]), Number(match[2]));
      } else if (pattern === DATE_PATTERNS[3]) {
        const monthKey = match[1].slice(0, 3).toLowerCase();
        iso = toIsoDate(Number(match[3]), MONTH_INDEX[monthKey], Number(match[2]));
      } else if (pattern === DATE_PATTERNS[4]) {
        const monthKey = match[2].slice(0, 3).toLowerCase();
        iso = toIsoDate(Number(match[3]), MONTH_INDEX[monthKey], Number(match[1]));
      }

      if (iso) candidates.push({ iso, labeled });
    }
  }

  if (candidates.length === 0) return null;

  const labeledDistinct = new Set(candidates.filter((c) => c.labeled).map((c) => c.iso));
  if (labeledDistinct.size === 1) return [...labeledDistinct][0];
  if (labeledDistinct.size > 1) return null; // ambiguous labeled dates

  const allDistinct = new Set(candidates.map((c) => c.iso));
  if (allDistinct.size === 1) return [...allDistinct][0];
  return null; // multiple unlabeled dates, no way to disambiguate safely
}

function parseMerchant(text: string): string | null {
  const lines = splitLines(text);
  for (const line of lines.slice(0, 5)) {
    // Skip lines that are purely numeric/punctuation (phone numbers, totals).
    if (/^[\d\s.,$€£¥#:()/-]+$/.test(line)) continue;
    if (line.length < 2) continue;
    return line;
  }
  return null;
}

function parseBilledTo(text: string): string | null {
  const lines = splitLines(text);
  for (const line of lines) {
    const match = line.match(/\b(?:bill(?:ed)?\s*to|sold\s*to|customer)\s*[:\-]?\s*(.+)/i);
    if (match && match[1].trim().length > 1) {
      return match[1].trim();
    }
  }
  return null;
}

export function parseReceiptFields(text: string): ParsedReceiptFields {
  const { amount, currency } = parseAmountAndCurrency(text);
  return {
    merchant: parseMerchant(text),
    date: parseDate(text),
    amount,
    currency,
    billedTo: parseBilledTo(text),
  };
}

export function normalizeBusinessName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(llc|inc|corp|co|ltd)\b/g, "")
    .trim()
    .replace(/\s+/g, " ");
}

/** True when the billed-to name on a receipt clearly does NOT match the
 * business it's being imported/assigned into. Uses a loose substring match
 * in both directions to tolerate suffixes like "LLC" or "Inc". */
export function billedToConflicts(billedTo: string | null, businessName: string): boolean {
  if (!billedTo) return false;
  const a = normalizeBusinessName(billedTo);
  const b = normalizeBusinessName(businessName);
  if (!a || !b) return false;
  return !a.includes(b) && !b.includes(a);
}
