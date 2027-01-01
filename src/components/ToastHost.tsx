import React from 'react';
import { X } from 'lucide-react';

export interface ToastItem {
  id: number;
  message: string;
  tone?: 'info' | 'success' | 'warn' | 'error';
}

interface ToastHostProps {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}

export const ToastHost: React.FC<ToastHostProps> = React.memo(({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      data-testid="toast-host"
      aria-live="polite"
      className="pointer-events-none fixed top-14 left-1/2 -translate-x-1/2 z-[120] flex flex-col items-center gap-1.5 max-w-[92vw]"
    >
      {toasts.map((toast) => {
        const toneClasses =
          toast.tone === 'error'
            ? 'bg-[#2a1616]/95 border-[#8f3c3c] text-[#ffd4d4]'
            : toast.tone === 'warn'
              ? 'bg-[#2b2416]/95 border-[#8a6d32] text-[#f5de9c]'
              : toast.tone === 'success'
                ? 'bg-[#1b2718]/95 border-[#4e7a3c] text-[#d9f7b5]'
                : 'bg-[#171e17]/95 border-[#384635] text-[#e6ede1]';

        return (
          <div
            key={toast.id}
            data-testid="toast-item"
            className={`pointer-events-auto flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-[11px] shadow-[0_8px_28px_rgba(0,0,0,0.45)] ${toneClasses}`}
          >
            <span className="whitespace-nowrap">{toast.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="opacity-60 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        );
      })}
    </div>
  );
});
ToastHost.displayName = 'ToastHost';
