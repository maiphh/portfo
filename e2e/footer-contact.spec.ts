import { expect, test } from "@playwright/test";
import { overflowReport } from "./overflow";

for (const path of ["/404", "/buy-me-claude/return", "/"]) {
  for (const vp of [
    { width: 1440, height: 900 },
    { width: 1440, height: 1200 },
    { width: 390, height: 844 },
  ]) {
    test(`footer sticks to the bottom on ${path} at ${vp.width}x${vp.height}`, async ({ page }) => {
      await page.setViewportSize(vp);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(path);
      const metrics = await page.evaluate(() => {
        const footer = document.querySelector("footer");
        if (!footer) return null;
        const r = footer.getBoundingClientRect();
        const bottom = r.bottom + window.scrollY;
        const docBottom = Math.max(window.innerHeight, document.documentElement.scrollHeight);
        return { bottom, docBottom };
      });
      expect(metrics).not.toBeNull();
      if (!metrics) return;
      expect(Math.abs(metrics.docBottom - metrics.bottom)).toBeLessThanOrEqual(1);
    });
  }
}

test("footer directory groups collapse into an accordion on mobile and stay open on desktop", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const groups = page.locator("footer [data-foot-group]");
  const count = await groups.count();
  expect(count).toBe(5);

  if (isMobile) {
    for (let i = 0; i < count; i++) {
      await expect(groups.nth(i)).not.toHaveAttribute("open", "");
    }
    const first = groups.first();
    await first.locator("summary").click();
    await expect(first).toHaveAttribute("open", "");
    await first.locator("summary").click();
    await expect(first).not.toHaveAttribute("open", "");
  } else {
    for (let i = 0; i < count; i++) {
      await expect(groups.nth(i)).toHaveAttribute("open", "");
    }
  }
});

for (const width of [320, 390, 768, 1024, 1280, 1440]) {
  test(`footer and #contact have no overflow and keep text >= 12px at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");

    if (width < 768) {
      // Expand all mobile accordion groups so their links are audited as well.
      await page.evaluate(() => {
        for (const el of document.querySelectorAll<HTMLDetailsElement>("footer [data-foot-group]"))
          el.open = true;
      });
    }

    expect(await page.evaluate(overflowReport, "footer")).toEqual([]);
    expect(await page.evaluate(overflowReport, "#contact")).toEqual([]);
  });
}

for (const vp of [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
]) {
  test(`#contact .band fits within viewport height at ${vp.width}x${vp.height}`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "desktop viewport scaling check");
    await page.setViewportSize(vp);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.locator("#contact").scrollIntoViewIfNeeded();
    const box = await page.locator("#contact .band").boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    expect(box.height).toBeLessThanOrEqual(vp.height - 69);
  });
}
