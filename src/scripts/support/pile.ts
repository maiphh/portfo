import { gsap } from "gsap";
import { pileTokenCount } from "~/lib/support/pricing";

const PROVIDERS = ["chatgpt", "claude", "grok", "deepseek"] as const;
type Provider = (typeof PROVIDERS)[number];

type TokenPos = {
  x: number;
  y: number;
  rot: number;
};

type SettledToken = {
  el: HTMLSpanElement;
  provider: Provider;
  pos: TokenPos;
};

function seededUnit(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function chipSizeForWidth(width: number): number {
  return width < 300 ? 30 : 34;
}

function computePositions(count: number, width: number, height: number): TokenPos[] {
  if (count <= 0 || width <= 0 || height <= 0) return [];
  const d = chipSizeForWidth(width);
  const r = d * 0.46;
  const padX = Math.ceil(d * 0.78);
  const minX = Math.min(width / 2, padX);
  const maxX = Math.max(width / 2, width - padX);
  const usableW = Math.max(1, maxX - minX);
  const floorY = Math.max(r + 6, height - r - 6);
  const minY = r + 4;
  const placed: TokenPos[] = [];

  const halfSpan = Math.min(0.46, 0.2 + count * 0.01) * usableW;
  const minDist = r * 2;
  const dropAt = (x: number): number => {
    let y = floorY;
    for (let pass = 0; pass < 2; pass++) {
      for (const prev of placed) {
        const dx = x - prev.x;
        if (Math.abs(dx) < minDist) {
          const stackY = prev.y - Math.sqrt(Math.max(0, minDist * minDist - dx * dx));
          if (stackY < y) y = stackY;
        }
      }
    }
    return Math.max(minY, Math.min(floorY, y));
  };

  for (let i = 0; i < count; i++) {
    let bestX = width / 2;
    let bestY = -Infinity;
    let bestScore = -Infinity;
    const candidates = 9;
    for (let c = 0; c < candidates; c++) {
      const t = c / (candidates - 1) - 0.5;
      const jitter = (seededUnit(i * 13 + c + 1) - 0.5) * 0.14;
      const cx = Math.max(minX, Math.min(maxX, width / 2 + (t * 2 + jitter) * halfSpan));
      const cy = dropAt(cx);
      // Prefer lower spots (larger y) with a gentle bias toward the center so it forms a mound.
      const centerBias = (1 - Math.abs(cx - width / 2) / Math.max(1, halfSpan)) * 4;
      const score = cy + centerBias;
      if (score > bestScore) {
        bestScore = score;
        bestX = cx;
        bestY = cy;
      }
    }
    const rot = Math.round((seededUnit(i + 101) - 0.5) * 44);
    placed.push({ x: bestX, y: bestY, rot });
  }
  return placed;
}

function makeChip(provider: Provider): HTMLSpanElement {
  const chip = document.createElement("span");
  chip.className = "bmc-token";
  chip.dataset.provider = provider;

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");

  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#tok-${provider}`);
  svg.append(use);
  chip.append(svg);
  return chip;
}

export function createTokenPile(container: HTMLElement) {
  const stageNode = container.querySelector<HTMLElement>("[data-pile-stage]");
  const emptyNode = container.querySelector<HTMLElement>("[data-pile-empty]");
  if (!stageNode || !emptyNode) {
    return { update: () => {}, destroy: () => {} };
  }
  const stage = stageNode;
  const emptyEl = emptyNode;

  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const settled: SettledToken[] = [];
  let targetCount = 0;
  let dropTimer: ReturnType<typeof setTimeout> | undefined;
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  let ambientNodes: HTMLSpanElement[] = [];

  function stageSize() {
    const rect = stage.getBoundingClientRect();
    return {
      width: rect.width || container.clientWidth || 320,
      height: rect.height || container.clientHeight || 148,
    };
  }

  function clearAmbient() {
    clearTimeout(dropTimer);
    dropTimer = undefined;
    for (const node of ambientNodes) {
      gsap.killTweensOf(node);
      node.remove();
    }
    ambientNodes = [];
  }

  function landingY(x: number, width: number, height: number): number {
    const d = chipSizeForWidth(width);
    const r = d * 0.46;
    const floorY = Math.max(r + 6, height - r - 6);
    let y = floorY;
    for (const item of settled) {
      const dx = x - item.pos.x;
      const minDist = r * 2;
      if (Math.abs(dx) < minDist) {
        const stackY = item.pos.y - Math.sqrt(Math.max(0, minDist * minDist - dx * dx));
        if (stackY < y) y = stackY;
      }
    }
    return Math.max(r + 4, Math.min(floorY, y));
  }

  function scheduleRandomDrop() {
    clearTimeout(dropTimer);
    if (reducedMotion() || document.hidden || settled.length === 0) return;
    dropTimer = setTimeout(
      () => {
        if (reducedMotion() || document.hidden || settled.length === 0) return;
        const { width, height } = stageSize();
        const d = chipSizeForWidth(width);
        const padX = Math.ceil(d * 0.78);
        const minX = Math.min(width / 2, padX);
        const maxX = Math.max(width / 2, width - padX);
        const x = minX + Math.random() * Math.max(1, maxX - minX);
        const y = landingY(x, width, height);
        const provider = PROVIDERS[Math.floor(Math.random() * PROVIDERS.length)] ?? "claude";
        const chip = makeChip(provider);
        ambientNodes.push(chip);
        stage.append(chip);

        const startRot = Math.round((Math.random() - 0.5) * 80);
        const endRot = Math.round((Math.random() - 0.5) * 32);
        const nearby = settled
          .filter((item) => Math.abs(item.pos.x - x) < d * 1.3)
          .slice(-2)
          .map((item) => item.el);

        const tl = gsap.timeline({
          onComplete: () => {
            ambientNodes = ambientNodes.filter((n) => n !== chip);
            chip.remove();
          },
        });
        tl.fromTo(
          chip,
          { x: x - d / 2, y: -d, rotation: startRot, scale: 0.9, opacity: 1 },
          {
            x: x - d / 2,
            y: y - d / 2,
            rotation: endRot,
            scale: 1,
            duration: 0.85,
            ease: "bounce.out",
          },
        );
        if (nearby.length) {
          tl.to(
            nearby,
            { y: "+=2", duration: 0.12, yoyo: true, repeat: 1, overwrite: "auto" },
            "-=0.45",
          );
        }
        tl.to(chip, { opacity: 0, scale: 0.7, duration: 0.35, delay: 0.85 });
        scheduleRandomDrop();
      },
      2100 + Math.random() * 2100,
    );
  }

  function layoutAll(animateFromIndex: number) {
    const { width, height } = stageSize();
    const d = chipSizeForWidth(width);
    const positions = computePositions(settled.length, width, height);
    const staticMode = reducedMotion();

    settled.forEach((item, index) => {
      const pos = positions[index] ?? { x: width / 2, y: height / 2, rot: 0 };
      item.pos = pos;
      const tx = pos.x - d / 2;
      const ty = pos.y - d / 2;
      if (index < animateFromIndex) {
        gsap.set(item.el, { x: tx, y: ty, rotation: pos.rot, scale: 1, opacity: 1 });
        return;
      }
      if (staticMode) {
        gsap.set(item.el, { x: tx, y: ty, rotation: pos.rot, scale: 1, opacity: 1 });
      } else {
        gsap.fromTo(
          item.el,
          { x: tx, y: -d, rotation: pos.rot - 28, scale: 0.85, opacity: 0.95 },
          {
            x: tx,
            y: ty,
            rotation: pos.rot,
            scale: 1,
            opacity: 1,
            duration: 0.72,
            delay: (index - animateFromIndex) * 0.032,
            ease: "bounce.out",
            overwrite: "auto",
          },
        );
      }
    });
  }

  function update(months: number, donationCount: number) {
    const nextCount = pileTokenCount(months, donationCount);
    targetCount = nextCount;
    emptyEl.hidden = nextCount > 0;

    if (nextCount === 0) {
      clearAmbient();
      for (const item of settled) {
        gsap.killTweensOf(item.el);
        item.el.remove();
      }
      settled.length = 0;
      return;
    }

    if (nextCount < settled.length) {
      while (settled.length > nextCount) {
        const removed = settled.pop();
        if (removed) {
          gsap.killTweensOf(removed.el);
          removed.el.remove();
        }
      }
      layoutAll(settled.length);
    } else if (nextCount > settled.length) {
      const prevLen = settled.length;
      for (let i = prevLen; i < nextCount; i++) {
        const provider =
          PROVIDERS[(i + Math.floor(i / PROVIDERS.length)) % PROVIDERS.length] ?? "claude";
        const el = makeChip(provider);
        stage.append(el);
        settled.push({ el, provider, pos: { x: 0, y: 0, rot: 0 } });
      }
      layoutAll(prevLen);
    }

    scheduleRandomDrop();
  }

  const onVisibility = () => {
    if (document.hidden) clearAmbient();
    else if (targetCount > 0) scheduleRandomDrop();
  };
  document.addEventListener("visibilitychange", onVisibility);

  const observer = new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (settled.length > 0) layoutAll(settled.length);
    }, 120);
  });
  observer.observe(container);

  return {
    update,
    destroy: () => {
      clearAmbient();
      clearTimeout(resizeTimer);
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
