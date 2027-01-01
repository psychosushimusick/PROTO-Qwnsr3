/**
 * Low-memory / low-profile visual performance mode for legacy & 2 GB RAM tablets.
 *
 * Keeps the exact same UI layout, colors, visuals, and effects while trimming
 * expensive GPU compositor layers, offscreen blur surfaces, wide shadows,
 * unnecessary transitions, and high-DPR backing stores.
 *
 * Automatically enables 'eco' mode on low-memory devices (deviceMemory <= 3)
 * or prefers-reduced-motion environments unless the user explicitly overrides it.
 */
import { useSyncExternalStore } from 'react';

export type VisualProfile = 'full' | 'eco';

export interface VisualCacheBudget {
  maxGlowStamps: number;
  glowStampScale: number;
  maxRingPaths: number;
  maxHoverEntries: number;
  maxDpr: number;
}

const STORAGE_KEY = 'protoquencer.visualProfile';

const FULL_BUDGET: VisualCacheBudget = Object.freeze({
  maxGlowStamps: 160,
  glowStampScale: 1,
  maxRingPaths: 256,
  maxHoverEntries: 512,
  maxDpr: 2,
});

const ECO_BUDGET: VisualCacheBudget = Object.freeze({
  maxGlowStamps: 32,
  glowStampScale: 0.5,
  maxRingPaths: 64,
  maxHoverEntries: 96,
  maxDpr: 1,
});

let currentProfile: VisualProfile = 'full';
let initialized = false;
const listeners = new Set<() => void>();

function detectDevicePrefersEco(): boolean {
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
        // Ignore matchMedia errors in restricted environments
      }
    }
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return true;
      }
    } catch {
      // Ignore matchMedia errors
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
    return raw === 'eco' || raw === 'full' ? raw : null;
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

function applyDomAttribute(profile: VisualProfile): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  if (profile === 'eco') {
    document.documentElement.setAttribute('data-visual-mode', 'eco');
  } else {
    document.documentElement.removeAttribute('data-visual-mode');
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

export function initVisualProfile(): VisualProfile {
  if (initialized) return currentProfile;
  initialized = true;
  currentProfile = readStoredProfile() ?? (detectDevicePrefersEco() ? 'eco' : 'full');
  applyDomAttribute(currentProfile);
  return currentProfile;
}

export function getVisualProfile(): VisualProfile {
  if (!initialized && typeof window !== 'undefined') {
    initVisualProfile();
  }
  return currentProfile;
}

export function isEcoMode(): boolean {
  return getVisualProfile() === 'eco';
}

export function setVisualProfile(profile: VisualProfile, persist = true): void {
  initialized = true;
  const changed = currentProfile !== profile;
  currentProfile = profile;
  applyDomAttribute(profile);
  if (persist) {
    writeStoredProfile(profile);
  }
  if (changed) {
    notifyListeners();
  }
}

export function toggleVisualProfile(): VisualProfile {
  const next: VisualProfile = getVisualProfile() === 'eco' ? 'full' : 'eco';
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
  return isEcoMode() ? ECO_BUDGET : FULL_BUDGET;
}

/**
 * Returns the clamped devicePixelRatio for canvas backing stores.
 * In Eco mode this caps at 1.0, reducing canvas VRAM usage by ~75% on 2x tablets.
 */
export function getEffectiveDpr(maxFullDpr = 2): number {
  const raw = typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number'
    ? window.devicePixelRatio
    : 1;
  const clamped = Math.max(1, Number.isFinite(raw) ? raw : 1);
  const cap = isEcoMode() ? ECO_BUDGET.maxDpr : Math.min(maxFullDpr, FULL_BUDGET.maxDpr);
  return Math.min(clamped, cap);
}

/**
 * Zero-provider React hook subscribed to the active visual profile.
 */
export function useVisualProfile(): VisualProfile {
  return useSyncExternalStore(
    subscribeVisualProfile,
    getVisualProfile,
    () => 'full',
  );
}
