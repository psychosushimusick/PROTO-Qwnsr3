import { useEffect, useState } from 'react';

export type ViewportOrientation = 'portrait' | 'landscape';
export type ViewportLayoutMode =
  | 'phone-portrait'
  | 'phone-landscape'
  | 'tablet'
  | 'desktop';
export type InspectorPresentation = 'sheet' | 'drawer' | 'docked';

export interface ViewportLayoutState {
  width: number;
  height: number;
  orientation: ViewportOrientation;
  layoutMode: ViewportLayoutMode;
  inspectorPresentation: InspectorPresentation;
  isCompactWidth: boolean;
  isCompactHeight: boolean;
  isPhone: boolean;
  isTouchDevice: boolean;
  keyboardOpen: boolean;
}

/**
 * Pure content-driven layout classifier for portrait/landscape phones,
 * tablets, and desktop viewports.
 */
export function resolveViewportLayout(
  width: number,
  height: number,
  isCoarsePointer: boolean,
  keyboardOpen = false,
): ViewportLayoutState {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const orientation: ViewportOrientation = safeW >= safeH ? 'landscape' : 'portrait';
  const isCompactWidth = safeW < 768;
  const isCompactHeight = safeH < 500;

  let layoutMode: ViewportLayoutMode;
  if (safeW < 640 && orientation === 'portrait') {
    layoutMode = 'phone-portrait';
  } else if (safeH < 500 && orientation === 'landscape') {
    layoutMode = 'phone-landscape';
  } else if (safeW < 1024 || safeH < 620) {
    layoutMode = 'tablet';
  } else {
    layoutMode = 'desktop';
  }

  const inspectorPresentation: InspectorPresentation =
    layoutMode === 'phone-portrait'
      ? 'sheet'
      : layoutMode === 'phone-landscape' || layoutMode === 'tablet'
        ? 'drawer'
        : 'docked';

  return {
    width: safeW,
    height: safeH,
    orientation,
    layoutMode,
    inspectorPresentation,
    isCompactWidth,
    isCompactHeight,
    isPhone: layoutMode === 'phone-portrait' || layoutMode === 'phone-landscape',
    isTouchDevice: isCoarsePointer,
    keyboardOpen,
  };
}

function readCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(any-pointer: coarse)').matches;
}

function readInitialLayout(): ViewportLayoutState {
  if (typeof window === 'undefined') {
    return resolveViewportLayout(1280, 800, false, false);
  }
  return resolveViewportLayout(window.innerWidth, window.innerHeight, readCoarsePointer(), false);
}

/**
 * Tracks viewport dimensions, portrait/landscape orientation, input modality,
 * and on-screen keyboard inset (via visualViewport) and mirrors CSS variables
 * onto `document.documentElement`.
 */
export function useViewportLayout(): ViewportLayoutState {
  const [state, setState] = useState<ViewportLayoutState>(readInitialLayout);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const root = document.documentElement;
    const coarseMq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(any-pointer: coarse)')
        : null;
    const hoverMq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(hover: hover) and (pointer: fine)')
        : null;

    const sync = () => {
      const vv = window.visualViewport;
      const layoutW = window.innerWidth;
      const layoutH = window.innerHeight;
      const visualH = vv ? vv.height : layoutH;
      const offsetTop = vv ? vv.offsetTop : 0;
      const kbPx = Math.max(0, Math.round(layoutH - visualH - offsetTop));
      const keyboardOpen = kbPx > 120;
      const isCoarse = coarseMq ? coarseMq.matches : false;
      const hasFineHover = hoverMq ? hoverMq.matches : !isCoarse;

      const next = resolveViewportLayout(layoutW, layoutH, isCoarse, keyboardOpen);

      root.style.setProperty('--rs-vvh', `${Math.round(visualH)}px`);
      root.style.setProperty('--rs-kb', `${kbPx}px`);
      root.dataset.rsOrientation = next.orientation;
      root.dataset.rsLayout = next.layoutMode;
      root.dataset.rsPointer = isCoarse ? 'coarse' : 'fine';
      root.dataset.rsHover = hasFineHover ? 'hover' : 'none';
      if (keyboardOpen) {
        root.dataset.rsKeyboard = 'true';
      } else {
        delete root.dataset.rsKeyboard;
      }

      setState((prev) => {
        if (
          prev.width === next.width &&
          prev.height === next.height &&
          prev.orientation === next.orientation &&
          prev.layoutMode === next.layoutMode &&
          prev.inspectorPresentation === next.inspectorPresentation &&
          prev.isTouchDevice === next.isTouchDevice &&
          prev.keyboardOpen === next.keyboardOpen
        ) {
          return prev;
        }
        return next;
      });
    };

    sync();

    window.addEventListener('resize', sync, { passive: true });
    window.addEventListener('orientationchange', sync, { passive: true });
    window.visualViewport?.addEventListener('resize', sync, { passive: true });
    window.visualViewport?.addEventListener('scroll', sync, { passive: true });
    coarseMq?.addEventListener?.('change', sync);
    hoverMq?.addEventListener?.('change', sync);

    return () => {
      window.removeEventListener('resize', sync);
      window.removeEventListener('orientationchange', sync);
      window.visualViewport?.removeEventListener('resize', sync);
      window.visualViewport?.removeEventListener('scroll', sync);
      coarseMq?.removeEventListener?.('change', sync);
      hoverMq?.removeEventListener?.('change', sync);
    };
  }, []);

  return state;
}
