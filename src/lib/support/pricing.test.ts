import { describe, expect, it } from "vitest";
import { formatSubscriptionMonths, pileTokenCount, subscriptionMonths } from "./pricing";

describe("subscription month totals", () => {
  it("converts VND and USD donations using $20 / month (25,000 VND = $1)", () => {
    expect(subscriptionMonths({ VND: 0, USD: 0 })).toBe(0);
    expect(subscriptionMonths({ VND: 500_000, USD: 0 })).toBe(1);
    expect(subscriptionMonths({ VND: 0, USD: 2000 })).toBe(1);
    expect(subscriptionMonths({ VND: 250_000, USD: 1000 })).toBe(1);
    expect(subscriptionMonths({ VND: 100_000, USD: 500 })).toBeCloseTo(0.45, 5);
    expect(subscriptionMonths({ VND: 1_250_000, USD: 0 })).toBe(2.5);
  });

  it("formats months cleanly with singular/plural units", () => {
    expect(formatSubscriptionMonths(0)).toBe("0 months");
    expect(formatSubscriptionMonths(1)).toBe("1 month");
    expect(formatSubscriptionMonths(0.45)).toBe("0.45 months");
    expect(formatSubscriptionMonths(2.5)).toBe("2.5 months");
    expect(formatSubscriptionMonths(12.34)).toBe("12.3 months");
  });

  it("scales pile token count with donation size and caps at 48", () => {
    expect(pileTokenCount(0, 0)).toBe(0);
    const small = pileTokenCount(0.1, 1);
    const medium = pileTokenCount(1, 2);
    const large = pileTokenCount(3, 6);
    expect(small).toBeGreaterThanOrEqual(4);
    expect(medium).toBeGreaterThan(small);
    expect(large).toBeGreaterThan(medium);
    expect(pileTokenCount(20, 100)).toBe(48);
  });
});
