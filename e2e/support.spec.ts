import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { overflowReport } from "./overflow";

const shots = process.env.SUPPORT_SHOTS_DIR ?? "/workspace/portfo-shots/buy-me-claude";
type Rail = "payos" | "polar";
type Currency = "VND" | "USD";
type State = "pending" | "paid" | "expired" | "failed" | "creation_unknown";
type DonationItem = {
  name: string | null;
  note: string | null;
  amountMinor: number;
  currency: Currency;
  rail: Rail;
  paidAt: string;
};
type Fixture = {
  rail: Rail;
  state: State;
  geo: Rail;
  donations: DonationItem[];
  requests: { path: string; body: Record<string, unknown> }[];
  outage: boolean;
  lost: boolean;
  slowGeo: boolean;
  amountMinor: number;
  displayName: string | null;
  note: string | null;
  expiresAt: string;
};

const status = (f: Fixture, id = "fixture-id") => ({
  id,
  rail: f.rail,
  status: f.state === "pending" && Date.parse(f.expiresAt) <= Date.now() ? "expired" : f.state,
  amountMinor: f.amountMinor,
  currency: f.rail === "payos" ? "VND" : "USD",
  presetCount: null,
  displayName: f.displayName,
  note: f.note,
  expiresAt: f.expiresAt,
  paidAt: f.state === "paid" ? "2026-01-01T00:00:00Z" : null,
});

function computeTotals(donations: DonationItem[]) {
  const byCurrency = { VND: 0, USD: 0 };
  for (const item of donations) {
    byCurrency[item.currency] += item.amountMinor;
  }
  return { count: donations.length, byCurrency };
}

async function setup(page: Page, overrides: Partial<Fixture> = {}) {
  const f: Fixture = {
    rail: "payos",
    state: "pending",
    geo: "payos",
    donations: [],
    requests: [],
    outage: false,
    lost: false,
    slowGeo: false,
    amountMinor: 75000,
    displayName: null,
    note: null,
    expiresAt: "2099-01-01T00:00:00Z",
    ...overrides,
  };
  await page.route("https://challenges.cloudflare.com/**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `window.turnstile={widgets:{},render:(s,o)=>{window.turnstile.widgets[s]=o;const e=document.createElement('iframe');e.title='Verification';e.style.cssText='width:'+(o.size==='compact'?'150px':o.size==='flexible'?'max(300px, 100%)':'300px')+';height:'+(o.size==='compact'?'140px':'65px')+';border:0';document.querySelector(s).append(e);setTimeout(()=>o.callback('fixture-token-1'),0);return s},reset:(s)=>setTimeout(()=>window.turnstile.widgets[s].callback('fixture-token-2'),0)};`,
    }),
  );
  await page.route("**/api/support/default-rail", async (route) => {
    if (f.slowGeo) await new Promise((resolve) => setTimeout(resolve, 800));
    await route.fulfill({ json: { defaultRail: f.geo } }).catch(() => {});
  });
  await page.route("https://support-fixture.invalid/api/support/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.split("/").slice(3).join("/");
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
    f.requests.push({ path, body });
    if (f.outage)
      return route.fulfill({
        status: 503,
        json: { error: "unavailable" },
        headers: { "access-control-allow-origin": "*" },
      });
    let data: unknown = {};
    if (path === "wall") {
      data = { totals: computeTotals(f.donations), donations: f.donations };
    } else if (path === "pay") {
      f.rail = body.rail as Rail;
      const sel = body.selection as { customAmountMinor?: number } | undefined;
      if (typeof sel?.customAmountMinor === "number") f.amountMinor = sel.customAmountMinor;
      f.displayName = typeof body.displayName === "string" ? body.displayName : null;
      f.note = typeof body.note === "string" ? body.note : null;
      if (f.lost) {
        f.lost = false;
        return route.abort();
      }
      data = {
        status: status(f, body.id as string),
        checkoutUrl:
          f.rail === "payos" ? "https://pay.payos.vn/fixture" : "https://sandbox.polar.sh/fixture",
        qrCode: f.rail === "payos" ? "fixture-qr" : null,
        transferNote: f.rail === "payos" ? "FIXTURE123" : null,
      };
    } else if (path.startsWith("checkout/")) {
      data = {
        status: status(f),
        checkoutUrl:
          f.rail === "payos" ? "https://pay.payos.vn/fixture" : "https://sandbox.polar.sh/fixture",
        qrCode: f.rail === "payos" ? "fixture-qr" : null,
        transferNote: f.rail === "payos" ? "FIXTURE123" : null,
      };
    } else if (path.startsWith("status/") || path.startsWith("confirm/")) {
      data = status(f, path.split("/")[1]);
    }
    return route.fulfill({ json: data, headers: { "access-control-allow-origin": "*" } });
  });
  return f;
}

