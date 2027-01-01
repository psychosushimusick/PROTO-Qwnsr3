import React, { createContext, useContext, useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { getVisualCacheBudget, registerCacheTrimmer } from '../utils/visualProfile';

export interface HoverBindHandlers {
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
}

interface HoverLabelActionsValue {
  setLabel: (label: string | null) => void;
  bindHover: (text: string) => HoverBindHandlers;
}

interface HoverLabelContextValue extends HoverLabelActionsValue {
  label: string | null;
}

const NOOP_BIND: HoverBindHandlers = Object.freeze({
  onMouseEnter: () => undefined,
  onMouseLeave: () => undefined,
  onFocus: () => undefined,
  onBlur: () => undefined,
});

const HoverLabelValueContext = createContext<string | null>(null);
const HoverLabelActionsContext = createContext<HoverLabelActionsValue>({
  setLabel: () => undefined,
  bindHover: () => NOOP_BIND,
});

export const HoverLabelProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [label, setLabelState] = useState<string | null>(null);
  const bindCacheRef = useRef<Map<string, HoverBindHandlers>>(new Map());

  useEffect(() => {
    return registerCacheTrimmer(() => {
      const cache = bindCacheRef.current;
      const limit = getVisualCacheBudget().maxHoverEntries;
      while (cache.size > limit) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
    });
  }, []);

  const setLabel = useCallback((next: string | null) => {
    setLabelState((prev) => (prev === next ? prev : next));
  }, []);

  const bindHover = useCallback((text: string): HoverBindHandlers => {
    const cache = bindCacheRef.current;
    const existing = cache.get(text);
    if (existing) return existing;

    const handlers: HoverBindHandlers = Object.freeze({
      onMouseEnter: () => setLabelState((prev) => (prev === text ? prev : text)),
      onMouseLeave: () => setLabelState((prev) => (prev === text ? null : prev)),
      onFocus: () => setLabelState((prev) => (prev === text ? prev : text)),
      onBlur: () => setLabelState((prev) => (prev === text ? null : prev)),
    });

    const maxEntries = getVisualCacheBudget().maxHoverEntries;
    while (cache.size >= maxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    cache.set(text, handlers);
    return handlers;
  }, []);

  // Stable reference for the lifetime of the provider — prevents hover-induced tree re-renders
  const actionsValue = useMemo<HoverLabelActionsValue>(
    () => ({ setLabel, bindHover }),
    [setLabel, bindHover],
  );

  return (
    <HoverLabelActionsContext.Provider value={actionsValue}>
      <HoverLabelValueContext.Provider value={label}>
        {children}
      </HoverLabelValueContext.Provider>
    </HoverLabelActionsContext.Provider>
  );
};

/**
 * Subscribe only to stable hover actions (setLabel, bindHover) without re-rendering
 * when the active hover label text changes.
 */
export function useHoverLabelActions(): HoverLabelActionsValue {
  return useContext(HoverLabelActionsContext);
}

/**
 * Subscribe only to the current hover label string (for the status readout).
 */
export function useHoverLabelValue(): string | null {
  return useContext(HoverLabelValueContext);
}

/**
 * Backward-compatible combined hook.
 */
export function useHoverLabel(): HoverLabelContextValue {
  const label = useContext(HoverLabelValueContext);
  const { setLabel, bindHover } = useContext(HoverLabelActionsContext);
  return useMemo(() => ({ label, setLabel, bindHover }), [label, setLabel, bindHover]);
}
