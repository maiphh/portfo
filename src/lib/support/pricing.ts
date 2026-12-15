export type Rail = "payos" | "polar";
export type Currency = "VND" | "USD";
export type Selection = { preset: 1 | 3 | 5 } | { customAmountMinor: number };

export const SUBSCRIPTION_USD_PER_MONTH = 20;
export const VND_PER_USD = 25_000;
export const SUBSCRIPTION_VND_PER_MONTH = SUBSCRIPTION_USD_PER_MONTH * VND_PER_USD;

export function formatMoney(amountMinor: number, currency: Currency): string {
  return currency === "VND"
    ? `${amountMinor.toLocaleString("vi-VN")} ₫`
    : `$${(amountMinor / 100).toLocaleString("en-US")}`;
}

export function totalUsdFromTotals(byCurrency: { VND: number; USD: number }): number {
  return (byCurrency.VND || 0) / VND_PER_USD + (byCurrency.USD || 0) / 100;
}

export function subscriptionMonths(byCurrency: { VND: number; USD: number }): number {
  return totalUsdFromTotals(byCurrency) / SUBSCRIPTION_USD_PER_MONTH;
}

export function formatSubscriptionMonths(months: number): string {
  if (!Number.isFinite(months) || months <= 0) return "0 months";
  const rounded = months >= 10 ? Number(months.toFixed(1)) : Number(months.toFixed(2));
  return `${rounded} ${rounded === 1 ? "month" : "months"}`;
}

export function pileTokenCount(months: number, donationCount: number): number {
  if (donationCount <= 0 || months <= 0) return 0;
  return Math.min(48, Math.max(4, Math.round(months * 10) + Math.min(donationCount, 8)));
}

export const PRICING = {
  payos: { currency: "VND", unit: 25000, min: 10000, max: 20000000, step: 1000 },
  polar: { currency: "USD", unit: 300, min: 200, max: 50000, step: 100 },
} as const;

export function defaultRailForCountry(
  country: string | null | undefined,
  cardEnabled = false,
): Rail {
  if (!cardEnabled) return "payos";
  return country?.trim().toUpperCase() === "VN" ? "payos" : "polar";
}

export function quoteDonation(rail: Rail, selection: Selection) {
  const price = PRICING[rail];
  if (!price || !selection || typeof selection !== "object") return null;
  if ("preset" in selection) {
    if (![1, 3, 5].includes(selection.preset)) return null;
    return {
      currency: price.currency,
      amountMinor: price.unit * selection.preset,
      presetCount: selection.preset,
    };
  }
  const amount = selection.customAmountMinor;
  if (
    !Number.isSafeInteger(amount) ||
    amount < price.min ||
    amount > price.max ||
    amount % price.step !== 0
  )
    return null;
  return { currency: price.currency, amountMinor: amount, presetCount: null };
}
