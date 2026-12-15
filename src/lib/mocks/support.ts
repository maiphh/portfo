import type { DonationItem, WallData } from "~/scripts/support/state";

export const mockDonations: DonationItem[] = [
  {
    name: "Minh Nguyen",
    note: "Helpful OCR write-up and clean architecture notes.",
    amountMinor: 500000,
    currency: "VND",
    rail: "payos",
    paidAt: "2026-12-12T09:15:00.000Z",
  },
  {
    name: null,
    note: "Keep shipping cool AI projects!",
    amountMinor: 250000,
    currency: "VND",
    rail: "payos",
    paidAt: "2026-12-09T14:30:00.000Z",
  },
  {
    name: "Linh Tran",
    note: "Thanks for open-sourcing OpenPortfo.",
    amountMinor: 200000,
    currency: "VND",
    rail: "payos",
    paidAt: "2026-12-05T18:05:00.000Z",
  },
  {
    name: "Khoa Pham",
    note: "Token refill for late-night debugging.",
    amountMinor: 150000,
    currency: "VND",
    rail: "payos",
    paidAt: "2026-12-01T11:20:00.000Z",
  },
  {
    name: "Huy Le",
    note: "Enjoyed the Legal RAG case study.",
    amountMinor: 150000,
    currency: "VND",
    rail: "payos",
    paidAt: "2026-11-28T07:45:00.000Z",
  },
];

export function buildMockWall(donations: DonationItem[]): WallData {
  const byCurrency = { VND: 0, USD: 0 };
  for (const item of donations) {
    byCurrency[item.currency] += item.amountMinor;
  }
  return {
    totals: {
      count: donations.length,
      byCurrency,
    },
    donations,
  };
}
