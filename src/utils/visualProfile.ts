/**
 * Lossless Low-Memory Profile for Proto Quencer 3 (target: < 300 MB total RAM).
 *
 * Preserves 100% IDENTICAL visual fidelity: every blur, glow, shadow, flare,
 * animation, transition, and crisp DPR stays completely untouched.
 *
 * Memory savings come purely from strict byte-bounded LRU caches, immediate
 * GPU backing-store release on eviction (width=0, height=0), and automatic
 * background cache trimming when a tab is hidden or under memory pressure.
 */
import { useSyncExternalStore } from 'react';

export type VisualProfile = 'full' | 'low-ram';

export interface VisualCacheBudget {
  /** Hard cap on cached offscreen glow stamps */
  maxGlowStamps: number;
  /** Hard RGBA byte cap on cached offscreen glow stamps */
  maxGlowBytes: number;
  /** Always 1.0 to guarantee 100% identical visual quality */
  glowStampScale: number;
  /** Hard cap on cached Path2D rings */
  maxRingPaths: number;
  /** Hard cap on cached hover handler closures */
  maxHoverEntries: number;
  /** Hard RGBA byte cap on StaticLayerCache offscreen bitmaps */
  maxStaticLayerBytes: number;
  /** Target total app memory ceiling in MB */
  targetTotalMemoryMb: number;
}

const STORAGE_KEY = 'protoquencer.memoryProfile';
const MB = 1024 * 1024;

const FULL_BUDGET: VisualCacheBudget = Object.freeze({
  maxGlowStamps: 128,
  maxGlowBytes: 12 * MB,
  glowStampScale: 1,
  maxRingPaths: 192,
  maxHoverEntries: 256,
  maxStaticLayerBytes: 24 * MB,
  targetTotalMemoryMb: 300,
});

const LOW_RAM_BUDGET: VisualCacheBudget = Object.freeze({
  maxGlowStamps: 48,
  maxGlowBytes: 4 * MB,
  glowStampScale: 1,
  maxRingPaths: 64,
  maxHoverEntries: 96,
  maxStaticLayerBytes: 10 * MB,
  targetTotalMemoryMb: 300,
});

let currentProfile: VisualProfile = 'full';
let initialized = false;
const listeners = new Set<() => void>();
const trimCallbacks = new Set<() => void>();

function detectDevicePrefersLowRam(): boolean {
  if (typeof navigator !== 'undefined') {
    const nav = navigator as Navigator & { deviceMemory?: number };
    if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 3) {
      return true;
    }
    const lowCores = typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency <= 4;
    if (lowCores && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        if (window.matchMedia('(pointer: coarse)').matches) {
          return true;
        }
      } catch {
        // Ignore matchMedia errors
      }
    }
  }
  return false;
}

function readStoredProfile(): VisualProfile | null {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === 'low-ram' || raw === 'full' ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredProfile(profile: VisualProfile): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, profile);
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

function notifyListeners(): void {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Isolate listener errors
    }
  });
}

export function registerCacheTrimmer(trimmer: () => void): () => void {
  trimCallbacks.add(trimmer);
  return () => {
    trimCallbacks.delete(trimmer);
  };
}

export function runCacheTrimmers(): void {
  trimCallbacks.forEach((trim) => {
    try {
      trim();
    } catch {
      // Isolate trimmer errors
    }
  });
}

export function initVisualProfile(): VisualProfile {
  if (initialized) return currentProfile;
  initialized = true;
  currentProfile = readStoredProfile() ?? (detectDevicePrefersLowRam() ? 'low-ram' : 'full');

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        runCacheTrimmers();
      }
    });
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', () => {
      runCacheTrimmers();
    });
  }
  return currentProfile;
}

export function getVisualProfile(): VisualProfile {
  if (!initialized && typeof window !== 'undefined') {
    initVisualProfile();
  }
  return currentProfile;
}

export function isLowRamMode(): boolean {
  return getVisualProfile() === 'low-ram';
}

export function setVisualProfile(profile: VisualProfile, persist = true): void {
  initialized = true;
  const changed = currentProfile !== profile;
  currentProfile = profile;
  if (persist) {
    writeStoredProfile(profile);
  }
  runCacheTrimmers();
  if (changed) {
    notifyListeners();
  }
}

export function toggleVisualProfile(): VisualProfile {
  const next: VisualProfile = getVisualProfile() === 'low-ram' ? 'full' : 'low-ram';
  setVisualProfile(next, true);
  return next;
}

export function subscribeVisualProfile(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getVisualCacheBudget(): VisualCacheBudget {
  return isLowRamMode() ? LOW_RAM_BUDGET : FULL_BUDGET;
}

/**
 * Returns a snapshot of current browser JS heap usage when exposed (Chromium).
 */
export function getJsHeapUsageMb(): number | null {
  if (typeof performance === 'undefined') return null;
  const perf = performance as Performance & {
    memory?: { usedJSHeapSize?: number };
  };
  const used = perf.memory?.usedJSHeapSize;
  if (typeof used !== 'number' || !Number.isFinite(used)) return null;
  return Math.round((used / MB) * 10) / 10;
}

/**
 * Zero-provider React hook subscribed to the active lossless memory profile.
 */
export function useVisualProfile(): VisualProfile {
  return useSyncExternalStore(
    subscribeVisualProfile,
    getVisualProfile,
    () => 'full',
  );
}
