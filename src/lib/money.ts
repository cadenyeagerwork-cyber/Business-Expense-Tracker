import Decimal from "decimal.js";

export const REPORTING_CURRENCY = "USD";

export function toDecimal(value: Decimal.Value | null | undefined): Decimal | null {
  if (value === null || value === undefined) return null;
  try {
    return new Decimal(value);
  } catch {
    return null;
  }
}

export function sumDecimals(values: Array<Decimal.Value | null | undefined>): Decimal {
  return values.reduce<Decimal>((acc, v) => {
    const d = toDecimal(v);
    return d ? acc.plus(d) : acc;
  }, new Decimal(0));
}

/** Format a Decimal as a fixed 2-decimal string, e.g. "1234.50". Never uses locale grouping. */
export function formatMoney(value: Decimal.Value | null | undefined): string {
  const d = toDecimal(value);
  if (!d) return "0.00";
  return d.toFixed(2);
}

/**
 * An amount is only safe to add into USD reporting totals when its currency
 * is exactly USD. Anything else must be routed to review so mixed
 * currencies are never summed together.
 */
export function isReportableCurrency(currency: string | null | undefined): boolean {
  return (currency ?? "").trim().toUpperCase() === REPORTING_CURRENCY;
}

export function normalizeCurrencyCode(currency: string | null | undefined): string | null {
  if (!currency) return null;
  const trimmed = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(trimmed)) return null;
  return trimmed;
}
