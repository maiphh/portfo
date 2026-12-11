import { apiMessage, ownerRequest } from "~/lib/wall-admin/client";

interface Folder {
  id: string;
  kind: string;
  title: string;
  parent: string;
}

interface Draft {
  items: Folder[];
}

interface Contributor {
  name: string;
  firstSeenAt: number;
  lastSeenAt: number;
  uploads: number;
}

interface ShareRecord {
  id: string;
  label: string;
  permission: "edit" | "upload";
  folderId: string;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
  lastUsedAt: number | null;
  useCount: number;
  contributors: Contributor[];
}

interface CreatedShare extends ShareRecord {
  token: string;
}

const form = document.querySelector<HTMLFormElement>("#create-share-form");
const labelInput = document.querySelector<HTMLInputElement>("#share-label");
const permissionSelect = document.querySelector<HTMLSelectElement>("#share-permission");
const folderSelect = document.querySelector<HTMLSelectElement>("#share-folder");
const expirySelect = document.querySelector<HTMLSelectElement>("#share-expiry");
const submitButton = document.querySelector<HTMLButtonElement>("#create-share-submit");
const createStatus = document.querySelector<HTMLElement>("#create-share-status");
const createdBox = document.querySelector<HTMLElement>("#share-created");
const createdUrl = document.querySelector<HTMLInputElement>("#share-created-url");
const copyButton = document.querySelector<HTMLButtonElement>("#copy-share-url");
const copyStatus = document.querySelector<HTMLElement>("#copy-share-status");
const feedback = document.querySelector<HTMLElement>("#share-feedback");
const list = document.querySelector<HTMLElement>("#share-list");

if (
  form &&
  labelInput &&
  permissionSelect &&
  folderSelect &&
  expirySelect &&
  submitButton &&
  createStatus &&
  createdBox &&
  createdUrl &&
  copyButton &&
  copyStatus &&
  feedback &&
  list
) {
  let folderTitles = new Map<string, string>([["root", "All memories (entire wall)"]]);

  const el = <T extends keyof HTMLElementTagNameMap>(tag: T, text?: string, className?: string) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  };

  const formatUnix = (seconds: number) => new Date(seconds * 1000).toLocaleString();

  const populateFolders = (items: Folder[]) => {
    const previous = folderSelect.value || "root";
    const folders = new Map(
      items.filter((item) => item.kind === "folder").map((item) => [item.id, item]),
    );
    folderTitles = new Map([["root", "All memories (entire wall)"]]);
    folderSelect.replaceChildren(new Option("All memories (entire wall)", "root"));
    for (const folder of folders.values()) {
      const titles = [folder.title];
      const seen = new Set([folder.id]);
      for (
        let parent = folders.get(folder.parent);
        parent && !seen.has(parent.id);
        parent = folders.get(parent.parent)
      ) {
        titles.unshift(parent.title);
        seen.add(parent.id);
      }
      const pathLabel = titles.join(" / ");
      folderTitles.set(folder.id, pathLabel);
      folderSelect.add(new Option(pathLabel, folder.id));
    }
    if ([...folderSelect.options].some((option) => option.value === previous)) {
      folderSelect.value = previous;
    }
  };

  const shareStatus = (share: ShareRecord): "Active" | "Revoked" | "Expired" => {
    if (share.revokedAt !== null) return "Revoked";
    if (share.expiresAt !== null && share.expiresAt <= Math.floor(Date.now() / 1000)) {
      return "Expired";
    }
    return "Active";
  };

  const renderShare = (share: ShareRecord) => {
    const card = el("article", undefined, "owner-share-card");
    const status = shareStatus(share);

    const header = el("div", undefined, "owner-share-card-header");
    const heading = el("h4", share.label || "Untitled share link");
    const badge = el(
      "span",
      status,
      `owner-share-badge owner-share-badge--${status.toLowerCase()}`,
    );
    header.append(heading, badge);
    card.append(header);

    const meta = el("p", undefined, "owner-share-meta");
    const permissionText = share.permission === "edit" ? "Edit & upload" : "Upload only";
    const folderText = folderTitles.get(share.folderId) ?? `Folder ${share.folderId}`;
    const parts = [
      `Permission: ${permissionText}`,
      `Scope: ${folderText}`,
      `Created: ${formatUnix(share.createdAt)}`,
      share.expiresAt ? `Expires: ${formatUnix(share.expiresAt)}` : "Never expires",
      share.lastUsedAt ? `Last used: ${formatUnix(share.lastUsedAt)}` : "Not used yet",
      `Activity: ${share.useCount}`,
    ];
    meta.textContent = parts.join(" · ");
    card.append(meta);

    if (share.contributors.length) {
      const contributors = el("p", undefined, "owner-share-contributors");
      contributors.textContent = `Contributors: ${share.contributors
        .map((c) => `${c.name} (${c.uploads} upload${c.uploads === 1 ? "" : "s"})`)
        .join(", ")}`;
      card.append(contributors);
    }

    if (status === "Active") {
      const actions = el("div", undefined, "owner-share-card-actions");
      const revoke = el("button", "Revoke");
      revoke.type = "button";
      revoke.addEventListener("click", async () => {
        if (
          !confirm(
            `Revoke "${share.label || "Untitled share link"}"? Existing uploads stay on the wall.`,
          )
        ) {
          return;
        }
        revoke.disabled = true;
        feedback.textContent = "Revoking share link…";
        try {
          await ownerRequest(`/api/admin/wall/shares/${share.id}/revoke`, { method: "POST" });
          await load();
          feedback.textContent = "Share link revoked.";
        } catch (error) {
          feedback.textContent = apiMessage(error);
          revoke.disabled = false;
        }
      });
      actions.append(revoke);
      card.append(actions);
    }

    return card;
  };

  async function load() {
    if (!feedback || !list) return;
    feedback.textContent = "Loading share links…";
    try {
      const [sharesData, draftData] = await Promise.all([
        ownerRequest<{ shares: ShareRecord[] }>("/api/admin/wall/shares"),
        ownerRequest<Draft>("/api/admin/wall/draft"),
      ]);
      populateFolders(draftData.items);
      list.replaceChildren(...sharesData.shares.map(renderShare));
      feedback.textContent = sharesData.shares.length ? "" : "No share links yet.";
    } catch (error) {
      feedback.textContent = apiMessage(error);
    }
  }

  copyButton.addEventListener("click", async () => {
    const url = createdUrl.value;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      copyStatus.textContent = "Copied to clipboard.";
    } catch {
      createdUrl.focus();
      createdUrl.select();
      copyStatus.textContent = "Selected URL — press Ctrl/Cmd+C to copy.";
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitButton.disabled) return;
    submitButton.disabled = true;
    createStatus.textContent = "Creating share link…";
    copyStatus.textContent = "";
    try {
      const created = await ownerRequest<CreatedShare>("/api/admin/wall/shares", {
        method: "POST",
        json: {
          label: labelInput.value.trim(),
          permission: permissionSelect.value,
          folderId: folderSelect.value || "root",
          expiresInHours: expirySelect.value ? Number(expirySelect.value) : null,
        },
      });
      const url = `${location.origin}/wall/share/${created.token}`;
      createdUrl.value = url;
      createdBox.hidden = false;
      form.reset();
      createStatus.textContent = "Share link ready.";
      await load();
    } catch (error) {
      createStatus.textContent = apiMessage(error);
    } finally {
      submitButton.disabled = false;
    }
  });

  void load();
}
