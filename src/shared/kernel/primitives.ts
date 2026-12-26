export type Brand<K, T> = K & { readonly __brand: T };

/** Calendar date in YYYY-MM-DD (timezone-neutral business date). */
export type LocalDateString = Brand<string, 'LocalDateString'>;

/** ISO-8601 UTC timestamp string. */
export type UtcIsoString = string;

export function asLocalDate(value: string): LocalDateString {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Invalid LocalDate format: "${value}". Expected YYYY-MM-DD.`);
  }
  return value as LocalDateString;
}

export interface Money {
  /** Integer minor units (e.g. paise for INR, cents for USD). Never floating-point. */
  readonly amountMinor: bigint;
  /** ISO-4217 3-letter currency code. */
  readonly currency: string;
}

export function createMoney(amountMinor: bigint | number, currency: string): Money {
  const normalized = typeof amountMinor === 'number' ? BigInt(Math.trunc(amountMinor)) : amountMinor;
  return {
    amountMinor: normalized,
    currency: currency.toUpperCase(),
  };
}

export function formatMoneyFromMinor(amountMinor: bigint | number, currency: string): string {
  const num = typeof amountMinor === 'bigint' ? Number(amountMinor) : amountMinor;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency.toUpperCase(),
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num / 100);
}

export interface Clock {
  now(): Date;
  nowIso(): string;
}

export interface IdGenerator {
  nextId(): string;
}