async function open(page: Page) {
  await page.goto("/buy-me-claude/");
  await expect(page.locator("[data-open-donate]")).toBeEnabled();
}

async function openModal(page: Page) {
  const modal = page.locator("#donate-modal");
  if (!(await modal.evaluate((el: HTMLDialogElement) => el.open))) {
    await page.locator("[data-open-donate]").click();
    await expect(modal).toHaveAttribute("open", "");
  }
  await expect(page.locator("[data-pay]")).toBeEnabled();
}

async function start(page: Page, amount = "75000") {
  await openModal(page);
  await page.locator("#custom").fill(amount);
  await page.locator('[data-rail="payos"]').click();
  await page.locator("#custom").fill(amount);
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-qr]")).toBeVisible();
}

async function shot(page: Page, width: number, state: string) {
  expect(await page.evaluate(overflowReport, "#support")).toEqual([]);
  const small = await page
    .locator(
      "#support button:visible, #support a:visible, #support input:visible, #support textarea:visible",
    )
    .evaluateAll((els) =>
      els
        .map((el) => ({
          text: (el.textContent || el.getAttribute("aria-label") || el.tagName).trim().slice(0, 40),
          rect: el.getBoundingClientRect(),
        }))
        .filter((x) => x.rect.width < 44 || x.rect.height < 44)
        .map((x) => `${x.text} ${x.rect.width}x${x.rect.height}`),
    );
  expect(small).toEqual([]);
  const tinyText = await page
    .locator("#support *:visible")
    .evaluateAll((elements) =>
      elements
        .filter(
          (el) =>
            [...el.childNodes].some(
              (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
            ) && parseFloat(getComputedStyle(el).fontSize) < 12,
        )
        .map(
          (el) =>
            `${el.tagName}: ${getComputedStyle(el).fontSize} ${(el.textContent || "").trim().slice(0, 30)}`,
        ),
    );
  expect(tinyText).toEqual([]);
  await mkdir(shots, { recursive: true });
  await page.screenshot({
    path: `${shots}/${width}-${state}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

test("no preset buttons exist; modal validates custom amount and VietQR is default", async ({
  page,
}) => {
  const f = await setup(page, { geo: "polar" });
  await open(page);
  await expect(page.locator("[data-amount]")).toHaveCount(0);
  await openModal(page);
  await expect(page.locator('[data-rail="payos"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("[data-card-coming-soon]")).toBeDisabled();
  await expect(page.locator("[data-card-coming-soon]")).toContainText("Coming soon");
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-pay-error]")).toContainText("within the stated range");
  await page.locator("#custom").fill("10500");
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-pay-error]")).toContainText("within the stated range");
  expect(f.requests.filter((r) => r.path === "pay")).toHaveLength(0);
});

test("total donation and donate history render empty, populated, multi-currency, outage retry, and live refresh", async ({
  page,
}) => {
  const f = await setup(page);
  await open(page);
  await expect(page.locator("[data-total-amount]")).toHaveText("0 months");
  await expect(page.locator("[data-total-secondary]")).toHaveText("$20 / month");
  await expect(page.locator("[data-total-count]")).toHaveText("0 donations");
  await expect(page.locator("[data-token-pile] .bmc-token")).toHaveCount(0);
  await expect(page.locator("[data-history]")).toContainText("No donations yet");

  f.donations = [
    {
      name: "Alice",
      note: "Keep building!",
      amountMinor: 100000,
      currency: "VND",
      rail: "payos",
      paidAt: "2026-12-01T10:00:00Z",
    },
    {
      name: null,
      note: "Quiet thanks",
      amountMinor: 500,
      currency: "USD",
      rail: "polar",
      paidAt: "2026-11-28T08:00:00Z",
    },
  ];
  await page.reload();
  await expect(page.locator("[data-total-amount]")).toHaveText("0.45 months");
  await expect(page.locator("[data-total-secondary]")).toContainText("$20 / month");
  await expect(page.locator("[data-total-secondary]")).toContainText("100.000");
  await expect(page.locator("[data-total-secondary]")).toContainText("$5");
  await expect(page.locator("[data-total-count]")).toHaveText("2 donations");
  const initialTokens = await page.locator("[data-token-pile] .bmc-token").count();
  expect(initialTokens).toBeGreaterThanOrEqual(4);
  for (const provider of ["chatgpt", "claude", "grok", "deepseek"]) {
    await expect(
      page.locator(`[data-token-pile] .bmc-token[data-provider="${provider}"]`).first(),
    ).toBeAttached();
  }
  await expect(page.locator("[data-history]")).toContainText("Alice");
  await expect(page.locator("[data-history]")).toContainText("Keep building!");
  await expect(page.locator("[data-history]")).toContainText("Anonymous");
  await expect(page.locator("[data-history]")).toContainText("Quiet thanks");

  await openModal(page);
  await page.locator("#custom").fill("500000");
  await page.locator("#support-name").fill("Bob");
  await page.locator("#support-message").fill("Cheers");
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-qr]")).toBeVisible();

  f.state = "paid";
  f.donations.unshift({
    name: "Bob",
    note: "Cheers",
    amountMinor: 500000,
    currency: "VND",
    rail: "payos",
    paidAt: "2026-12-15T00:00:00Z",
  });
  await page.locator("[data-recheck]").click();
  await expect(page.locator("[data-status-heading]")).toHaveText("Payment received");
  await page.locator("[data-done]").click();
  await expect(page.locator("#donate-modal")).not.toHaveAttribute("open", "");
  await expect(page.locator("[data-total-amount]")).toHaveText("1.45 months");
  await expect(page.locator("[data-total-count]")).toHaveText("3 donations");
  const afterTokens = await page.locator("[data-token-pile] .bmc-token").count();
  expect(afterTokens).toBeGreaterThan(initialTokens);
  await expect(page.locator("[data-history]")).toContainText("Bob");

  f.outage = true;
  await page.reload();
  await expect(page.locator("[data-history]")).toContainText("could not load");
  await expect(page.locator("[data-wall-retry]")).toBeVisible();
  f.outage = false;
  await page.locator("[data-wall-retry]").click();
  await expect(page.locator("[data-history]")).toContainText("Bob");
});

test("modal dismiss reveals active receipt banner and reopens cleanly", async ({ page }) => {
  await setup(page);
  await open(page);
  await start(page, "50000");
  await page.locator("[data-modal-close]").click();
  await expect(page.locator("#donate-modal")).not.toHaveAttribute("open", "");
  await expect(page.locator("[data-active-banner]")).toBeVisible();
  await expect(page.locator("[data-active-banner-text]")).toContainText("Waiting for payment");
  await page.locator("[data-reopen-receipt]").click();
  await expect(page.locator("#donate-modal")).toHaveAttribute("open", "");
  await expect(page.locator("[data-qr]")).toBeVisible();
});

test("QR copy and save; pending, expiry and late settlement", async ({ page, context }) => {
  const f = await setup(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  await start(page);
  await page.locator("[data-copy]").click();
  await expect(page.locator("[data-status-extra]")).toHaveText("Bank note copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("FIXTURE123");
  const download = page.waitForEvent("download");
  await page.locator("[data-save]").click();
  expect((await download).suggestedFilename()).toBe("payment-qr.png");
  f.state = "expired";
  await page.locator("[data-recheck]").click();
  await expect(page.locator("[data-status-heading]")).toHaveText("That QR expired");
  await expect(page.locator("[data-copy]")).toBeHidden();
  await expect(page.locator("[data-save]")).toBeHidden();
  await expect(page.locator("[data-status-extra]")).toBeEmpty();
  f.state = "paid";
  await page.locator("[data-recheck]").click();
  await expect(page.locator("[data-status-heading]")).toHaveText("Payment received");
  await expect(page.locator("[data-done]")).toBeVisible();
});

test("lost create response recovers after reload with same receipt", async ({ page }) => {
  const f = await setup(page, { lost: true });
  await open(page);
  await openModal(page);
  await page.locator("#custom").fill("75000");
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-qr]")).toBeVisible();
  const attempt = await page.evaluate(() => sessionStorage.getItem("support-attempt"));
  await page.reload();
  await expect(page.locator("[data-qr]")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("support-attempt"))).toBe(attempt);
  expect(f.requests.filter((r) => r.path === "pay")).toHaveLength(1);
});

test("uncertain creation remains recheckable and offers a new attempt after reload", async ({
  page,
}) => {
  const f = await setup(page, { lost: true, state: "creation_unknown" });
  await open(page);
  await openModal(page);
  await page.locator("#custom").fill("75000");
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-new]")).toBeVisible();
  await expect(page.locator("[data-status-description]")).toContainText("if you did not pay");
  await page.reload();
  await expect(page.locator("[data-new]")).toBeVisible();
  f.state = "paid";
  await page.locator("[data-recheck]").click();
  await expect(page.locator("[data-status-heading]")).toHaveText("Payment received");
  expect(f.requests.filter((r) => r.path === "pay")).toHaveLength(1);
});

test("late geo response preserves the verified receipt", async ({ page }) => {
  await setup(page, {
    slowGeo: true,
    state: "paid",
    amountMinor: 25000,
    displayName: "Minh",
    note: "Thanks",
  });
  await page.addInitScript(() =>
    sessionStorage.setItem(
      "support-attempt",
      JSON.stringify({ id: "fixture-id", key: "fixture-key" }),
    ),
  );
  await page.goto("/buy-me-claude/");
  await expect(page.locator("[data-status-heading]")).toHaveText("Payment received");
  await page.waitForTimeout(1100);
  await expect(page.locator("[data-summary]")).toHaveText("TOKENS");
  await expect(page.locator("[data-total]").first()).toContainText("25.000");
  await expect(page.locator("[data-name]")).toHaveText("Minh");
  await expect(page.locator("[data-message]")).toHaveText("Thanks");
});

test("countdown hides payment tools immediately on expiry", async ({ page }) => {
  const f = await setup(page, { expiresAt: new Date(Date.now() + 2500).toISOString() });
  await open(page);
  await start(page);
  await expect(page.locator("[data-save]")).toBeHidden({ timeout: 5000 });
  await expect(page.locator("[data-copy]")).toBeHidden();
  await page.route("**/api/support/status/**", (route) =>
    route.fulfill({
      json: { ...status(f), status: "pending" },
      headers: { "access-control-allow-origin": "*" },
    }),
  );
  await page.locator("[data-recheck]").click();
  await expect(page.locator("[data-status-heading]")).toHaveText("That QR expired");
  await expect(page.locator("[data-qr]")).toBeHidden();
  await expect(page.locator("[data-receipt-detail]")).toBeEmpty();
  await page.unroute("**/api/support/status/**");
  f.state = "paid";
  await page.locator("[data-recheck]").click();
  await expect(page.locator("[data-status-heading]")).toHaveText("Payment received");
  await expect(page.locator("[data-receipt-detail]")).toBeEmpty();
  await page.locator("[data-new]").click();
  await expect(page.locator("[data-receipt-detail]")).toBeEmpty();
});

test("invalid payment fields stay editable inside modal", async ({ page }) => {
  const f = await setup(page);
  await open(page);
  await openModal(page);
  await page.locator("#custom").fill("50000");
  await page.locator("#support-name").fill("<invalid>");
  await page.locator("[data-pay]").click();
  await expect(page.locator("#support-name")).toBeFocused();
  await expect(page.locator("[data-pay-error]")).toContainText("name");
  expect(f.requests.filter((r) => r.path === "pay")).toHaveLength(0);

  await page.locator("#support-name").fill("Valid name");
  await page.locator("#support-message").fill("https://spam.example");
  await page.locator("[data-pay]").click();
  await expect(page.locator("#support-message")).toBeFocused();
  await expect(page.locator("[data-pay-error]")).toContainText("note");
  expect(f.requests.filter((r) => r.path === "pay")).toHaveLength(0);
});

test("checkout receipt retains the submitted name and note during a delayed request", async ({
  page,
}) => {
  const f = await setup(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/support/pay", async (route) => {
    await gate;
    await route.fallback();
  });
  await open(page);
  await openModal(page);
  await page.locator("#custom").fill("75000");
  await page.locator("#support-name").fill("Original name");
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-pay-error]")).toContainText("Creating");
  await page.locator("#support-name").fill("Edited name");
  await page.locator("#support-message").fill("Added later");
  release();
  await expect(page.locator("[data-qr]")).toBeVisible();
  await expect(page.locator("[data-name]")).toHaveText("Original name");
  await expect(page.locator("[data-message]")).toHaveText("—");
  expect(f.requests.find((r) => r.path === "pay")?.body).toMatchObject({
    displayName: "Original name",
  });
  expect(f.requests.find((r) => r.path === "pay")?.body.note).toBeUndefined();
});

test("stalled checkout times out and rechecks the same receipt", async ({ page }) => {
  const f = await setup(page);
  await page.route("**/api/support/pay", async () => {
    await new Promise((resolve) => setTimeout(resolve, 12000));
  });
  await open(page);
  await openModal(page);
  await page.locator("#custom").fill("75000");
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-recheck]")).toBeVisible({ timeout: 15000 });
  const saved = await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("support-attempt") || "null"),
  );
  expect(f.requests.some((r) => r.path === `status/${saved.id}`)).toBe(true);
});

test("server validation keeps the payment form editable", async ({ page }) => {
  await setup(page);
  await page.route("**/api/support/pay", (route) =>
    route.fulfill({
      status: 422,
      json: { error: "invalid_fields" },
      headers: { "access-control-allow-origin": "*" },
    }),
  );
  await open(page);
  await openModal(page);
  await page.locator("#custom").fill("75000");
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-order]")).toBeVisible();
  await expect(page.locator("#support-name")).toBeFocused();
  await expect(page.locator("[data-pay-error]")).toContainText("name and note");
  expect(await page.evaluate(() => sessionStorage.getItem("support-attempt"))).toBeNull();
});

test("outage stays unconfirmed on receipt and history", async ({ page }) => {
  const f = await setup(page);
  await open(page);
  await start(page);
  f.outage = true;
  await page.reload();
  await expect(page.locator("[data-history]")).toContainText("could not load");
  await expect(page.locator("[data-status-description]")).toContainText("unavailable");
});

test("stale status cannot undo a paid receipt", async ({ page }) => {
  const f = await setup(page);
  await open(page);
  await start(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let seen!: () => void;
  const requested = new Promise<void>((resolve) => {
    seen = resolve;
  });
  await page.route("**/api/support/status/**", async (route) => {
    await page.unroute("**/api/support/status/**");
    seen();
    await gate;
    await route.fulfill({ json: status(f), headers: { "access-control-allow-origin": "*" } });
  });
  await page.locator("[data-recheck]").click();
  await requested;
  f.state = "paid";
  await page.locator("[data-recheck]").click();
  await expect(page.locator("[data-status-heading]")).toHaveText("Payment received");
  f.state = "pending";
  release();
  await page.waitForTimeout(300);
  await expect(page.locator("[data-status-heading]")).toHaveText("Payment received");
  await expect(page.locator("[data-qr]")).toBeHidden();
});

test("new attempt survives return-page reload and preserves prior receipt", async ({ page }) => {
  const f = await setup(page, { state: "expired" });
  await open(page);
  await openModal(page);
  await page.locator("#custom").fill("75000");
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-new]")).toBeVisible();
  const old = await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("support-attempt") || "null"),
  );
  await page.goto(`/buy-me-claude/return/?id=${old.id}`);
  await expect(page.locator("[data-new]")).toBeVisible();
  await page.locator("[data-new]").click();
  f.state = "pending";
  await page.locator("#custom").fill("50000");
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-qr]")).toBeVisible();
  const next = await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("support-attempt") || "null"),
  );
  expect(next.id).not.toBe(old.id);
  await page.reload();
  await expect(page.locator("[data-qr]")).toBeVisible();
  f.state = "paid";
  await page.locator("[data-modal-close]").click();
  await page.locator(`[data-receipt-links] a[href*="${old.id}"]`).click();
  await expect(page.locator("[data-status-heading]")).toHaveText("Payment received");
  expect(f.requests.some((r) => r.path === `status/${old.id}`)).toBe(true);
});

test("checkout retry refreshes the challenge and keeps the receipt", async ({ page }) => {
  const f = await setup(page);
  await page.route("**/api/support/pay", async (route) => {
    await page.unroute("**/api/support/pay");
    await route.fulfill({
      status: 503,
      json: { error: "unavailable" },
      headers: { "access-control-allow-origin": "*" },
    });
  });
  await page.route("**/api/support/status/**", async (route) => {
    await page.unroute("**/api/support/status/**");
    await route.fulfill({
      status: 404,
      json: { error: "not_found" },
      headers: { "access-control-allow-origin": "*" },
    });
  });
  await open(page);
  await openModal(page);
  await page.locator("#custom").fill("75000");
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-retry-create]")).toBeEnabled();
  const previous = await page.evaluate(() => sessionStorage.getItem("support-attempt"));
  await page.locator("[data-retry-create]").click();
  await expect(page.locator("[data-qr]")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("support-attempt"))).toBe(previous);
  expect(f.requests.find((r) => r.path === "pay")?.body.turnstileToken).toBe("fixture-token-2");
});

test("a delayed retry cannot replace a new attempt", async ({ page }) => {
  await setup(page, { lost: true });
  await page.route("**/api/support/status/**", (route) =>
    route.fulfill({
      status: 404,
      json: { error: "not_found" },
      headers: { "access-control-allow-origin": "*" },
    }),
  );
  await open(page);
  await openModal(page);
  await page.locator("#custom").fill("75000");
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-retry-create]")).toBeEnabled();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let started!: () => void;
  const received = new Promise<void>((resolve) => (started = resolve));
  await page.route("**/api/support/pay", async (route) => {
    started();
    await gate;
    await route.fallback();
  });
  await page.locator("[data-retry-create]").click();
  await received;
  await page.locator("[data-new]").click();
  await page.locator("#custom").fill("25000");
  const response = page.waitForResponse((res) => res.url().endsWith("/pay"));
  release();
  await response;
  await page.waitForTimeout(300);
  await expect(page.locator("[data-order]")).toBeVisible();
  await expect(page.locator("[data-qr]")).toBeHidden();
  await expect(page.locator("[data-total]").first()).toContainText("25.000");
});

test("receipt animates amount changes and automatic payment stamps", async ({ page }) => {
  const f = await setup(page);
  await open(page);
  await start(page);
  f.state = "paid";
  await expect(page.locator("[data-status-heading]")).toHaveText("Payment received", {
    timeout: 5000,
  });
  await expect
    .poll(() => page.locator("[data-stamp]").evaluate((el) => Number(getComputedStyle(el).opacity)))
    .toBeLessThan(1);
  await expect
    .poll(() => page.locator("[data-stamp]").evaluate((el) => Number(getComputedStyle(el).opacity)))
    .toBe(1);
});

test("automatic expiry animates the void stamp", async ({ page }) => {
  await setup(page, { expiresAt: new Date(Date.now() + 3000).toISOString() });
  await open(page);
  await start(page);
  await expect(page.locator("[data-status-heading]")).toHaveText("That QR expired", {
    timeout: 6000,
  });
  await expect
    .poll(() => page.locator("[data-stamp]").evaluate((el) => Number(getComputedStyle(el).opacity)))
    .toBeLessThan(1);
  await expect(page.locator("[data-stamp]")).toContainText("VOID");
});

test("validation during a retry preserves the uncertain receipt", async ({ page }) => {
  await setup(page, { lost: true });
  await page.route("**/api/support/status/**", (route) =>
    route.fulfill({
      status: 404,
      json: { error: "not_found" },
      headers: { "access-control-allow-origin": "*" },
    }),
  );
  await open(page);
  await openModal(page);
  await page.locator("#custom").fill("75000");
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-retry-create]")).toBeEnabled();
  const saved = await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("support-attempt") || "null"),
  );
  await page.route("**/api/support/pay", (route) =>
    route.fulfill({
      status: 422,
      json: { error: "invalid_fields" },
      headers: { "access-control-allow-origin": "*" },
    }),
  );
  await page.locator("[data-retry-create]").click();
  await expect(page.locator("[data-order]")).toBeVisible();
  await page.locator("[data-modal-close]").click();
  await expect(page.locator(`[data-receipt-links] a[href*="${saved.id}"]`)).toBeVisible();
  expect(
    await page.evaluate((id) => sessionStorage.getItem(`support-attempt:${id}`), saved.id),
  ).toBeTruthy();
});

test("retry retains the original order when fields change during creation", async ({ page }) => {
  const f = await setup(page, { lost: true });
  await page.route("**/api/support/status/**", (route) =>
    route.fulfill({
      status: 404,
      json: { error: "not_found" },
      headers: { "access-control-allow-origin": "*" },
    }),
  );
  await page.route("**/api/support/pay", async (route) => {
    await page.unroute("**/api/support/pay");
    await page.locator("#custom").fill("125000");
    await route.fallback();
  });
  await open(page);
  await openModal(page);
  await page.locator("#custom").fill("75000");
  await page.locator("[data-pay]").click();
  await expect(page.locator("[data-retry-create]")).toBeEnabled();
  await page.locator("[data-retry-create]").click();
  await expect(page.locator("[data-qr]")).toBeVisible();
  const requests = f.requests.filter((r) => r.path === "pay");
  expect(requests).toHaveLength(2);
  expect(requests[1]?.body.selection).toEqual(requests[0]?.body.selection);
  expect(requests[1]?.body.id).toBe(requests[0]?.body.id);
});

test("pending QR allows a new amount and keeps the previous receipt", async ({ page }) => {
  await setup(page);
  await open(page);
  await start(page);
  const old = await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("support-attempt") || "null"),
  );
  await page.locator("[data-new]").click();
  await page.locator("#custom").fill("125000");
  await expect(page.locator("[data-pay]")).toBeEnabled();
  await page.locator("[data-modal-close]").click();
  await expect(page.locator(`[data-receipt-links] a[href*="${old.id}"]`)).toBeVisible();
});

test("expired receipts only recheck manually", async ({ page }) => {
  const f = await setup(page);
  await open(page);
  await start(page);
  f.state = "expired";
  await page.locator("[data-recheck]").click();
  await expect(page.locator("[data-status-heading]")).toHaveText("That QR expired");
  const reads = f.requests.filter((r) => r.path.startsWith("status/")).length;
  await page.waitForTimeout(6500);
  expect(f.requests.filter((r) => r.path.startsWith("status/")).length).toBe(reads);
  await page.locator("[data-recheck]").click();
  await expect
    .poll(() => f.requests.filter((r) => r.path.startsWith("status/")).length)
    .toBe(reads + 1);
});

test("polls for payment within three seconds", async ({ page }) => {
  const f = await setup(page);
  await open(page);
  await start(page);
  f.state = "paid";
  await expect(page.locator("[data-status-heading]")).toHaveText("Payment received", {
    timeout: 4500,
  });
});

test("return receipt retries automatically after its first status request fails", async ({
  page,
}) => {
  const f = await setup(page, { state: "paid", outage: true });
  await page.addInitScript(() =>
    sessionStorage.setItem(
      "support-attempt",
      JSON.stringify({ id: "fixture-id", key: "fixture-key" }),
    ),
  );
  await page.goto("/buy-me-claude/return/?id=fixture-id");
  await expect(page.locator("[data-status-description]")).toContainText("unavailable");
  f.outage = false;
  await expect(page.locator("[data-status-heading]")).toHaveText("Payment received", {
    timeout: 8000,
  });
});

test("return page without matching receipt shows neutral guidance", async ({ page }) => {
  await setup(page);
  await page.goto("/buy-me-claude/return/");
  await expect(page.locator("[data-active-banner]")).toBeVisible();
  await expect(page.locator("[data-active-banner-text]")).toContainText("no matching receipt");
});

for (const width of [320, 390, 414, 768, 1024, 1440]) {
  test(`responsive states and accessibility at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const f = await setup(page);
    await open(page);
    await expect(page.locator("[data-history]")).toContainText("No donations yet");
    await shot(page, width, "preview-empty-history");

    const blankRatio = await page.locator(".b-blank p").evaluate((el) => {
      const rgb = (value: string) =>
        (value.match(/\d+/g) || [])
          .slice(0, 3)
          .map(Number)
          .map((c) => {
            const v = c / 255;
            return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          });
      const luminance = (value: string) => {
        const [r = 0, g = 0, b = 0] = rgb(value);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const foreground = luminance(getComputedStyle(el).color);
      const background = luminance(getComputedStyle(el.closest(".b-blank") || el).backgroundColor);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    });
    expect(blankRatio).toBeGreaterThanOrEqual(4.5);

    f.donations.push({
      name: "N".repeat(40),
      note: "W".repeat(160),
      amountMinor: 150000,
      currency: "VND",
      rail: "payos",
      paidAt: "2026-12-01T00:00:00Z",
    });
    await page.reload();
    await expect(page.locator(".bmc-item")).toBeVisible();
    await shot(page, width, "populated-history");

    await openModal(page);
    await shot(page, width, "modal-form");

    await page.locator("#custom").fill("75000");
    await page.locator("#support-name").fill("Phu");
    await page.locator("#support-message").fill("Coffee time");
    await page.locator("[data-pay]").click();
    await expect(page.locator("[data-qr]")).toBeVisible();
    await shot(page, width, "qr-confirming");

    const receiptRatio = await page.locator(".r-s").evaluate((el) => {
      const rgb = (value: string) =>
        (value.match(/\d+/g) || [])
          .slice(0, 3)
          .map(Number)
          .map((c) => {
            const v = c / 255;
            return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          });
      const luminance = (value: string) => {
        const [r = 0, g = 0, b = 0] = rgb(value);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const foreground = luminance(getComputedStyle(el).color);
      const background = luminance(getComputedStyle(el.closest(".receipt") || el).backgroundColor);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    });
    expect(receiptRatio).toBeGreaterThanOrEqual(4.5);

    f.state = "paid";
    await page.locator("[data-recheck]").click();
    await expect(page.locator("[data-status-heading]")).toHaveText("Payment received");
    await shot(page, width, "paid");

    f.state = "expired";
    await page.reload();
    await expect(page.locator("[data-status-heading]")).toHaveText("That QR expired");
    await shot(page, width, "expired");

    f.state = "failed";
    await page.locator("[data-recheck]").click();
    await expect(page.locator("[data-status-heading]")).toHaveText("Payment unconfirmed");
    await shot(page, width, "failed");

    await page.locator("[data-new]").click();
    await page.locator("[data-modal-close]").click();
    await expect(page.locator("[data-receipt-links] a")).toBeVisible();
    await shot(page, width, "previous-receipt");
    expect(await page.locator(".receipt").evaluate((el) => getComputedStyle(el).transform)).toBe(
      "none",
    );

    await page.goto("/");
    const stub = page.locator(".b-fstub");
    await expect(stub).toBeVisible();
    const target = await stub.locator("a").boundingBox();
    expect(target?.width).toBeGreaterThanOrEqual(44);
    expect(target?.height).toBeGreaterThanOrEqual(44);
    await stub.screenshot({ path: `${shots}/${width}-footer-ticket.png`, animations: "disabled" });
  });

  test(`no JavaScript stays readable at ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width, height: 900 },
    });
    const page = await context.newPage();
    await page.goto("/buy-me-claude/");
    await expect(page.locator("h1")).toContainText("Buy Me Tokens");
    await expect(page.locator("[data-open-donate]")).toBeDisabled();
    expect(await page.locator("noscript").first().textContent()).toContain("JavaScript");
    expect(await page.evaluate(overflowReport, "#support")).toEqual([]);
    await shot(page, width, "no-js");
    await context.close();
  });
}
