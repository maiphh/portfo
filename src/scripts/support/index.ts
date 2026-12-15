import { printReceipt } from "./motion";
import { createTokenPile } from "./pile";
import { buildMockWall, mockDonations } from "~/lib/mocks/support";
import {
  formatMoney,
  formatSubscriptionMonths,
  quoteDonation,
  subscriptionMonths,
  type Rail,
  type Selection,
} from "~/lib/support/pricing";
import { request, secret } from "./api";
import type { Attempt, Checkout, Status, WallData } from "./state";

async function toQrDataUrl(value: string): Promise<string | null> {
  try {
    const { default: QRCode } = await import("qrcode");
    return await QRCode.toDataURL(value, {
      margin: 4,
      width: 600,
      errorCorrectionLevel: "M",
    });
  } catch {
    return null;
  }
}

const root = document.querySelector<HTMLElement>("#support");
if (root) init(root);

function init(root: HTMLElement) {
  const el = <T extends HTMLElement>(selector: string): T => {
    const element = root.querySelector<T>(selector);
    if (!element) throw new Error(`Missing support element: ${selector}`);
    return element;
  };
  const all = <T extends HTMLElement>(selector: string) => [...root.querySelectorAll<T>(selector)];

  const workerRaw = root.dataset.worker || "";
  const base = workerRaw
    ? (/^https?:\/\//i.test(workerRaw) ? workerRaw : `https://${workerRaw}`).replace(/\/+$/, "")
    : "";
  const enabled = root.dataset.enabled === "true" && !!base && !!root.dataset.siteKey;
  const mockMode = !enabled && root.dataset.mock === "true";
  const active = enabled || mockMode;
  const demoDonations = [...mockDonations];

  const modal = el<HTMLDialogElement>("#donate-modal");
  const openDonateBtn = el<HTMLButtonElement>("[data-open-donate]");
  const modalCloseBtn = el<HTMLButtonElement>("[data-modal-close]");
  const reopenReceiptBtn = el<HTMLButtonElement>("[data-reopen-receipt]");
  const doneBtn = el<HTMLButtonElement>("[data-done]");
  const pay = el<HTMLButtonElement>("[data-pay]");
  const custom = el<HTMLInputElement>("#custom");
  const name = el<HTMLInputElement>("#support-name");
  const message = el<HTMLTextAreaElement>("#support-message");
  const pile = createTokenPile(el("[data-token-pile]"));

  let rail: Rail = "payos";
  let changed = false;
  let geoPending = true;
  let busy = false;
  let attempt: Attempt | null = null;
  let current: Status | null = null;
  let checkout: Checkout | null = null;
  let payToken = "";
  let payWidget: string | undefined;
  let turnstileReady = false;
  let canRetryCreate = false;
  let userDismissedModal = false;
  let returningMissingReceipt = false;
  let paymentPayload: {
    rail: Rail;
    selection: Selection;
    displayName?: string;
    note?: string;
  } | null = null;
  let deadlinePassed = false;
  let statusSequence = 0;
  let paymentSequence = 0;
  let renderedStatus: Status["status"] | null = null;
  let pollFailures = 0;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;

  const turnstile = () =>
    (
      window as unknown as {
        turnstile?: {
          render: (element: string, options: object) => string;
          reset: (id: string) => void;
        };
      }
    ).turnstile;

  const params = new URLSearchParams(location.search);
  const captured =
    root.dataset.returning === "true" && !location.search
      ? (history.state?.supportReturn as
          { id: string | null; hint: string | null; checkoutId: string | null } | undefined)
      : undefined;
  const returnId = params.get("id") ?? captured?.id ?? null;
  const hint = params.get("hint") ?? captured?.hint ?? null;
  const checkoutId = params.get("checkout_id") ?? captured?.checkoutId ?? null;

  if (root.dataset.returning === "true") {
    history.replaceState(
      { ...history.state, supportReturn: { id: returnId, hint, checkoutId } },
      "",
      location.pathname + location.hash,
    );
  }

  try {
    const saved = sessionStorage.getItem("support-attempt");
    if (saved) attempt = JSON.parse(saved) as Attempt;
    if (returnId && attempt?.id !== returnId) {
      const previous = sessionStorage.getItem(`support-attempt:${returnId}`);
      attempt = previous ? (JSON.parse(previous) as Attempt) : null;
    }
  } catch {
    el("[data-pay-error]").textContent =
      "Storage is unavailable. Secure checkout cannot be resumed.";
  }

  function parseAmountInput(raw: string): number {
    const cleaned = raw.trim().replace(/,/g, "");
    if (!/^\d+$/.test(cleaned)) return NaN;
    return Number(cleaned);
  }

  function amount(): Selection {
    const parsed = parseAmountInput(custom.value);
    const minor = Number.isSafeInteger(parsed) ? parsed * (rail === "polar" ? 100 : 1) : NaN;
    return { customAmountMinor: minor };
  }

  function ensureTurnstile() {
    if (!enabled || !turnstileReady || !modal.open || payWidget) return;
    const ts = turnstile();
    if (!ts) return;
    payWidget = ts.render("#pay-challenge", {
      sitekey: root.dataset.siteKey,
      action: "support_pay",
      size: "compact",
      callback: (token: string) => {
        payToken = token;
        el<HTMLButtonElement>("[data-retry-create]").disabled = false;
        if (el("[data-pay-error]").textContent?.trim() === "Preparing secure payment…")
          el("[data-pay-error]").textContent = "";
        preview();
      },
      "expired-callback": () => {
        payToken = "";
        el<HTMLButtonElement>("[data-retry-create]").disabled = true;
        preview();
      },
    });
  }

  function syncAlerts() {
    const banner = el("[data-active-banner]");
    const bannerText = el("[data-active-banner-text]");
    const prevWrap = el("[data-previous-receipts]");
    const reopen = el("[data-reopen-receipt]");

    if (returningMissingReceipt && !attempt) {
      banner.hidden = false;
      reopen.hidden = true;
      bannerText.textContent =
        "This browser tab has no matching receipt. Return to the tab where you started payment or contact Phu for help.";
    } else if (!modal.open && (current || busy)) {
      banner.hidden = false;
      reopen.hidden = false;
      if (current) {
        const formatted = formatMoney(current.amountMinor, current.currency);
        bannerText.textContent =
          current.status === "paid"
            ? `Payment received · ${formatted}`
            : current.status === "expired"
              ? `QR expired · ${formatted}`
              : current.status === "pending"
                ? `Waiting for payment · ${formatted}`
                : `Payment unconfirmed · ${formatted}`;
      } else {
        bannerText.textContent = "Your donation receipt is active in this tab.";
      }
    } else {
      banner.hidden = true;
    }

    el("[data-alerts]").hidden = banner.hidden && prevWrap.hidden;
  }

  function openModal(focusField = true) {
    userDismissedModal = false;
    if (!modal.open) modal.showModal();
    ensureTurnstile();
    syncAlerts();
    if (focusField) {
      if (!el("[data-status-panel]").hidden) {
        el("[data-status-heading]").focus();
      } else {
        custom.focus();
      }
    }
  }

  function closeModal() {
    if (current || busy) userDismissedModal = true;
    if (modal.open) modal.close();
  }

  modal.addEventListener("close", () => {
    if (current || busy) userDismissedModal = true;
    syncAlerts();
  });

  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeModal();
  });

  function resetOrder(focusCustom: boolean) {
    try {
      if (attempt) sessionStorage.setItem(`support-attempt:${attempt.id}`, JSON.stringify(attempt));
      sessionStorage.removeItem("support-attempt");
    } catch {
      /* unavailable */
    }
    statusSequence++;
    paymentSequence++;
    history.replaceState(
      { ...history.state, supportReturn: null },
      "",
      location.pathname + location.hash,
    );
    attempt = null;
    canRetryCreate = false;
    userDismissedModal = false;
    paymentPayload = null;
    current = null;
    renderedStatus = null;
    checkout = null;
    deadlinePassed = false;
    busy = false;

    modal.classList.remove("is-receipt");
    el("[data-order]").hidden = false;
    el(".b-go").hidden = false;
    pay.hidden = false;
    el("[data-pay-help]").hidden = false;
    el("[data-status-panel]").hidden = true;
    doneBtn.hidden = true;
    el("[data-qr]").hidden = true;
    el("[data-stamp]").hidden = true;
    el("[data-receipt-status]").textContent = mockMode
      ? "DEMO · NOTHING IS CHARGED"
      : "WAITING FOR PAYMENT…";
    el("[data-receipt-detail]").textContent = "";
    el("[data-pay-error]").textContent = mockMode ? "Demo mode · No real payment is charged." : "";
    el("[data-recheck]").textContent = "Recheck payment";
    previousReceipts();
    if (payWidget) turnstile()?.reset(payWidget);
    payToken = mockMode ? "demo-token" : "";
    preview();
    syncAlerts();
    if (focusCustom) custom.focus();
  }

  openDonateBtn.addEventListener("click", () => openModal(true));
  modalCloseBtn.addEventListener("click", () => closeModal());
  reopenReceiptBtn.addEventListener("click", () => openModal(true));
  doneBtn.addEventListener("click", () => {
    resetOrder(false);
    closeModal();
  });

  function preview() {
    const quote = quoteDonation(rail, amount());
    all<HTMLElement>("[data-rail]").forEach((x) =>
      x.setAttribute("aria-checked", String(x.dataset.rail === rail)),
    );
    el("[data-currency-unit]").textContent = rail === "payos" ? "₫" : "$";
    custom.placeholder = rail === "payos" ? "50000" : "10";
    el("#custom-help").textContent =
      rail === "payos"
        ? "10,000 to 20,000,000 ₫ in 1,000 ₫ steps."
        : "$2 to $500 in whole dollars.";

    if (!current) {
      all<HTMLElement>("[data-total]").forEach(
        (x) => (x.textContent = quote ? formatMoney(quote.amountMinor, quote.currency) : "—"),
      );
      el("[data-summary]").textContent = "TOKENS";
      el("[data-via]").textContent = rail === "payos" ? "VIETQR" : "CARD · POLAR";
      const receiptFields = busy && paymentPayload ? paymentPayload : null;
      el("[data-name]").textContent =
        (receiptFields ? receiptFields.displayName : name.value.trim()) || "Anonymous";
      el("[data-message]").textContent =
        (receiptFields ? receiptFields.note : message.value.trim()) || "—";
    }

    const railLabel = rail === "payos" ? "VietQR" : "card";
    pay.textContent = quote
      ? `Pay ${formatMoney(quote.amountMinor, quote.currency)} with ${railLabel} →`
      : `Pay with ${railLabel} →`;
    el("[data-pay-help]").textContent =
      rail === "payos"
        ? "A QR opens for your banking app. No account needed."
        : "You finish on Polar’s secure checkout page.";
    pay.disabled = !active || geoPending || busy || !payToken;
  }

  const rails = all<HTMLButtonElement>("[data-rail]");
  function chooseRail(next: Rail) {
    if (busy) return;
    changed = true;
    rail = next;
    custom.value = "";
    preview();
  }
  rails.forEach((button, i) => {
    button.addEventListener("click", () => chooseRail(button.dataset.rail as Rail));
    button.addEventListener("keydown", (event) => {
      if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) {
        event.preventDefault();
        const next =
          rails[
            (i + (event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : rails.length - 1)) %
              rails.length
          ];
        if (!next) return;
        next.focus();
        chooseRail(next.dataset.rail as Rail);
      }
    });
  });

  [custom, name, message].forEach((input) =>
    input.addEventListener("input", () => {
      if (
        el("[data-pay-error]").textContent &&
        el("[data-pay-error]").textContent !== "Preparing secure payment…"
      ) {
        el("[data-pay-error]").textContent = "";
      }
      preview();
    }),
  );

  async function geo() {
    try {
      const res = await fetch("/api/support/default-rail", { signal: AbortSignal.timeout(1800) });
      const data = await res.json();
      if (!changed && !attempt && data.defaultRail === "payos") rail = data.defaultRail;
    } catch {
      /* VietQR remains the default */
    } finally {
      geoPending = false;
      preview();
    }
  }

  function store(a: Attempt) {
    sessionStorage.setItem(`support-attempt:${a.id}`, JSON.stringify(a));
    sessionStorage.setItem("support-attempt", JSON.stringify(a));
  }

  function previousReceipts() {
    const links = el("[data-receipt-links]");
    links.replaceChildren();
    try {
      for (let i = 0; i < sessionStorage.length; i++) {
        const key = sessionStorage.key(i);
        if (!key?.startsWith("support-attempt:")) continue;
        const id = key.slice("support-attempt:".length);
        if (id === attempt?.id) continue;
        const link = document.createElement("a");
        link.className = "b-button b-outline";
        link.href = `/buy-me-claude/return/?id=${encodeURIComponent(id)}`;
        link.textContent = `Receipt ${id.slice(0, 8)}`;
        links.append(link);
      }
    } catch {
      /* Storage may be unavailable. */
    }
    el("[data-previous-receipts]").hidden = !links.childElementCount;
    syncAlerts();
  }

  function safeCheckout(value: string | null): string | null {
    if (!value) return null;
    try {
      const url = new URL(value);
      return url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !url.port &&
        ["polar.sh", "sandbox.polar.sh", "pay.payos.vn"].includes(url.hostname)
        ? url.href
        : null;
    } catch {
      return null;
    }
  }

  function showStatus(status: Status, focus = true) {
    if (
      status.status === "pending" &&
      status.expiresAt &&
      Date.parse(status.expiresAt) <= Date.now()
    )
      deadlinePassed = true;
    if (status.status === "expired") deadlinePassed = true;
    if (status.status === "pending" && deadlinePassed) status = { ...status, status: "expired" };
    current = status;
    rail = status.rail;
    busy = true;

    modal.classList.add("is-receipt");
    el("[data-order]").hidden = true;
    el(".b-go").hidden = true;
    el("[data-status-panel]").hidden = false;

    all<HTMLElement>("[data-total]").forEach(
      (x) => (x.textContent = formatMoney(status.amountMinor, status.currency)),
    );
    el("[data-summary]").textContent = "TOKENS";
    el("[data-via]").textContent = status.rail === "payos" ? "VIETQR" : "CARD · POLAR";
    el("[data-name]").textContent =
      status.displayName || paymentPayload?.displayName || "Anonymous";
    el("[data-message]").textContent = status.note || paymentPayload?.note || "—";

    const paid = status.status === "paid";
    const expired = status.status === "expired";
    const failed = ["failed", "cancelled"].includes(status.status);
    const unknown = status.status === "creation_unknown";
    const stampChanged = (paid || expired || failed) && renderedStatus !== status.status;
    const statusChanged = renderedStatus !== status.status;
    renderedStatus = status.status;

    if (status.status !== "pending") el("[data-receipt-detail]").textContent = "";

    const heading = el("[data-status-heading]");
    heading.textContent = paid
      ? "Payment received"
      : expired
        ? "That QR expired"
        : failed
          ? "Payment unconfirmed"
          : status.rail === "payos" && checkout?.qrCode
            ? "Scan with your banking app"
            : "Payment unconfirmed";

    el("[data-status-description]").textContent = paid
      ? "Thank you for supporting my work. Your donation is now in the history."
      : expired
        ? "Payment unconfirmed. A late payment can still be received; recheck this receipt."
        : unknown
          ? "Checkout creation is unconfirmed. Recheck this receipt for a late payment, or start a new attempt if you did not pay."
          : failed
            ? "Payment could not be confirmed. Recheck or start a new attempt."
            : status.rail === "payos" && checkout?.qrCode
              ? "Use the QR on your receipt. We’ll update it when payment is confirmed."
              : "We’re checking your payment. Returning from checkout does not confirm it.";

    el("[data-receipt-status]").textContent = paid
      ? "PAYMENT RECEIVED"
      : expired
        ? "PAYMENT UNCONFIRMED · EXPIRED"
        : failed
          ? "PAYMENT UNCONFIRMED"
          : mockMode
            ? "DEMO · NOTHING IS CHARGED"
            : "WAITING FOR PAYMENT…";

    const stamp = el("[data-stamp]");
    stamp.hidden = !(paid || expired || failed);
    stamp.classList.toggle("r-void", !paid);
    const stampText = stamp.querySelector("span");
    if (stampText) stampText.textContent = paid ? "PAID" : "VOID";

    const recheckBtn = el("[data-recheck]");
    recheckBtn.hidden = paid;
    recheckBtn.textContent = mockMode && !paid ? "Simulate payment" : "Recheck payment";
    el("[data-retry-create]").hidden = true;
    doneBtn.hidden = !paid;

    const continueLink = el<HTMLAnchorElement>("[data-continue]");
    const checkoutUrl = safeCheckout(checkout?.checkoutUrl ?? null);
    continueLink.hidden = status.rail !== "polar" || status.status !== "pending" || !checkoutUrl;
    if (checkoutUrl) continueLink.href = checkoutUrl;

    el("[data-new]").hidden = false;
    el("[data-new]").textContent =
      status.status === "pending" ? "Change amount" : "Start a new attempt";
    el("[data-copy]").hidden = !checkout?.transferNote || paid || expired || failed;
    el("[data-save]").hidden = !checkout?.qrCode || paid || expired || failed;
    el("[data-qr]").hidden = !checkout?.qrCode || paid || expired || failed;
    el("[data-status-extra]").textContent =
      checkout?.qrCode && !paid && !expired && !failed
        ? "On a phone? Save the QR, then pick it from your banking app’s scan screen."
        : "";

    if (!userDismissedModal && !modal.open) openModal(false);
    syncAlerts();
    if (focus && modal.open) heading.focus();
    if (statusChanged && (focus || stampChanged)) printReceipt(root, stampChanged);
    if (paid && statusChanged) void wall();
  }

  async function loadCheckout(requestedAttempt: Attempt, sequence: number) {
    try {
      const result = await request<Checkout>(base, `checkout/${requestedAttempt.id}`, {
        attempt: requestedAttempt,
      });
      const qr = result.qrCode ? await toQrDataUrl(result.qrCode) : null;
      if (
        sequence !== statusSequence ||
        attempt !== requestedAttempt ||
        current?.status !== "pending"
      )
        return;
      checkout = result;
      if (qr) el<HTMLImageElement>("[data-qr]").src = qr;
    } catch {
      if (sequence === statusSequence && attempt === requestedAttempt) checkout = null;
    }
  }

  async function recheck(focus = true) {
    if (mockMode) {
      if (!current || current.status === "paid") return;
      const paidAt = new Date().toISOString();
      const paidStatus: Status = { ...current, status: "paid", paidAt };
      demoDonations.unshift({
        name: paidStatus.displayName || null,
        note: paidStatus.note || null,
        amountMinor: paidStatus.amountMinor,
        currency: paidStatus.currency,
        rail: paidStatus.rail,
        paidAt,
      });
      showStatus(paidStatus, focus);
      return;
    }
    if (!attempt || current?.status === "paid") return;
    const requestedAttempt = attempt;
    const sequence = ++statusSequence;
    try {
      const status = await request<Status>(base, `status/${requestedAttempt.id}`, {
        attempt: requestedAttempt,
      });
      if (sequence !== statusSequence || attempt !== requestedAttempt || current?.status === "paid")
        return;
      current = status;
      if (status.status === "pending" && !checkout) await loadCheckout(requestedAttempt, sequence);
      if (
        sequence !== statusSequence ||
        attempt !== requestedAttempt ||
        (current?.status === "paid" && status.status !== "paid")
      )
        return;
      pollFailures = 0;
      showStatus(status, focus);
    } catch (error) {
      if (sequence !== statusSequence || attempt !== requestedAttempt || current?.status === "paid")
        return;
      pollFailures = Math.min(pollFailures + 1, 4);
      modal.classList.add("is-receipt");
      el("[data-order]").hidden = true;
      el(".b-go").hidden = true;
      el("[data-status-panel]").hidden = false;
      el("[data-new]").hidden = !(error instanceof Error && error.message === "not_found");
      el("[data-retry-create]").hidden = !canRetryCreate;
      if (canRetryCreate) {
        el(".b-go").hidden = false;
        el<HTMLButtonElement>("[data-retry-create]").disabled = !payToken;
      }
      el("[data-status-description]").textContent =
        "Status is unavailable. Please recheck shortly.";
      if (!userDismissedModal && !modal.open) openModal(false);
      syncAlerts();
    }
  }

  async function startPayment(retry = false) {
    if ((busy && !retry) || !payToken) return;
    const quote = quoteDonation(rail, amount());
    if (!retry && !quote) {
      el("[data-pay-error]").textContent = "Enter an amount within the stated range and step.";
      custom.focus();
      return;
    }
    const invalidText = (value: string, multiline: boolean) => {
      const normalized = value.replace(/\r\n?/g, "\n");
      return (
        /[<>]|https?:\/\/|www\./i.test(normalized) ||
        [...normalized].some((char) => {
          const code = char.charCodeAt(0);
          return (code < 32 && !(multiline && code === 10)) || (code >= 127 && code <= 159);
        })
      );
    };
    const invalid = invalidText(name.value, false)
      ? name
      : invalidText(message.value, true)
        ? message
        : null;
    if (!retry && invalid) {
      el("[data-pay-error]").textContent =
        `Please remove links, angle brackets, and control characters from the ${invalid === name ? "name" : "note"}.`;
      invalid.focus();
      return;
    }
    try {
      if (!retry) {
        paymentPayload = {
          rail,
          selection: amount(),
          displayName: name.value.trim() || undefined,
          note: message.value.trim() || undefined,
        };
        attempt = { id: crypto.randomUUID(), key: secret() };
        if (!mockMode) {
          store(attempt);
          previousReceipts();
        }
      }
      if (!attempt || !paymentPayload) throw new Error("Missing receipt");
    } catch {
      el("[data-pay-error]").textContent =
        "Storage is unavailable. Enable session storage to continue securely.";
      return;
    }

    if (mockMode && quote) {
      userDismissedModal = false;
      busy = true;
      preview();
      const orderCode = 100000000 + Math.floor(Math.random() * 900000000);
      const demoStatus: Status = {
        id: attempt.id,
        rail,
        status: "pending",
        amountMinor: quote.amountMinor,
        currency: quote.currency,
        presetCount: null,
        displayName: paymentPayload.displayName ?? null,
        note: paymentPayload.note ?? null,
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        paidAt: null,
      };
      const demoCheckout: Checkout = {
        status: demoStatus,
        checkoutUrl: null,
        qrCode: `DEMO-VIETQR-${orderCode}`,
        transferNote: String(orderCode),
      };
      const qr = demoCheckout.qrCode ? await toQrDataUrl(demoCheckout.qrCode) : null;
      statusSequence++;
      canRetryCreate = false;
      el("[data-pay-error]").textContent = "";
      checkout = demoCheckout;
      current = demoStatus;
      if (qr) el<HTMLImageElement>("[data-qr]").src = qr;
      showStatus(demoStatus);
      return;
    }

    userDismissedModal = false;
    busy = true;
    const requestedAttempt = attempt;
    const sequence = ++paymentSequence;
    canRetryCreate = true;
    preview();
    el("[data-retry-create]").hidden = true;
    el("[data-pay-error]").textContent = "Creating your checkout…";
    try {
      const result = await request<Checkout | Status>(base, "pay", {
        body: {
          id: attempt.id,
          receiptKey: attempt.key,
          ...paymentPayload,
          turnstileToken: payToken,
        },
      });
      if (
        sequence !== paymentSequence ||
        attempt !== requestedAttempt ||
        current?.status === "paid"
      )
        return;
      if ("checkoutUrl" in result) {
        const qr = result.qrCode ? await toQrDataUrl(result.qrCode) : null;
        if (
          sequence !== paymentSequence ||
          attempt !== requestedAttempt ||
          current?.status === "paid"
        )
          return;
        statusSequence++;
        canRetryCreate = false;
        el("[data-pay-error]").textContent = "";
        checkout = result;
        current = result.status;
        if (qr) el<HTMLImageElement>("[data-qr]").src = qr;
        showStatus(result.status);
        const destination = safeCheckout(result.checkoutUrl);
        if (rail === "polar" && destination) location.assign(destination);
      } else {
        statusSequence++;
        canRetryCreate = false;
        el("[data-pay-error]").textContent = "";
        showStatus(result);
      }
    } catch (error) {
      if (
        sequence !== paymentSequence ||
        attempt !== requestedAttempt ||
        current?.status === "paid"
      )
        return;
      payToken = "";
      if (error instanceof Error && error.message === "invalid_fields") {
        busy = false;
        canRetryCreate = false;
        try {
          if (!retry && attempt) sessionStorage.removeItem(`support-attempt:${attempt.id}`);
          sessionStorage.removeItem("support-attempt");
        } catch {
          /* Storage may be unavailable. */
        }
        attempt = null;
        previousReceipts();
        modal.classList.remove("is-receipt");
        el("[data-order]").hidden = false;
        el("[data-status-panel]").hidden = true;
        el(".b-go").hidden = false;
        pay.hidden = false;
        el("[data-pay-help]").hidden = false;
        el("[data-pay-error]").textContent =
          "Check the amount, name and note, then try again. Names and notes cannot contain links or angle brackets.";
        if (payWidget) turnstile()?.reset(payWidget);
        preview();
        syncAlerts();
        name.focus();
        return;
      }
      el(".b-go").hidden = false;
      pay.hidden = true;
      el("[data-pay-help]").hidden = true;
      if (payWidget) turnstile()?.reset(payWidget);
      el("[data-pay-error]").textContent =
        "Checkout could not be created. Recheck your receipt before starting another attempt.";
      await recheck();
    }
  }

  pay.addEventListener("click", () => void startPayment());
  el("[data-retry-create]").addEventListener("click", () => void startPayment(true));
  el("[data-recheck]").addEventListener("click", () => void recheck());

  el("[data-new]").addEventListener("click", () => resetOrder(true));

  el("[data-copy]").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(checkout?.transferNote || "");
      el("[data-status-extra]").textContent = "Bank note copied.";
    } catch {
      el("[data-status-extra]").textContent =
        "Could not copy. Please copy the bank note from the receipt.";
    }
  });

  el("[data-save]").addEventListener("click", () => {
    try {
      const link = document.createElement("a");
      link.href = el<HTMLImageElement>("[data-qr]").src;
      link.download = "payment-qr.png";
      link.click();
    } catch {
      el("[data-status-extra]").textContent = "Could not save the QR image.";
    }
  });

  function formatPaidDate(iso: string): string {
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return iso.slice(0, 10);
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(ms);
  }

  function renderTotals(totals: WallData["totals"]) {
    const primary = el("[data-total-amount]");
    const secondary = el("[data-total-secondary]");
    const countEl = el("[data-total-count]");
    const vnd = totals.byCurrency.VND || 0;
    const usd = totals.byCurrency.USD || 0;
    const months = subscriptionMonths(totals.byCurrency);

    primary.textContent = formatSubscriptionMonths(months);
    const parts: string[] = [];
    if (vnd > 0) parts.push(formatMoney(vnd, "VND"));
    if (usd > 0) parts.push(formatMoney(usd, "USD"));
    secondary.textContent = parts.length ? `$20 / month · ${parts.join(" + ")}` : "$20 / month";
    secondary.hidden = false;
    countEl.textContent = `${totals.count} ${totals.count === 1 ? "donation" : "donations"}`;
    pile.update(months, totals.count);
  }

  function renderWall(data: Partial<WallData>) {
    const totals: WallData["totals"] = {
      count: Number(data.totals?.count ?? 0),
      byCurrency: {
        VND: Number(data.totals?.byCurrency?.VND ?? 0),
        USD: Number(data.totals?.byCurrency?.USD ?? 0),
      },
    };
    const donations = Array.isArray(data.donations) ? data.donations : [];
    renderTotals(totals);

    const container = el("[data-history]");
    container.replaceChildren();
    if (!donations.length) {
      container.innerHTML =
        '<div class="b-empty"><div class="b-blank" aria-hidden="true"><p>NO DONATIONS</p><i></i><i></i><i class="s"></i></div><div><h3>No donations yet</h3><p>Verified donations appear here once confirmed.</p></div></div>';
    } else {
      const list = document.createElement("ul");
      list.className = "bmc-list";
      donations.forEach((item) => {
        const li = document.createElement("li");
        li.className = "bmc-item";

        const top = document.createElement("div");
        top.className = "bmc-item-top";

        const donor = document.createElement("span");
        donor.className = item.name ? "bmc-donor" : "bmc-donor bmc-anon";
        donor.textContent = item.name || "Anonymous";

        const amt = document.createElement("span");
        amt.className = "bmc-amount";
        amt.textContent = formatMoney(item.amountMinor, item.currency);

        top.append(donor, amt);
        li.append(top);

        if (item.note) {
          const noteEl = document.createElement("p");
          noteEl.className = "bmc-note";
          noteEl.textContent = item.note;
          li.append(noteEl);
        }

        const meta = document.createElement("p");
        meta.className = "bmc-item-meta";
        const railLabel = item.rail === "payos" ? "VietQR" : "Card";
        meta.textContent = `${railLabel} · ${formatPaidDate(item.paidAt)}`;
        li.append(meta);

        list.append(li);
      });
      container.append(list);
    }
    el("[data-wall-retry]").hidden = true;
  }

  async function wall() {
    if (mockMode) {
      renderWall(buildMockWall(demoDonations));
      return;
    }
    try {
      const data = await request<Partial<WallData>>(base, "wall");
      renderWall(data);
    } catch {
      el("[data-total-amount]").textContent = "—";
      el("[data-total-secondary]").textContent = "$20 / month";
      el("[data-total-secondary]").hidden = false;
      el("[data-total-count]").textContent = "Unavailable";
      pile.update(0, 0);
      el("[data-history]").textContent = "Donation history could not load right now.";
      el("[data-wall-retry]").hidden = false;
    }
  }

  el("[data-wall-retry]").addEventListener("click", () => void wall());

  if (enabled) {
    openDonateBtn.disabled = false;
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => {
      turnstileReady = true;
      ensureTurnstile();
    };
    script.onerror = () => {
      el("[data-pay-error]").textContent = "Verification is unavailable. Please try again later.";
    };
    document.head.append(script);
    void wall();
    void geo();
  } else if (mockMode) {
    openDonateBtn.disabled = false;
    geoPending = false;
    payToken = "demo-token";
    el("[data-history-meta]").textContent = "Sample history · Demo mode";
    void wall();
    preview();
  } else {
    geoPending = false;
    el("[data-total-amount]").textContent = "—";
    el("[data-total-secondary]").textContent = "$20 / month";
    el("[data-total-secondary]").hidden = false;
    el("[data-total-count]").textContent = "Unavailable";
    pile.update(0, 0);
    el("[data-history]").textContent = "Donation history is currently unavailable.";
    preview();
  }

  if (attempt && enabled && (!returnId || returnId === attempt.id)) {
    busy = true;
    const savedAttempt = attempt;
    void (async () => {
      if (checkoutId && hint === "success") {
        try {
          await request(base, `confirm/${savedAttempt.id}`, {
            attempt: savedAttempt,
            body: { checkoutId },
          });
        } catch {
          /* status remains authoritative */
        }
      }
      await recheck(false);
    })();
  } else if (root.dataset.returning === "true") {
    returningMissingReceipt = true;
    syncAlerts();
  }

  function schedulePoll() {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(
      async () => {
        if (
          enabled &&
          attempt &&
          !document.hidden &&
          (current ? ["pending", "creating"].includes(current.status) : busy && pollFailures > 0)
        )
          await recheck(false);
        schedulePoll();
      },
      Math.min(3000 * 2 ** pollFailures, 48000),
    );
  }

  document.addEventListener("visibilitychange", () => {
    if (
      !document.hidden &&
      enabled &&
      attempt &&
      (current ? ["pending", "creating"].includes(current.status) : busy && pollFailures > 0)
    ) {
      void recheck(false).finally(schedulePoll);
    }
  });

  schedulePoll();
  previousReceipts();
  syncAlerts();

  setInterval(() => {
    if (current?.expiresAt && current.status === "pending") {
      const seconds = Math.max(0, Math.ceil((Date.parse(current.expiresAt) - Date.now()) / 1000));
      if (seconds === 0) {
        showStatus({ ...current, status: "expired" }, false);
        return;
      }
      el("[data-receipt-detail]").textContent =
        `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} · NOTE ${checkout?.transferNote || "—"}`;
    }
  }, 1000);
}
