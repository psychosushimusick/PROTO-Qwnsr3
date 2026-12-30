import React, { createContext, useContext, useState, useCallback, useMemo } from 'react';

interface HoverLabelContextValue {
  label: string | null;
  setLabel: (label: string | null) => void;
  bindHover: (text: string) => {
    onMouseEnter: () => void;
    onMouseLeave: () => void;
    onFocus: () => void;
    onBlur: () => void;
  };
}

const HoverLabelContext = createContext<HoverLabelContextValue>({
  label: null,
  setLabel: () => undefined,
  bindHover: () => ({
    onMouseEnter: () => undefined,
    onMouseLeave: () => undefined,
    onFocus: () => undefined,
    onBlur: () => undefined,
  }),
});

export const HoverLabelProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [label, setLabelState] = useState<string | null>(null);

  const setLabel = useCallback((next: string | null) => {
    setLabelState(next);
  }, []);

  const bindHover = useCallback(
    (text: string) => ({
      onMouseEnter: () => setLabelState(text),
      onMouseLeave: () => setLabelState((prev) => (prev === text ? null : prev)),
      onFocus: () => setLabelState(text),
      onBlur: () => setLabelState((prev) => (prev === text ? null : prev)),
    }),
    [],
  );

  const value = useMemo(
    () => ({ label, setLabel, bindHover }),
    [label, setLabel, bindHover],
  );

  return (
    <HoverLabelContext.Provider value={value}>
      {children}
    </HoverLabelContext.Provider>
  );
};

export function useHoverLabel() {
  return useContext(HoverLabelContext);
}
