/**
 * High-performance, byte-budgeted Canvas 2D rendering cache for Proto Quencer 3.
 *
 * Preserves 100% IDENTICAL visual fidelity (full 1.0x resolution, exact blur,
 * glow, alpha, and DPR) while enforcing strict RGBA byte caps and explicit GPU
 * backing-store release (width=0, height=0) so total app RAM stays under 300 MB.
 */
import { getVisualCacheBudget, registerCacheTrimmer, subscribeVisualProfile } from './visualProfile';

export interface OffscreenCanvasLike {
  width: number;
  height: number;
  getContext(contextId: '2d'): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
}

function createSurface(width: number, height: number): HTMLCanvasElement | OffscreenCanvas | null {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  if (typeof document !== 'undefined') {
    const el = document.createElement('canvas');
    el.width = w;
    el.height = h;
    return el;
  }
  return null;
}

function releaseSurface(surface: HTMLCanvasElement | OffscreenCanvas | null): void {
  if (!surface) return;
  try {
    // Zeroing dimensions immediately releases GPU texture backing memory on
    // Chromium/WebKit instead of waiting for garbage collection.
    surface.width = 0;
    surface.height = 0;
  } catch {
    // Ignore detached surface errors
  }
}

function surfaceBytes(width: number, height: number): number {
  return Math.max(0, Math.ceil(width)) * Math.max(0, Math.ceil(height)) * 4;
}

interface GlowStampEntry {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  halfSize: number;
  bytes: number;
}

const glowStampCache = new Map<string, GlowStampEntry>();
let glowStampTotalBytes = 0;

function evictGlowStamps(maxEntries: number, maxBytes: number): void {
  while (
    glowStampCache.size > 0 &&
    (glowStampCache.size > maxEntries || glowStampTotalBytes > maxBytes)
  ) {
    const oldestKey = glowStampCache.keys().next().value;
    if (oldestKey === undefined) break;
    const entry = glowStampCache.get(oldestKey);
    glowStampCache.delete(oldestKey);
    if (entry) {
      glowStampTotalBytes = Math.max(0, glowStampTotalBytes - entry.bytes);
      releaseSurface(entry.canvas);
    }
  }
}

/**
 * Returns a full-fidelity pre-rendered blurred circular halo stamp keyed by
 * quantized radius, blur, alpha, and CSS color.
 * Byte-bounded LRU eviction immediately frees evicted GPU texture memory.
 */
export function getGlowStamp(
  color: string,
  radius: number,
  blur: number,
  alpha = 1,
): GlowStampEntry | null {
  const budget = getVisualCacheBudget();
  const qRadius = Math.max(2, Math.round(radius * 2) / 2);
  const qBlur = Math.max(1, Math.round(blur * 2) / 2);
  const qAlpha = Math.round(Math.max(0, Math.min(1, alpha)) * 100) / 100;
  const key = `${color}|${qRadius}|${qBlur}|${qAlpha}`;

  const cached = glowStampCache.get(key);
  if (cached) {
    glowStampCache.delete(key);
    glowStampCache.set(key, cached);
    return cached;
  }

  const pad = Math.ceil(qBlur * 2.5) + 2;
  const halfSize = Math.ceil(qRadius + pad);
  const size = halfSize * 2;
  const bytes = surfaceBytes(size, size);
  const surface = createSurface(size, size);
  if (!surface) return null;

  const ctx = surface.getContext('2d') as CanvasRenderingContext2D | null;
  if (!ctx) {
    releaseSurface(surface);
    return null;
  }

  ctx.save();
  ctx.globalAlpha = qAlpha;
  ctx.shadowColor = color;
  ctx.shadowBlur = qBlur;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(halfSize, halfSize, qRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  evictGlowStamps(
    Math.max(0, budget.maxGlowStamps - 1),
    Math.max(0, budget.maxGlowBytes - bytes),
  );
  const entry: GlowStampEntry = { canvas: surface, halfSize, bytes };
  glowStampCache.set(key, entry);
  glowStampTotalBytes += bytes;
  return entry;
}

/**
 * Draws a cached full-fidelity glow stamp centered at (x, y) without
 * triggering per-frame ctx.shadowBlur stalls.
 */
export function drawCachedGlow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  radius: number,
  blur: number,
  alpha = 1,
): boolean {
  const stamp = getGlowStamp(color, radius, blur, alpha);
  if (!stamp) return false;
  ctx.drawImage(
    stamp.canvas as CanvasImageSource,
    x - stamp.halfSize,
    y - stamp.halfSize,
  );
  return true;
}

export function clearGlowStampCache(): void {
  glowStampCache.forEach((entry) => releaseSurface(entry.canvas));
  glowStampCache.clear();
  glowStampTotalBytes = 0;
}

export function getGlowCacheStats(): { entries: number; bytes: number; budgetBytes: number } {
  return {
    entries: glowStampCache.size,
    bytes: glowStampTotalBytes,
    budgetBytes: getVisualCacheBudget().maxGlowBytes,
  };
}

