import { expect, test } from "@playwright/test";
import sharp from "sharp";

const initialPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD ?? "";
const workerOrigin = process.env.WALL_ADMIN_WORKER_URL ?? "http://127.0.0.1:8877";

// Minimal MP4 with `ftypisom` header for browser upload & element verification.
const sampleMp4 = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
  0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31, 0x00, 0x00, 0x00, 0x08, 0x6d, 0x64, 0x61, 0x74,
]);

test("owner creates a share link and guest uploads photo, video, and note without verification", async ({
  browser,
  baseURL,
}) => {
  const ownerContext = await browser.newContext();
  const guestContext = await browser.newContext();
  const viewerContext = await browser.newContext();
  const admin = await ownerContext.newPage();
  const guest = await guestContext.newPage();
  const viewer = await viewerContext.newPage();

  // Owner signs in (handle either initial bootstrap password or already-rotated if run standalone)
  await admin.goto(`${baseURL}/login`);
  await admin.getByLabel("Password").fill(initialPassword);
  await admin.getByRole("button", { name: "Sign in" }).click();
  await expect(admin).toHaveURL(/\/admin\/wall$/);

  await admin.getByRole("link", { name: "Share links" }).click();
  await expect(admin).toHaveURL(/\/admin\/wall\/shares$/);
  await admin.locator("#share-label").fill("Trip collaborators");
  await admin.locator("#share-permission").selectOption("edit");
  await admin.getByRole("button", { name: "Create share link" }).click();
  await expect(admin.locator("#share-created")).toBeVisible();
  const shareUrl = await admin.locator("#share-created-url").inputValue();
  expect(shareUrl).toMatch(/\/wall\/share\/[A-Za-z0-9_-]{32,}$/);

  // Guest opens the share link and is prompted for their name
  await guest.goto(shareUrl);
  const nameDialog = guest.locator("#wall-share-name");
  await expect(nameDialog).toBeVisible();
  await guest.locator("#share-name-input").fill("Mina");
  await guest.getByRole("button", { name: "Continue" }).click();
  await expect(nameDialog).toBeHidden();
  await expect(guest.locator("#share-contributor-label")).toContainText("Mina");

  // Guest uploads a photo
  await guest.getByRole("button", { name: "+ Media" }).click();
  await guest.locator("#photo-title").fill("Shared sunset");
  await guest.locator("#photo-caption").fill("Uploaded via share link");
  await guest.locator("#photo-file").setInputFiles({
    name: "sunset.png",
    mimeType: "image/png",
    buffer: await sharp({
      create: { width: 32, height: 24, channels: 3, background: "#d6e8a4" },
    })
      .png()
      .toBuffer(),
  });
  await guest.locator("#wall-editor button[type=submit]").click();
  await expect(guest.locator("#wall-editor")).toBeHidden();
  await expect(
    guest.locator(".wall-item.photo").filter({ hasText: "Shared sunset" }),
  ).toBeVisible();

  // Guest uploads an MP4 video
  await guest.getByRole("button", { name: "+ Media" }).click();
  await guest.locator("#photo-title").fill("Shared clip");
  await guest.locator("#photo-caption").fill("Short video memory");
  await guest.locator("#photo-file").setInputFiles({
    name: "clip.mp4",
    mimeType: "video/mp4",
    buffer: sampleMp4,
  });
  await guest.locator("#wall-editor button[type=submit]").click();
  await expect(guest.locator("#wall-editor")).toBeHidden();
  await expect(guest.locator(".wall-item.video").filter({ hasText: "Shared clip" })).toBeVisible();

  // Guest adds a note and edits its position
  await guest.getByRole("button", { name: "+ Note" }).click();
  await guest.locator("#note-title").fill("Shared note");
  await guest.locator("#note-body").fill("No approval needed!");
  await guest.locator("#wall-editor button[type=submit]").click();
  await expect(guest.locator("#wall-editor")).toBeHidden();

  const noteCard = guest.locator(".wall-item.note").filter({ hasText: "Shared note" });
  await expect(noteCard).toBeVisible();
  await noteCard.getByRole("button", { name: "Edit Shared note" }).click();
  await guest.locator("#item-x").fill("440");
  await guest.locator("#item-y").fill("280");
  await guest.locator("#wall-editor button[type=submit]").click();
  await expect(guest.locator("#share-wall-status")).toContainText("Saved to wall");

  // Guest right-clicks canvas to open context menu, dismisses with Escape, then creates a folder
  await guest.locator("#wall-canvas").click({ button: "right", position: { x: 40, y: 40 } });
  const ctxMenu = guest.locator("#wall-context-menu");
  await expect(ctxMenu).toBeVisible();
  await guest.keyboard.press("Escape");
  await expect(ctxMenu).toBeHidden();

  await guest.locator("#wall-canvas").click({ button: "right", position: { x: 40, y: 40 } });
  await expect(ctxMenu).toBeVisible();
  await ctxMenu.getByRole("menuitem", { name: "New folder" }).click();
  await expect(ctxMenu).toBeHidden();
  await guest.locator("#folder-title").fill("Right click folder");
  await guest.getByRole("button", { name: "Create folder" }).click();
  await expect(guest.locator("#wall-editor")).toBeHidden();

  const rcFolder = guest.locator(".wall-item.folder").filter({ hasText: "Right click folder" });
  await expect(rcFolder).toBeVisible();
  await rcFolder.click({ button: "right" });
  await expect(ctxMenu).toBeVisible();
  await expect(ctxMenu.getByRole("menuitem", { name: "Edit" })).toBeVisible();
  await expect(ctxMenu.getByRole("menuitem", { name: "Delete" })).toBeVisible();
  await ctxMenu.getByRole("menuitem", { name: "Open folder" }).click();
  await expect(guest.locator("#wall-crumbs")).toContainText("Right click folder");
  await guest.locator("#wall-crumbs").getByRole("button", { name: "All memories" }).click();
  await expect(guest.locator("#wall-crumbs")).not.toContainText("Right click folder");

  // Public visitor immediately sees photo, video, and edited note without owner verification
  await viewer.goto(`${baseURL}/wall`);
  await expect(
    viewer.locator(".wall-item.photo").filter({ hasText: "Shared sunset" }),
  ).toBeVisible();
  const videoCard = viewer.locator(".wall-item.video").filter({ hasText: "Shared clip" });
  await expect(videoCard).toBeVisible();
  await expect(videoCard).toContainText("by Mina");
  await expect(viewer.locator(".wall-item.note").filter({ hasText: "Shared note" })).toHaveCSS(
    "left",
    "440px",
  );

  // Opening the video card renders a <video> pointing at the Worker video stream
  await videoCard.click();
  const videoEl = viewer.locator("#wall-detail video");
  await expect(videoEl).toBeVisible();
  const src = (await videoEl.getAttribute("src")) ?? "";
  expect(src).toMatch(new RegExp(`^${workerOrigin}/wall/media/[a-f0-9]{64}/video$`));
  const videoResponse = await viewer.request.get(src);
  expect(videoResponse.status()).toBe(200);
  expect(videoResponse.headers()["content-type"]).toBe("video/mp4");
  const rangeResponse = await viewer.request.get(src, { headers: { Range: "bytes=0-7" } });
  expect(rangeResponse.status()).toBe(206);
  await viewer.locator("#wall-detail .wall-close").click();
  await expect(viewer.locator("#wall-detail")).toBeHidden();

  // Owner revokes the share link -> guest loses access
  await admin.reload();
  await expect(admin.locator("#share-list")).toContainText("Mina");
  admin.once("dialog", (dialog) => void dialog.accept());
  await admin
    .locator(".owner-share-card")
    .filter({ hasText: "Trip collaborators" })
    .getByRole("button", { name: "Revoke" })
    .click();
  await expect(admin.locator("#share-feedback")).toContainText("revoked");

  await guest.goto(shareUrl);
  await expect(guest.getByRole("heading", { name: "Share link unavailable" })).toBeVisible();

  await Promise.all([ownerContext.close(), guestContext.close(), viewerContext.close()]);
});
