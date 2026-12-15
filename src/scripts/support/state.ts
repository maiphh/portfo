import type { Currency, Rail } from "~/lib/support/pricing";

export type Status = {
  id: string;
  rail: Rail;
  status: string;
  amountMinor: number;
  currency: Currency;
  presetCount: number | null;
  displayName?: string | null;
  note?: string | null;
  expiresAt: string | null;
  paidAt: string | null;
};

export type Checkout = {
  status: Status;
  checkoutUrl: string | null;
  qrCode: string | null;
  transferNote: string | null;
};

export type Attempt = { id: string; key: string };

export type DonationItem = {
  name: string | null;
  note: string | null;
  amountMinor: number;
  currency: Currency;
  rail: Rail;
  paidAt: string;
};

export type WallData = {
  totals: {
    count: number;
    byCurrency: {
      VND: number;
      USD: number;
    };
  };
  donations: DonationItem[];
};