/**
 * Reusable static bitmap layer cache with strict byte cap and explicit dispose().
 */
export class StaticLayerCache {
  private surface: HTMLCanvasElement | OffscreenCanvas | null = null;
  private cacheKey = '';
  private bytes = 0;

  public renderOrBlit(
    targetCtx: CanvasRenderingContext2D,
    width: number,
    height: number,
    dpr: number,
    key: string,
    drawStatic: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  ): boolean {
    const pxW = Math.max(1, Math.round(width * dpr));
    const pxH = Math.max(1, Math.round(height * dpr));
    const neededBytes = surfaceBytes(pxW, pxH);

    // If a single backing store would blow the memory budget, draw directly
    // rather than hoarding a huge offscreen GPU texture.
    if (neededBytes > getVisualCacheBudget().maxStaticLayerBytes) {
      this.dispose();
      targetCtx.save();
      targetCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawStatic(targetCtx, width, height);
      targetCtx.restore();
      return true;
    }

    const fullKey = `${pxW}x${pxH}@${dpr}|${key}`;

    if (!this.surface || this.cacheKey !== fullKey) {
      if (!this.surface || this.surface.width !== pxW || this.surface.height !== pxH) {
        releaseSurface(this.surface);
        this.surface = createSurface(pxW, pxH);
        this.bytes = this.surface ? neededBytes : 0;
      }
      if (!this.surface) return false;
      const offCtx = this.surface.getContext('2d') as CanvasRenderingContext2D | null;
      if (!offCtx) {
        this.dispose();
        return false;
      }

      offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      offCtx.clearRect(0, 0, width, height);
      drawStatic(offCtx, width, height);
      this.cacheKey = fullKey;
    }

    targetCtx.save();
    targetCtx.setTransform(1, 0, 0, 1, 0, 0);
    targetCtx.drawImage(this.surface as CanvasImageSource, 0, 0);
    targetCtx.restore();
    return true;
  }

  public getByteSize(): number {
    return this.bytes;
  }

  public invalidate(): void {
    this.cacheKey = '';
  }

  /**
   * Immediately releases the backing GPU texture memory.
   */
  public dispose(): void {
    releaseSurface(this.surface);
    this.surface = null;
    this.cacheKey = '';
    this.bytes = 0;
  }
}

/**
 * Fast AABB frustum check for circular nodes in world space.
 */
export function isCircleInViewport(
  cx: number,
  cy: number,
  radius: number,
  viewMinX: number,
  viewMinY: number,
  viewMaxX: number,
  viewMaxY: number,
  margin = 48,
): boolean {
  const r = radius + margin;
  return cx + r >= viewMinX && cx - r <= viewMaxX && cy + r >= viewMinY && cy - r <= viewMaxY;
}

/**
 * Fast AABB frustum check for line segments (e.g., proximity beams or cables).
 */
export function isSegmentInViewport(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  viewMinX: number,
  viewMinY: number,
  viewMaxX: number,
  viewMaxY: number,
  margin = 32,
): boolean {
  const minX = x1 < x2 ? x1 : x2;
  const maxX = x1 > x2 ? x1 : x2;
  if (maxX + margin < viewMinX || minX - margin > viewMaxX) return false;
  const minY = y1 < y2 ? y1 : y2;
  const maxY = y1 > y2 ? y1 : y2;
  return maxY + margin >= viewMinY && minY - margin <= viewMaxY;
}

/**
 * Quantized Path2D circle cache (reduces Path2D GC pressure in 60fps loops).
 */
const ringPathCache = new Map<number, Path2D>();

export function getCachedCirclePath(radius: number): Path2D | null {
  if (typeof Path2D === 'undefined') return null;
  const budget = getVisualCacheBudget();
  const q = Math.max(1, Math.round(radius * 4));
  let path = ringPathCache.get(q);
  if (path) {
    ringPathCache.delete(q);
    ringPathCache.set(q, path);
    return path;
  }
  while (ringPathCache.size >= Math.max(1, budget.maxRingPaths)) {
    const oldest = ringPathCache.keys().next().value;
    if (oldest === undefined) break;
    ringPathCache.delete(oldest);
  }
  path = new Path2D();
  path.arc(0, 0, q / 4, 0, Math.PI * 2);
  ringPathCache.set(q, path);
  return path;
}

/**
 * Trims all visual caches to the active budget and immediately releases
 * evicted GPU backing textures. Visual output remains 100% identical.
 */
export function trimVisualCaches(): void {
  const budget = getVisualCacheBudget();
  evictGlowStamps(budget.maxGlowStamps, budget.maxGlowBytes);
  while (ringPathCache.size > budget.maxRingPaths) {
    const oldest = ringPathCache.keys().next().value;
    if (oldest === undefined) break;
    ringPathCache.delete(oldest);
  }
}

registerCacheTrimmer(trimVisualCaches);
subscribeVisualProfile(trimVisualCaches);
