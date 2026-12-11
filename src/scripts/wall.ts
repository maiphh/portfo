import { WORKER_URL, apiUrl } from "~/lib/api";
import { apiMessage, OwnerApiError, ownerRequest } from "~/lib/wall-admin/client";
import {
  formatDuration,
  isImageFile,
  isMediaFile,
  isVideoFile,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  MEDIA_ACCEPT,
  uploadVideoWithTicket,
} from "~/lib/wall-admin/media-client";

type Kind = "folder" | "photo" | "video" | "note";
type Item = {
  id: string;
  parent: string;
  kind: Kind;
  title: string;
  x: number;
  y: number;
  rotation?: number;
  src?: string;
  text?: string;
  description?: string;
  alt?: string;
  mediaId?: string;
  width?: number;
  height?: number;
  duration?: number;
  mimeType?: string;
  hasPoster?: boolean;
  addedBy?: string;
  shareId?: string;
};
const $ = <T extends HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing element: ${selector}`);
  return element;
};
const maybe = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
const canvas = $<HTMLDivElement>("#wall-canvas");
const world = $<HTMLDivElement>("#wall-world");
const tree = $("#wall-tree");
const crumbs = $("#wall-crumbs");
const detail = $<HTMLDialogElement>("#wall-detail");
const detailContent = $("#wall-detail-content");
const app = $("#wall-app");
const mode =
  (app.dataset.wallMode as "public" | "hosted" | "share" | undefined) ??
  (app.dataset.hosted === "true" ? "hosted" : "public");
const hosted = mode === "hosted";
const isShare = mode === "share";
const editable = hosted || isShare;
const hostedApi = "/api/admin/wall";
const shareId = app.dataset.shareId || "";
const sharePermission = (app.dataset.sharePermission as "edit" | "upload" | undefined) || "edit";
const shareFolder = app.dataset.shareFolder || "root";
const shareDialog = maybe<HTMLDialogElement>("#wall-share-name");
const shareToken = shareDialog?.dataset.shareToken || "";
const shareApiBase = shareToken ? `/api/wall/share/${encodeURIComponent(shareToken)}` : "";

const mediaUrl = (id: string, variant: "thumbnail" | "detail" | "poster" | "video") =>
  hosted ? `${hostedApi}/media/${id}/${variant}` : apiUrl(`/wall/media/${id}/${variant}`);
const index = $("#wall-index");
const indexToggle = $("#index-toggle");
const expandButton = $("#expand-all");
const actions = $("#wall-actions");
const fileTitle = (file: File) =>
  file.name
    .replace(/\.[^.]+$/, "")
    .trim()
    .slice(0, 100);
const mobileIndex = window.matchMedia("(max-width: 680px)");
const rootFolder = {
  id: "root",
  title: "All memories",
  description: "The main wall, with loose memories and folders to explore.",
};
type FolderView = { x: number; y: number; scale: number };
let items: Item[] = [];
type HostedDraft = {
  version: number;
  baseRevision: string | null;
  activeRevision: string | null;
  items: Item[];
};
type ShareWallResponse = {
  revision: string | null;
  items: Item[];
};
let serverDraft: Omit<HostedDraft, "items"> | undefined;
let hostedDirty = false;
let busy = false;
let stale = false;
let leaving = false;
let shareRevision: string | null = null;
let shareContributorName = "";
let shareStale = false;
let shareSaveChain: Promise<void> = Promise.resolve();
let current = "root",
  editing = false,
  scale = 1,
  offsetX = 0,
  offsetY = 0;
let expanded = false;
let folderView: FolderView | undefined;
let fitScale = 1;
let canvasWidth = canvas.clientWidth;
let canvasHeight = canvas.clientHeight;
let suppressClick = false;
const pointers = new Map<number, { x: number; y: number }>();
let gesture: {
  x: number;
  y: number;
  ox: number;
  oy: number;
  distance?: number;
  scale?: number;
  worldX?: number;
  worldY?: number;
} | null = null;
let drag: { id: string; x: number; y: number; ix: number; iy: number; moved: boolean } | null =
  null;
const escapeHTML = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );
function inSubtree(targetId: string, rootId: string) {
  if (rootId === "root" || targetId === rootId) return true;
  let node = items.find((item) => item.id === targetId);
  const seen = new Set<string>();
  while (node && !seen.has(node.id)) {
    if (node.parent === rootId) return true;
    seen.add(node.id);
    const parentId = node.parent;
    node = items.find((item) => item.id === parentId);
  }
  return false;
}
function canCreateInCurrentFolder() {
  if (hosted) return true;
  if (!isShare) return false;
  return editing && !shareStale && Boolean(shareContributorName) && inSubtree(current, shareFolder);
}
function canModifyItem(item: Item) {
  if (!editing || expanded) return false;
  if (hosted) return true;
  if (!isShare || shareStale || !shareContributorName) return false;
  if (shareFolder !== "root" && (item.id === shareFolder || !inSubtree(item.id, shareFolder))) {
    return false;
  }
  if (sharePermission === "upload" && item.shareId !== shareId) {
    return false;
  }
  return true;
}
function setShareStatus(message: string) {
  const statusEl = maybe("#share-wall-status");
  if (statusEl) statusEl.textContent = message;
  const reloadBtn = maybe<HTMLButtonElement>("#share-reload-wall");
  if (reloadBtn) reloadBtn.hidden = !shareStale;
}
function queueShareSave() {
  if (!isShare || !shareApiBase || !shareContributorName) return;
  setShareStatus("Saving changes…");
  const snapshot = structuredClone(items);
  shareSaveChain = shareSaveChain.then(async () => {
    try {
      const result = await ownerRequest<ShareWallResponse>(`${shareApiBase}/wall`, {
        method: "PUT",
        json: {
          contributorName: shareContributorName,
          baseRevision: shareRevision,
          items: snapshot,
        },
      });
      shareRevision = result.revision;
      shareStale = false;
      setShareStatus("Saved to wall.");
    } catch (error) {
      if (error instanceof OwnerApiError && error.status === 409) {
        shareStale = true;
        setShareStatus("Someone else updated the wall. Reload to continue.");
        syncControls();
      } else {
        setShareStatus(apiMessage(error));
      }
    }
  });
}
function save() {
  if (hosted) {
    hostedDirty = true;
    hostedControls("Unsaved changes.");
    return;
  }
  if (isShare) {
    queueShareSave();
  }
}
function transform() {
  world.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${scale})`;
  $("#zoom-level").textContent = `${Math.round(scale * 100)}%`;
}
function limitScale(next: number) {
  return Math.max(Math.min(0.3, fitScale), Math.min(2.2, next));
}
function zoom(next: number, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
  const newScale = limitScale(next);
  offsetX = x - ((x - offsetX) * newScale) / scale;
  offsetY = y - ((y - offsetY) * newScale) / scale;
  scale = newScale;
  transform();
}
function bounds(elements: HTMLElement[]) {
  if (!elements.length) return { left: 0, top: 0, width: 0, height: 0 };
  const left = Math.min(...elements.map((el) => el.offsetLeft));
  const top = Math.min(...elements.map((el) => el.offsetTop));
  const right = Math.max(...elements.map((el) => el.offsetLeft + el.offsetWidth));
  const bottom = Math.max(...elements.map((el) => el.offsetTop + el.offsetHeight));
  return { left, top, width: right - left, height: bottom - top };
}
function fit() {
  const area = bounds(Array.from(world.children, (element) => element as HTMLElement));
  canvasWidth = canvas.clientWidth;
  canvasHeight = canvas.clientHeight;
  if (!canvasWidth || !canvasHeight) return;
  const usableHeight = Math.max(1, canvasHeight - 52);
  const padding = expanded ? 70 : 100;
  fitScale = Math.min(
    1,
    canvasWidth / (area.width + padding),
    usableHeight / (area.height + padding),
  );
  scale = fitScale;
  offsetX = (canvasWidth - area.width * scale) / 2 - area.left * scale;
  offsetY = (usableHeight - area.height * scale) / 2 - area.top * scale;
  transform();
}
function setIndex(open: boolean) {
  app.dataset.indexOpen = String(open);
  index.hidden = !open;
  indexToggle.setAttribute("aria-expanded", String(open));
}
function syncControls() {
  expandButton.setAttribute("aria-pressed", String(expanded));
  expandButton.textContent = expanded ? "Collapse all" : "Expand all";
  actions.hidden = !editable || !editing || expanded || (isShare && !canCreateInCurrentFolder());
}
function setCurrentFolder(id: string) {
  app.dataset.currentFolder = id;
}
function path(id: string) {
  const result: Item[] = [];
  let node = items.find((i) => i.id === id);
  const seen = new Set<string>();
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    result.unshift(node);
    const parent = node.parent;
    node = items.find((i) => i.id === parent);
  }
  return result;
}
function enter(id: string, focusCanvas = false, updateHistory = true) {
  if (updateHistory) {
    const url = new URL(location.href);
    if (id === "root") url.searchParams.delete("folder");
    else url.searchParams.set("folder", id);
    history.pushState({ folder: id }, "", url);
  }
  current = id;
  setCurrentFolder(id);
  expanded = false;
  folderView = undefined;
  if (mobileIndex.matches) setIndex(false);
  render();
  fit();
  if (focusCanvas) canvas.focus({ preventScroll: true });
}
function toggleOverview() {
  if (!expanded) {
    folderView = {
      x: (canvas.clientWidth / 2 - offsetX) / scale,
      y: (canvas.clientHeight / 2 - offsetY) / scale,
      scale,
    };
  }
  expanded = !expanded;
  render();
  fit();
  if (!expanded && folderView) {
    scale = folderView.scale;
    offsetX = canvas.clientWidth / 2 - folderView.x * scale;
    offsetY = canvas.clientHeight / 2 - folderView.y * scale;
    folderView = undefined;
    transform();
  }
}
function folderChildren(id: string) {
  return items.filter((item) => item.parent === id);
}
function folderList() {
  const result: { id: string; title: string; depth: number }[] = [{ ...rootFolder, depth: 0 }];
  const seen = new Set([rootFolder.id]);
  function collect(id: string, depth: number) {
    for (const item of folderChildren(id)) {
      if (item.kind !== "folder" || seen.has(item.id)) continue;
      seen.add(item.id);
      result.push({ id: item.id, title: item.title, depth });
      collect(item.id, depth + 1);
    }
  }
  collect(rootFolder.id, 1);
  return result;
}
function renderCard(item: Item) {
  const { id, kind, x, y } = item;
  const label =
    item.title.trim() || (kind === "photo" ? "Photo" : kind === "video" ? "Video" : "Untitled");
  const title = escapeHTML(item.title);
  const safeLabel = escapeHTML(label);
  const move = canModifyItem(item)
    ? `<div class="item-actions"><button type="button" data-edit="${escapeHTML(id)}" aria-label="Edit ${safeLabel}">Edit</button><button type="button" data-move="${escapeHTML(id)}" aria-label="Move ${safeLabel} to another folder">Move</button><button type="button" data-delete="${escapeHTML(id)}" aria-label="Delete ${safeLabel}">×</button></div>`
    : "";
  const author = item.addedBy?.trim()
    ? `<span class="item-author">by ${escapeHTML(item.addedBy.trim())}</span>`
    : "";
  let content = "";
  if (kind === "photo") {
    content = `<img src="${escapeHTML((item.mediaId ? mediaUrl(item.mediaId, "thumbnail") : item.src) || "")}" alt="" loading="lazy" draggable="false"><div class="item-label">${item.title.trim() ? `<span>${title}</span>` : ""}${author}<span aria-hidden="true">↗</span></div>`;
  }
  if (kind === "video") {
    const durationLabel = formatDuration(item.duration);
    const thumb =
      item.hasPoster && item.mediaId
        ? `<img src="${escapeHTML(mediaUrl(item.mediaId, "poster"))}" alt="" loading="lazy" draggable="false">`
        : `<div class="video-placeholder" aria-hidden="true"><span>▶</span></div>`;
    content = `<div class="video-frame">${thumb}<span class="video-badge" aria-hidden="true">▶ ${escapeHTML(durationLabel || "VIDEO")}</span></div><div class="item-label">${item.title.trim() ? `<span>${title}</span>` : ""}${author}<span aria-hidden="true">↗</span></div>`;
  }
  if (kind === "note") {
    const noteMeta = item.addedBy?.trim()
      ? `${title} · by ${escapeHTML(item.addedBy.trim())}`
      : title;
    content = `<p>${escapeHTML(item.text || "")}</p><small>${noteMeta}</small>`;
  }
  if (kind === "folder") {
    content = `<div class="folder-tab"></div><div class="folder-face"><span aria-hidden="true">↗</span><strong>${title}</strong><small>${itemCount(folderChildren(id).length)}</small></div>`;
  }
  const action = kind === "folder" ? "Preview folder" : `View ${kind}`;
  return `<div class="wall-item ${kind}" role="button" tabindex="0" aria-label="${action}: ${safeLabel}" data-id="${escapeHTML(id)}" style="left:${x}px;top:${y}px;--rotation:${item.rotation || 0}deg">${move}${content}</div>`;
}
function itemCount(count: number) {
  return `${count} ${count === 1 ? "item" : "items"}`;
}
function folderDescription(folder: Pick<Item, "id" | "description">) {
  return folder.description;
}
function renderOverview() {
  const seen = new Set([rootFolder.id]);
  function renderContents(id: string, parents: string[]) {
    return folderChildren(id)
      .map((item) => {
        if (item.kind !== "folder") return renderCard(item);
        return seen.has(item.id) ? "" : renderZone(item, parents);
      })
      .join("");
  }
  function renderZone(folder: Item, parents: string[]): string {
    const { id, title } = folder;
    seen.add(id);
    const path = [...parents, title];
    const label = escapeHTML(path.join(" / "));
    const level = parents.length === 0 ? "top-level" : "nested";
    const description = folderDescription(folder);
    const children = renderContents(id, path);
    return `<section class="wall-zone wall-zone-${level}" aria-label="${label}" data-x="${folder.x}" data-y="${folder.y}">
      <div class="wall-zone-heading">
        <button type="button" data-preview-folder="${escapeHTML(id)}" aria-label="${label}" title="${label}">${escapeHTML(title)}</button>
        ${description ? `<p class="wall-zone-description">${escapeHTML(description)}</p>` : ""}
      </div>
      ${children || '<p class="wall-empty">This folder is empty.</p>'}
    </section>`;
  }

  world.innerHTML =
    renderContents(rootFolder.id, []) || '<p class="wall-empty">The wall is empty.</p>';
  layoutOverview(world);
}
function layoutOverview(container: HTMLElement): { width: number; height: number } {
  const gap = 28;
  const heading = container.querySelector<HTMLElement>(":scope > .wall-zone-heading");
  const padding = heading ? 32 : 0;
  if (heading) container.style.width = "350px";
  const contentTop = heading ? heading.offsetHeight + padding : 0;
  const cards = Array.from(container.querySelectorAll<HTMLElement>(":scope > .wall-item"));
  const occupied = cards.map((card) => {
    const item = items.find((candidate) => candidate.id === card.dataset.id);
    const angle = ((item?.rotation ?? 0) * Math.PI) / 180;
    const width =
      Math.abs(card.offsetWidth * Math.cos(angle)) + Math.abs(card.offsetHeight * Math.sin(angle));
    const height =
      Math.abs(card.offsetHeight * Math.cos(angle)) + Math.abs(card.offsetWidth * Math.sin(angle));
    return {
      x: card.offsetLeft + (card.offsetWidth - width) / 2,
      y: card.offsetTop + (card.offsetHeight - height) / 2,
      width,
      height,
    };
  });
  const zones = Array.from(container.querySelectorAll<HTMLElement>(":scope > .wall-zone"));
  for (const zone of zones) {
    const size = layoutOverview(zone);
    const anchor = { x: Number(zone.dataset.x), y: Number(zone.dataset.y) };
    // Candidate edges give the nearest non-overlapping placement without viewport-dependent packing.
    const xs = [
      anchor.x,
      ...occupied.flatMap((r) => [r.x - size.width - gap, r.x + r.width + gap]),
    ];
    const ys = [
      anchor.y,
      ...occupied.flatMap((r) => [r.y - size.height - gap, r.y + r.height + gap]),
    ];
    const candidates = xs.flatMap((x) => ys.map((y) => ({ x, y })));
    candidates.sort(
      (a, b) =>
        (a.x - anchor.x) ** 2 +
          (a.y - anchor.y) ** 2 -
          ((b.x - anchor.x) ** 2 + (b.y - anchor.y) ** 2) ||
        a.y - b.y ||
        a.x - b.x,
    );
    const position =
      candidates.find((p) =>
        occupied.every(
          (r) =>
            p.x + size.width + gap <= r.x ||
            r.x + r.width + gap <= p.x ||
            p.y + size.height + gap <= r.y ||
            r.y + r.height + gap <= p.y,
        ),
      ) ?? anchor;
    zone.style.left = `${position.x}px`;
    zone.style.top = `${position.y}px`;
    occupied.push({ ...position, ...size });
  }
  if (!heading) return { width: 0, height: 0 };
  const minX = Math.min(0, ...occupied.map((r) => r.x));
  const minY = Math.min(0, ...occupied.map((r) => r.y));
  const maxX = Math.max(0, ...occupied.map((r) => r.x + r.width));
  const maxY = Math.max(0, ...occupied.map((r) => r.y + r.height));
  for (const element of [...cards, ...zones]) {
    element.style.left = `${element.offsetLeft - minX + padding}px`;
    element.style.top = `${element.offsetTop - minY + contentTop}px`;
  }
  const empty = container.querySelector<HTMLElement>(":scope > .wall-empty");
  if (empty) empty.style.top = `${contentTop}px`;
  const width = Math.max(350, maxX - minX + padding * 2);
  const height = contentTop + Math.max(maxY - minY, empty?.offsetHeight ?? 0) + padding;
  container.style.width = `${width}px`;
  container.style.height = `${height}px`;
  return { width, height };
}
function render() {
  syncControls();
  const folders = folderList();
  tree.innerHTML = folders
    .map(({ id, title, depth }) => {
      const active = !expanded && current === id;
      return `<button type="button" data-preview-folder="${escapeHTML(id)}" ${active ? 'class="active" aria-current="location"' : ""} style="padding-left:${8 + Math.min(depth, 6) * 11}px"><span aria-hidden="true">${depth === 0 ? "⌂" : "▰"}</span> ${escapeHTML(title)}</button>`;
    })
    .join("");
  const breadcrumb = [rootFolder, ...path(current)];
  crumbs.innerHTML = expanded
    ? '<span aria-current="page">All folders</span>'
    : breadcrumb
        .map((folder, position) => {
          const label = escapeHTML(folder.title);
          return position === breadcrumb.length - 1
            ? `<span aria-current="page">${label}</span>`
            : `<button type="button" data-folder="${escapeHTML(folder.id)}">${label}</button><span aria-hidden="true">/</span>`;
        })
        .join("");
  if (expanded) {
    renderOverview();
  } else {
    const visible = folderChildren(current);
    world.innerHTML = visible.length
      ? visible.map(renderCard).join("")
      : '<p class="wall-empty">This folder is empty.</p>';
  }
  transform();
}
function showFolder(id: string, trigger: HTMLElement) {
  const folder =
    id === rootFolder.id
      ? rootFolder
      : items.find((item) => item.id === id && item.kind === "folder");
  if (!folder) return;
  const description = folderDescription(folder);
  const parentPath = [rootFolder, ...path(id).slice(0, -1)];
  const edit =
    "kind" in folder && canModifyItem(folder)
      ? '<button type="button" data-edit-folder>Edit details</button>'
      : "";
  detailContent.innerHTML = `<div class="wall-folder-preview">
    ${id === rootFolder.id ? "" : `<p class="wall-folder-path">${escapeHTML(parentPath.map((parent) => parent.title).join(" / "))}</p>`}
    <h2 id="wall-detail-title">${escapeHTML(folder.title)}</h2>
    <p>${escapeHTML(description || "No description yet.")}</p>
    <p class="wall-folder-path">${itemCount(folderChildren(id).length)}</p>
    <div class="wall-preview-actions">${edit}<button type="button" data-open-folder>Open folder</button></div>
  </div>`;
  detailContent.querySelector("[data-open-folder]")?.addEventListener("click", () => {
    detail.close();
    enter(id, true);
  });
  detailContent.querySelector("[data-edit-folder]")?.addEventListener("click", () => {
    if (!("kind" in folder)) return;
    detail.close();
    showFolderEditor(folder, description);
  });
  openDetail(trigger);
}
function openDetail(trigger: HTMLElement) {
  trigger.focus({ preventScroll: true });
  detail.showModal();
}
detail.addEventListener("close", () => {
  for (const video of detailContent.querySelectorAll("video")) {
    video.pause();
    video.removeAttribute("src");
    video.load();
  }
});
function openItem(id: string, trigger: HTMLElement) {
  const item = items.find((i) => i.id === id);
  if (!item) return;
  if (item.kind === "folder") {
    showFolder(id, trigger);
    return;
  }
  const detailTitle =
    item.title.trim() ||
    (item.kind === "photo" ? "Photo" : item.kind === "video" ? "Video" : "Untitled");
  const authorLine = item.addedBy?.trim()
    ? `<p class="wall-detail-author">Added by ${escapeHTML(item.addedBy.trim())}</p>`
    : "";
  let mediaMarkup = "";
  if (item.kind === "photo") {
    mediaMarkup = `<img src="${escapeHTML((item.mediaId ? mediaUrl(item.mediaId, "detail") : item.src) || "")}" alt="${escapeHTML(item.alt || detailTitle)}">`;
  } else if (item.kind === "video") {
    const src = (item.mediaId ? mediaUrl(item.mediaId, "video") : item.src) || "";
    const posterAttr =
      item.hasPoster && item.mediaId
        ? ` poster="${escapeHTML(mediaUrl(item.mediaId, "poster"))}"`
        : "";
    mediaMarkup = `<video controls playsinline preload="metadata" src="${escapeHTML(src)}"${posterAttr}></video>`;
  }
  detailContent.innerHTML = `${mediaMarkup}<h2 id="wall-detail-title">${escapeHTML(detailTitle)}</h2>${authorLine}<p>${escapeHTML(item.text || "")}</p>`;
  openDetail(trigger);
}
function moveItem(id: string) {
  const item = items.find((i) => i.id === id);
  if (!item || !canModifyItem(item)) return;
  const invalid = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    items.forEach((i) => {
      if (invalid.has(i.parent) && !invalid.has(i.id)) {
        invalid.add(i.id);
        changed = true;
      }
    });
  }
  const allOptions = [
    { id: "root", title: "All memories" },
    ...items
      .filter((i) => i.kind === "folder" && !invalid.has(i.id))
      .map((i) => ({
        id: i.id,
        title: path(i.id)
          .map((p) => p.title)
          .join(" / "),
      })),
  ];
  const options =
    isShare && shareFolder !== "root"
      ? allOptions.filter((option) => option.id !== "root" && inSubtree(option.id, shareFolder))
      : allOptions;
  showEditor(
    `Move ${item.title}`,
    `<label for="destination">Destination</label><select id="destination" name="destination">${options.map((o) => `<option value="${escapeHTML(o.id)}" ${o.id === item.parent ? "selected" : ""}>${escapeHTML(o.title)}</option>`).join("")}</select>${coordinates({ x: 100, y: 100 })}`,
    "Move",
    (data) => {
      item.parent = String(data.get("destination"));
      Object.assign(item, position(data) ?? { x: 100, y: 100 });
      save();
      render();
      canvas.focus({ preventScroll: true });
    },
  );
}
function previewFromButton(event: MouseEvent) {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-preview-folder]");
  if (button?.dataset.previewFolder) showFolder(button.dataset.previewFolder, button);
}
tree.addEventListener("click", previewFromButton);
world.addEventListener("click", previewFromButton);
crumbs.addEventListener("click", (e) => {
  const button = (e.target as HTMLElement).closest<HTMLElement>("[data-folder]");
  if (button?.dataset.folder) enter(button.dataset.folder, true);
});
world.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const edit = target.closest<HTMLElement>("[data-edit]");
  const remove = target.closest<HTMLElement>("[data-delete]");
  if (edit?.dataset.edit) {
    editItem(edit.dataset.edit);
    return;
  }
  if (remove?.dataset.delete) {
    deleteItem(remove.dataset.delete);
    return;
  }
  const move = target.closest<HTMLElement>("[data-move]");
  if (move) {
    e.stopPropagation();
    if (move.dataset.move) moveItem(move.dataset.move);
    return;
  }
  if (suppressClick) {
    suppressClick = false;
    return;
  }
  const item = target.closest<HTMLElement>("[data-id]");
  if (item?.dataset.id) openItem(item.dataset.id, item);
});
world.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    const item = (e.target as HTMLElement).closest<HTMLElement>("[data-id]");
    if (item && !(e.target as HTMLElement).closest(".item-actions")) {
      e.preventDefault();
      if (item.dataset.id) openItem(item.dataset.id, item);
    }
  }
});
canvas.addEventListener("pointerdown", (e) => {
  if ((e.target as HTMLElement).closest("button")) return;
  (e.target as HTMLElement).setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const item = (e.target as HTMLElement).closest<HTMLElement>("[data-id]");
  if (item && pointers.size === 1) {
    const data = items.find((i) => i.id === item.dataset.id);
    if (data && canModifyItem(data)) {
      drag = { id: data.id, x: e.clientX, y: e.clientY, ix: data.x, iy: data.y, moved: false };
      return;
    }
  }
  if (pointers.size === 1) gesture = { x: e.clientX, y: e.clientY, ox: offsetX, oy: offsetY };
  if (pointers.size === 2) {
    drag = null;
    const [a, b] = [...pointers.values()];
    if (!a || !b) return;
    const rect = canvas.getBoundingClientRect(),
      x = (a.x + b.x) / 2 - rect.left,
      y = (a.y + b.y) / 2 - rect.top;
    gesture = {
      x,
      y,
      ox: offsetX,
      oy: offsetY,
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      scale,
      worldX: (x - offsetX) / scale,
      worldY: (y - offsetY) / scale,
    };
  }
});
canvas.addEventListener("pointermove", (e) => {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (drag) {
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (drag.moved) {
      const dragId = drag.id;
      const item = items.find((i) => i.id === dragId);
      if (!item) return;
      item.x = Math.round(drag.ix + dx / scale);
      item.y = Math.round(drag.iy + dy / scale);
      const el = world.querySelector<HTMLElement>(`[data-id="${item.id}"]`);
      if (el) {
        el.style.left = `${item.x}px`;
        el.style.top = `${item.y}px`;
      }
    }
    return;
  }
  if (!gesture) return;
  if (
    pointers.size === 2 &&
    gesture.distance &&
    gesture.scale !== undefined &&
    gesture.worldX !== undefined &&
    gesture.worldY !== undefined
  ) {
    const [a, b] = [...pointers.values()];
    if (!a || !b) return;
    const rect = canvas.getBoundingClientRect(),
      x = (a.x + b.x) / 2 - rect.left,
      y = (a.y + b.y) / 2 - rect.top;
    scale = limitScale((gesture.scale * Math.hypot(a.x - b.x, a.y - b.y)) / gesture.distance);
    offsetX = x - gesture.worldX * scale;
    offsetY = y - gesture.worldY * scale;
    transform();
  } else if (pointers.size === 1 && !gesture.distance) {
    offsetX = gesture.ox + e.clientX - gesture.x;
    offsetY = gesture.oy + e.clientY - gesture.y;
    if (Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) > 4)
      canvas.classList.add("panning");
    transform();
  }
});
function endPointer(e: PointerEvent) {
  pointers.delete(e.pointerId);
  if (canvas.classList.contains("panning")) {
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 100);
  }
  if (drag) {
    if (drag.moved) {
      save();
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 100);
    }
    drag = null;
  }
  gesture = null;
  canvas.classList.remove("panning");
}
canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);
canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    zoom(scale * Math.exp(-e.deltaY * 0.001), e.clientX - rect.left, e.clientY - rect.top);
  },
  { passive: false },
);
canvas.addEventListener("keydown", (e) => {
  if (e.target !== canvas) return;
  const step = 50;
  if (e.key === "ArrowLeft") offsetX += step;
  else if (e.key === "ArrowRight") offsetX -= step;
  else if (e.key === "ArrowUp") offsetY += step;
  else if (e.key === "ArrowDown") offsetY -= step;
  else if (e.key === "+" || e.key === "=") zoom(scale * 1.2);
  else if (e.key === "-") zoom(scale / 1.2);
  else if (e.key === "0") fit();
  else return;
  e.preventDefault();
  transform();
});
$("#zoom-in").addEventListener("click", () => zoom(scale * 1.2));
$("#zoom-out").addEventListener("click", () => zoom(scale / 1.2));
$("#zoom-fit").addEventListener("click", fit);
indexToggle.addEventListener("click", () => setIndex(index.hasAttribute("hidden")));
mobileIndex.addEventListener("change", () => {
  setIndex(!mobileIndex.matches);
  if (expanded) {
    render();
    fit();
  }
});
expandButton.addEventListener("click", toggleOverview);
new ResizeObserver(() => {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  offsetX += (width - canvasWidth) / 2;
  offsetY += (height - canvasHeight) / 2;
  canvasWidth = width;
  canvasHeight = height;
  transform();
}).observe(canvas);
function defaultPosition(parent = current) {
  const count = items.filter((item) => item.parent === parent).length;
  return { x: (count % 4) * 200, y: Math.floor(count / 4) * 220 };
}
function makeItem(kind: Kind, title: string, extra: Partial<Item> = {}): Item {
  const parent = typeof extra.parent === "string" ? extra.parent : current;
  const fallback = defaultPosition(parent);
  return {
    id: `i${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
    parent,
    kind,
    title,
    x: fallback.x,
    y: fallback.y,
    ...extra,
  };
}
function createItem(kind: Kind, title: string, extra: Partial<Item> = {}) {
  const item = makeItem(kind, title, extra);
  items.push(item);
  return item;
}
function add(kind: Kind, title: string, extra: Partial<Item> = {}) {
  createItem(kind, title, extra);
  save();
  render();
}
function ensureFolder(parentId: string, title: string, existingList: Item[] = items) {
  const existing = existingList.find(
    (item) => item.parent === parentId && item.kind === "folder" && item.title === title,
  );
  if (existing) return { folder: existing, created: false };
  const folder = makeItem("folder", title, { parent: parentId, description: "" });
  if (existingList === items) items.push(folder);
  return { folder, created: true };
}
async function uploadMediaFile(file: File): Promise<Partial<Item> & { kind: "photo" | "video" }> {
  if (isImageFile(file)) {
    if (file.size > MAX_IMAGE_BYTES) {
      throw new OwnerApiError(413, { error: `${file.name} must be 4 MB or smaller.` });
    }
    const upload = new FormData();
    upload.set("photo", file);
    const endpoint = hosted ? `${hostedApi}/media` : `${shareApiBase}/media`;
    const image = await ownerRequest<Pick<Item, "mediaId" | "width" | "height">>(endpoint, {
      method: "POST",
      body: upload,
    });
    return { kind: "photo", ...image };
  }
  if (isVideoFile(file)) {
    if (file.size > MAX_VIDEO_BYTES) {
      throw new OwnerApiError(413, { error: `${file.name} must be 50 MB or smaller.` });
    }
    const ticketUrl = hosted ? `${hostedApi}/media/video-ticket` : `${shareApiBase}/video-ticket`;
    const video = await uploadVideoWithTicket(file, ticketUrl);
    return { kind: "video", ...video };
  }
  throw new OwnerApiError(422, {
    error: `${file.name} must be a JPEG, PNG, WebP image or MP4, WebM, MOV video.`,
  });
}
async function commitShareAdditions(newItems: Item[]) {
  if (!shareApiBase || !shareContributorName) {
    throw new OwnerApiError(401, { error: "Enter your name before adding to the wall." });
  }
  await shareSaveChain;
  setShareStatus("Publishing to wall…");
  const result = await ownerRequest<ShareWallResponse>(`${shareApiBase}/items`, {
    method: "POST",
    json: {
      contributorName: shareContributorName,
      newItems,
    },
  });
  shareRevision = result.revision;
  items = result.items;
  shareStale = false;
  setShareStatus("Added to wall.");
  render();
}
const editor = $<HTMLDialogElement>("#wall-editor");
function showEditor(
  title: string,
  fields: string,
  submit: string,
  onSubmit: (data: FormData, feedback: HTMLElement) => void | Promise<void>,
) {
  editor.innerHTML = `<form><h2 id="wall-editor-title">${escapeHTML(title)}</h2>${fields}<p role="status" data-editor-status hidden></p><div class="wall-editor-actions"><button type="button" data-cancel>Cancel</button><button type="submit">${submit}</button></div></form>`;
  const form = editor.querySelector("form");
  const feedback = editor.querySelector<HTMLElement>("[data-editor-status]");
  const cancel = editor.querySelector<HTMLButtonElement>("[data-cancel]");
  if (!form || !feedback || !cancel) return;
  cancel.addEventListener("click", () => editor.close());
  editor.oncancel = (event) => {
    if (cancel.disabled) event.preventDefault();
  };
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (cancel.disabled) return;
    const data = new FormData(form);
    const titleInput = form.querySelector<HTMLInputElement>(
      "#folder-title, #note-title, #item-title",
    );
    if (titleInput?.required && !String(data.get("title") ?? "").trim()) {
      feedback.textContent = "Enter a title.";
      feedback.hidden = false;
      return;
    }
    const controls = form.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement
    >("input, select, textarea, button");
    for (const control of controls) control.disabled = true;
    feedback.textContent = "Applying changes…";
    feedback.hidden = false;
    try {
      await onSubmit(data, feedback);
      editor.close();
    } catch (error) {
      feedback.textContent = apiMessage(error);
    } finally {
      for (const control of controls) control.disabled = false;
      if (!editor.open && editable) canvas.focus({ preventScroll: true });
    }
  });
  editor.showModal();
}
function coordinates(item?: Pick<Item, "x" | "y">) {
  if (!editable) return "";
  const x = item?.x ?? Math.round((canvas.clientWidth / 2 - offsetX) / scale - 90);
  const y = item?.y ?? Math.round((canvas.clientHeight / 2 - offsetY) / scale - 80);
  return `<div class="wall-coordinates">
    <label for="item-x">X position</label><input id="item-x" name="x" type="number" min="-1000000" max="1000000" step="any" value="${x}" required>
    <label for="item-y">Y position</label><input id="item-y" name="y" type="number" min="-1000000" max="1000000" step="any" value="${y}" required>
  </div>`;
}
function position(data: FormData) {
  return editable ? { x: Number(data.get("x")), y: Number(data.get("y")) } : undefined;
}
function showFolderEditor(folder?: Item, description = folder?.description ?? "") {
  showEditor(
    folder ? "Edit folder" : "New folder",
    `<label for="folder-title">Folder name</label><input id="folder-title" name="title" value="${escapeHTML(folder?.title ?? "")}" required maxlength="100"><label for="folder-description">Description</label><textarea id="folder-description" name="description" maxlength="500">${escapeHTML(description)}</textarea>${coordinates(folder)}`,
    folder ? "Save details" : "Create folder",
    async (data) => {
      const title = String(data.get("title")).trim();
      if (!title) return;
      const description = String(data.get("description")).trim();
      if (!folder) {
        if (isShare) {
          await commitShareAdditions([
            makeItem("folder", title, { description, ...position(data) }),
          ]);
          return;
        }
        add("folder", title, { description, ...position(data) });
        return;
      }
      Object.assign(folder, { title, description, ...position(data) });
      save();
      render();
      canvas.focus({ preventScroll: true });
    },
  );
}
function editItem(id: string) {
  const item = items.find((i) => i.id === id);
  if (!item || !canModifyItem(item)) return;
  if (item.kind === "folder") {
    showFolderEditor(item);
    return;
  }
  const isMedia = item.kind === "photo" || item.kind === "video";
  const isPhoto = item.kind === "photo";
  showEditor(
    item.kind === "video" ? "Edit video" : isPhoto ? "Edit photo" : "Edit note",
    `<label for="item-title">Title${isMedia ? " (optional)" : ""}</label><input id="item-title" name="title" ${isMedia ? "" : "required "}maxlength="100" value="${escapeHTML(item.title)}"><label for="item-text">${isMedia ? "Caption (optional)" : "Note"}</label><textarea id="item-text" name="text" ${isMedia ? "" : "required "}maxlength="5000">${escapeHTML(item.text || "")}</textarea>${isPhoto ? `<label for="item-alt">Image description (optional)</label><input id="item-alt" name="alt" maxlength="500" value="${escapeHTML(item.alt || "")}">` : ""}${coordinates(item)}`,
    "Save",
    (data) => {
      item.title = String(data.get("title")).trim();
      item.text = String(data.get("text")).trim();
      Object.assign(item, position(data));
      if (isPhoto) item.alt = String(data.get("alt")).trim();
      save();
      render();
      canvas.focus({ preventScroll: true });
    },
  );
}
function deleteItem(id: string) {
  const item = items.find((i) => i.id === id);
  if (!item || !canModifyItem(item)) return;
  const removed = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const child of items)
      if (removed.has(child.parent) && !removed.has(child.id)) {
        removed.add(child.id);
        changed = true;
      }
  }
  const count = removed.size - 1;
  showEditor(
    `Delete ${item.title || item.kind}?`,
    `<p>${count ? `This also deletes ${count} nested ${count === 1 ? "item" : "items"}.` : "This removes the item from the wall."}</p>`,
    "Delete",
    () => {
      items = items.filter((i) => !removed.has(i.id));
      save();
      render();
      canvas.focus({ preventScroll: true });
    },
  );
}
if (editable) {
  maybe("#add-folder")?.addEventListener("click", () => {
    if (!canCreateInCurrentFolder()) return;
    showFolderEditor();
  });
  maybe("#add-note")?.addEventListener("click", () => {
    if (!canCreateInCurrentFolder()) return;
    showEditor(
      "New note",
      `<label for="note-title">Title</label><input id="note-title" name="title" required maxlength="100"><label for="note-body">Note</label><textarea id="note-body" name="body" required maxlength="5000"></textarea>${coordinates()}`,
      "Create note",
      async (data) => {
        const title = String(data.get("title")).trim();
        const text = String(data.get("body")).trim();
        if (isShare) {
          await commitShareAdditions([makeItem("note", title, { text, ...position(data) })]);
          return;
        }
        add("note", title, { text, ...position(data) });
      },
    );
  });
  maybe("#add-photo")?.addEventListener("click", () => {
    if (!canCreateInCurrentFolder()) return;
    showEditor(
      "Add media",
      `<label for="photo-title">Title (optional, used when adding one item)</label><input id="photo-title" name="title" maxlength="100">
      <label for="photo-caption">Caption (optional)</label><textarea id="photo-caption" name="caption" maxlength="5000"></textarea>
      <label for="photo-alt">Image description (optional, photos only)</label><input id="photo-alt" name="alt" maxlength="500">
      <label for="photo-file">Photos or videos (JPEG, PNG, WebP up to 4 MB; MP4, WebM, MOV up to 50 MB)</label><input id="photo-file" name="file" type="file" accept="${MEDIA_ACCEPT}" multiple required>
      <p>Select one or many photos or videos. Empty titles use each file name.</p>
      ${coordinates()}`,
      "Upload media",
      async (data, feedback) => {
        const files = [...data.getAll("file")].filter(
          (value): value is File => value instanceof File && !!value.size,
        );
        if (!files.length)
          throw new OwnerApiError(422, {
            error: "Choose at least one photo or video.",
          });
        if (files.length > 100)
          throw new OwnerApiError(422, { error: "Add up to 100 media files at a time." });
        for (const file of files) {
          if (!isMediaFile(file)) {
            throw new OwnerApiError(422, {
              error: `${file.name} must be a JPEG, PNG, WebP image or MP4, WebM, MOV video.`,
            });
          }
          if (isImageFile(file) && file.size > MAX_IMAGE_BYTES) {
            throw new OwnerApiError(413, { error: `${file.name} must be 4 MB or smaller.` });
          }
          if (isVideoFile(file) && file.size > MAX_VIDEO_BYTES) {
            throw new OwnerApiError(413, { error: `${file.name} must be 50 MB or smaller.` });
          }
        }
        const sharedTitle = String(data.get("title")).trim();
        const caption = String(data.get("caption")).trim();
        const alt = String(data.get("alt")).trim();
        const origin = position(data) ?? defaultPosition();
        const created: Item[] = [];
        for (const [index, file] of files.entries()) {
          if (feedback) feedback.textContent = `Uploading ${index + 1} of ${files.length}…`;
          const uploaded = await uploadMediaFile(file);
          const item = makeItem(
            uploaded.kind,
            files.length === 1 ? sharedTitle || fileTitle(file) : fileTitle(file),
            {
              ...uploaded,
              parent: current,
              x: origin.x + (index % 4) * 200,
              y: origin.y + Math.floor(index / 4) * 220,
              text: caption,
              ...(uploaded.kind === "photo" ? { alt } : {}),
            },
          );
          created.push(item);
        }
        if (!created.length) throw new OwnerApiError(422, { error: "No media was added." });
        if (isShare) {
          await commitShareAdditions(created);
          return;
        }
        items.push(...created);
        save();
        render();
      },
    );
  });
  maybe("#add-folder-upload")?.addEventListener("click", () => {
    if (!canCreateInCurrentFolder()) return;
    showEditor(
      "Upload folder",
      `<label for="folder-upload">Choose a folder</label><input id="folder-upload" name="file" type="file" accept="${MEDIA_ACCEPT}" webkitdirectory multiple required>
      <p>Creates folders from the selected directory tree and adds photos (up to 4 MB) and videos (up to 50 MB), 100 files max. Titles come from file names.</p>`,
      "Upload folder",
      async (data, feedback) => {
        const files = [...data.getAll("file")].filter(
          (value): value is File => value instanceof File && !!value.size && isMediaFile(value),
        );
        if (!files.length)
          throw new OwnerApiError(422, {
            error: "That folder has no supported photos or videos.",
          });
        if (files.length > 100)
          throw new OwnerApiError(422, {
            error: "Upload up to 100 files from a folder at a time.",
          });
        const working = isShare ? [...items] : items;
        const folderIds = new Map<string, string>();
        const counts = new Map<string, number>();
        const shareAdditions: Item[] = [];
        let added = 0;
        for (const [index, file] of files.entries()) {
          if (
            (isImageFile(file) && file.size > MAX_IMAGE_BYTES) ||
            (isVideoFile(file) && file.size > MAX_VIDEO_BYTES)
          )
            continue;
          if (feedback) feedback.textContent = `Uploading ${index + 1} of ${files.length}…`;
          const parts = file.webkitRelativePath.split("/").filter(Boolean);
          const directories = parts.slice(0, -1);
          let folderPath = "";
          let parentId = current;
          for (const segment of directories) {
            folderPath = folderPath ? `${folderPath}/${segment}` : segment;
            let folderId = folderIds.get(folderPath);
            if (!folderId) {
              const { folder, created } = ensureFolder(parentId, segment.slice(0, 100), working);
              folderId = folder.id;
              folderIds.set(folderPath, folderId);
              if (created) {
                if (isShare) {
                  working.push(folder);
                  shareAdditions.push(folder);
                }
              }
            }
            parentId = folderId;
          }
          const uploaded = await uploadMediaFile(file);
          const slot = counts.get(parentId) ?? 0;
          counts.set(parentId, slot + 1);
          const item = makeItem(uploaded.kind, fileTitle(file), {
            ...uploaded,
            parent: parentId,
            x: (slot % 4) * 200,
            y: Math.floor(slot / 4) * 220,
            text: "",
            ...(uploaded.kind === "photo" ? { alt: "" } : {}),
          });
          if (isShare) {
            working.push(item);
            shareAdditions.push(item);
          } else {
            items.push(item);
          }
          added += 1;
        }
        if (!added)
          throw new OwnerApiError(422, {
            error: "No supported files within size limits could be uploaded from that folder.",
          });
        if (isShare) {
          for (let i = 0; i < shareAdditions.length; i += 120) {
            await commitShareAdditions(shareAdditions.slice(i, i + 120));
          }
          return;
        }
        save();
        render();
      },
    );
  });
}
const state = $("#wall-state");
function showState(message: string) {
  state.hidden = !message;
  state.textContent = message;
}
function openLinkedFolder(defaultFolder = "root") {
  const param = new URL(location.href).searchParams.get("folder");
  const id = param || defaultFolder;
  if (id !== "root" && !items.some((item) => item.id === id && item.kind === "folder")) {
    showState("This folder is unavailable. Showing the main wall.");
    enter("root", false, false);
    return;
  }
  enter(id, false, false);
}
window.addEventListener("popstate", () => openLinkedFolder(isShare ? shareFolder : "root"));
async function initialize() {
  setIndex(!mobileIndex.matches);
  if (!WORKER_URL) {
    items = [];
    showState(
      import.meta.env.DEV
        ? "Set PUBLIC_WORKER_URL to load the published wall."
        : "The wall is not configured yet.",
    );
    render();
    return;
  }
  showState("Loading the wall…");
  try {
    const response = await fetch(apiUrl("/wall"));
    if (!response.ok) throw new Error(`Wall returned ${response.status}`);
    const data: { revision: string | null; items: Item[] } = await response.json();
    if (!Array.isArray(data.items)) throw new Error("Invalid wall response");
    items = data.items;
    showState(data.revision ? "" : "The wall is empty.");
  } catch {
    items = [];
    state.innerHTML =
      'Unable to load the wall. <button type="button" id="wall-retry">Try again</button>';
    state.hidden = false;
    $("#wall-retry").addEventListener("click", () => void initialize());
    render();
    return;
  }
  openLinkedFolder();
  document.fonts.ready.then(fit);
}

async function initializeShare() {
  setIndex(!mobileIndex.matches);
  const nameKey = `wall-share-name:${shareId}`;
  const contributorLabel = maybe("#share-contributor-label");
  const changeNameBtn = maybe<HTMLButtonElement>("#share-change-name");
  const reloadBtn = maybe<HTMLButtonElement>("#share-reload-wall");
  const nameForm = shareDialog?.querySelector("form");
  const nameInput = maybe<HTMLInputElement>("#share-name-input");
  const nameStatus = maybe("#share-name-status");
  const nameCancel = maybe<HTMLButtonElement>("#share-name-cancel");

  const applyContributorName = (name: string) => {
    shareContributorName = name;
    editing = Boolean(name);
    if (contributorLabel) {
      contributorLabel.textContent = name ? `Signed in as ${name}` : "Not signed in";
    }
    try {
      if (name) localStorage.setItem(nameKey, name);
    } catch {
      // Ignore storage failures.
    }
  };

  let storedName = "";
  try {
    storedName = (localStorage.getItem(nameKey) ?? "").trim();
  } catch {
    // Ignore storage failures.
  }
  applyContributorName(storedName);

  const openNameModal = (allowCancel: boolean) => {
    if (!shareDialog || !nameInput || !nameCancel || !nameStatus) return;
    nameInput.value = shareContributorName;
    nameStatus.textContent = "";
    nameCancel.hidden = !allowCancel;
    shareDialog.oncancel = (event) => {
      if (!allowCancel) event.preventDefault();
    };
    if (!shareDialog.open) shareDialog.showModal();
    nameInput.focus();
  };

  nameCancel?.addEventListener("click", () => shareDialog?.close());
  changeNameBtn?.addEventListener("click", () => openNameModal(Boolean(shareContributorName)));
  nameForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!nameInput || !nameStatus || !shareDialog) return;
    const nextName = nameInput.value.trim();
    if (!nextName || nextName.length > 100) {
      nameStatus.textContent = "Enter your name (up to 100 characters).";
      return;
    }
    applyContributorName(nextName);
    shareDialog.close();
    render();
  });

  const loadShareWall = async () => {
    setShareStatus("Loading shared wall…");
    try {
      const data = await ownerRequest<ShareWallResponse>(`${shareApiBase}/wall`);
      shareRevision = data.revision;
      items = Array.isArray(data.items) ? data.items : [];
      shareStale = false;
      setShareStatus(
        shareContributorName ? "Ready to upload and edit." : "Enter your name to contribute.",
      );
      openLinkedFolder(shareFolder);
      document.fonts.ready.then(fit);
    } catch (error) {
      setShareStatus(apiMessage(error));
    }
  };

  reloadBtn?.addEventListener("click", () => void loadShareWall());
  await loadShareWall();
  if (!shareContributorName) openNameModal(false);
}

function hostedControls(message: string) {
  if (!hosted) return;
  $("#hosted-wall-status").textContent = message;
  $<HTMLButtonElement>("#save-hosted-wall").disabled =
    busy || !serverDraft || !hostedDirty || stale;
  $<HTMLButtonElement>("#preview-hosted-wall").disabled = busy || !serverDraft;
  $<HTMLButtonElement>("#publish-hosted-wall").disabled =
    busy || !serverDraft || stale || serverDraft.activeRevision !== serverDraft.baseRevision;
  const reload = $<HTMLButtonElement>("#reload-hosted-wall");
  reload.disabled = busy;
  reload.hidden = !stale && !!serverDraft;
  const reset = $<HTMLButtonElement>("#reset-hosted-wall");
  reset.disabled = busy || stale;
  reset.hidden = !serverDraft || serverDraft.activeRevision === serverDraft.baseRevision;
  app.inert = busy || !serverDraft;
}

function replaceHosted(draft: HostedDraft) {
  const { items: snapshot, ...versions } = draft;
  items = snapshot;
  serverDraft = versions;
  hostedDirty = false;
  stale = false;
  setIndex(!mobileIndex.matches);
  openLinkedFolder();
}

function readyMessage() {
  if (serverDraft && serverDraft.activeRevision !== serverDraft.baseRevision)
    return "The live wall changed outside this editor. Start from the live wall to publish again.";
  return "Draft ready.";
}

async function loadHosted() {
  replaceHosted(await ownerRequest<HostedDraft>(`${hostedApi}/draft`));
  document.fonts.ready.then(fit);
  return readyMessage();
}

async function saveHosted() {
  if (!serverDraft || !hostedDirty) return;
  const { version, baseRevision, activeRevision } = await ownerRequest<HostedDraft>(
    `${hostedApi}/draft`,
    {
      method: "PUT",
      json: { version: serverDraft.version, items },
    },
  );
  serverDraft = { version, baseRevision, activeRevision };
  hostedDirty = false;
}

async function hostedOperation(progress: string, operation: () => Promise<string>) {
  if (busy) return;
  busy = true;
  hostedControls(progress);
  let message: string;
  try {
    message = await operation();
  } catch (error) {
    message = apiMessage(error);
    if (error instanceof OwnerApiError && error.status === 409) {
      const { version, activeRevision, baseRevision } = error.data;
      if (
        serverDraft &&
        version === serverDraft.version &&
        baseRevision === serverDraft.baseRevision &&
        (activeRevision === null || typeof activeRevision === "string")
      ) {
        serverDraft.activeRevision = activeRevision;
      } else stale = true;
    }
  } finally {
    busy = false;
  }
  hostedControls(message);
}

if (hosted) {
  editing = true;
  $("#save-hosted-wall").addEventListener(
    "click",
    () =>
      void hostedOperation("Saving draft…", async () => {
        await saveHosted();
        return serverDraft?.activeRevision !== serverDraft?.baseRevision
          ? readyMessage()
          : "Draft saved.";
      }),
  );
  $("#preview-hosted-wall").addEventListener("click", () => {
    editing = !editing;
    if (editing && expanded) toggleOverview();
    else render();
    $("#preview-hosted-wall").setAttribute("aria-pressed", String(!editing));
    hostedControls(
      editing
        ? hostedDirty
          ? "Unsaved changes."
          : readyMessage()
        : "Previewing your current draft.",
    );
  });
  $("#publish-hosted-wall").addEventListener(
    "click",
    () =>
      void hostedOperation("Publishing draft…", async () => {
        await saveHosted();
        if (!serverDraft) return "Load the draft again.";
        if (serverDraft.baseRevision !== serverDraft.activeRevision) return readyMessage();
        const { version, revision } = await ownerRequest<{ version: number; revision: string }>(
          `${hostedApi}/publish`,
          {
            method: "POST",
            json: { version: serverDraft.version, baseRevision: serverDraft.baseRevision },
          },
        );
        serverDraft = { version, baseRevision: revision, activeRevision: revision };
        return "Published to the public wall.";
      }),
  );
  $("#reload-hosted-wall").addEventListener("click", () => {
    if (hostedDirty && !confirm("Discard your unsaved changes and reload the server draft?"))
      return;
    void hostedOperation("Reloading draft…", loadHosted);
  });
  $("#reset-hosted-wall").addEventListener("click", () => {
    if (!confirm("Replace the hosted draft and any unsaved changes with the live wall?")) return;
    void hostedOperation("Starting from the live wall…", async () => {
      replaceHosted(
        await ownerRequest<HostedDraft>(`${hostedApi}/reset`, {
          method: "POST",
          json: serverDraft,
        }),
      );
      return "Draft reset to the live wall.";
    });
  });
  window.addEventListener("beforeunload", (event) => {
    if (hostedDirty && !leaving) {
      event.preventDefault();
    }
  });
  document.addEventListener("owner-sign-out", (event) => {
    if (
      hostedDirty &&
      !confirm("Sign out with unsaved changes? Cancel to return and save your draft.")
    ) {
      event.preventDefault();
      return;
    }
  });
  document.addEventListener("owner-signed-out", () => {
    leaving = true;
  });
}
if (hosted) void hostedOperation("Loading draft…", loadHosted);
else if (isShare) void initializeShare();
else void initialize();
