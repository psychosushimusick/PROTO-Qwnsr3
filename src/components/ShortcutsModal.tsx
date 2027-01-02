import React from 'react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: ReadonlyArray<{ keys: string; desc: string }> = [
  { keys: 'Space', desc: 'Play / Pause transport (ignored while typing)' },
  { keys: 'Ctrl / Cmd + Z', desc: 'Undo last edit' },
  { keys: 'Shift + Ctrl / Cmd + Z', desc: 'Redo' },
  { keys: 'Ctrl / Cmd + D', desc: 'Duplicate selected node(s)' },
  { keys: 'Ctrl / Cmd + C', desc: 'Copy selected node(s) with content' },
  { keys: 'Ctrl / Cmd + V', desc: 'Paste copied node(s)' },
  { keys: 'Delete / Backspace', desc: 'Delete selected node (guarded for root / Master Out)' },
  { keys: 'Arrow Keys', desc: 'Nudge selected node(s) 4px' },
  { keys: 'Shift + Arrow Keys', desc: 'Nudge selected node(s) 20px' },
  { keys: '[ / ]', desc: 'Launch previous / next scene snapshot' },
  { keys: '0', desc: 'Reset zoom to 100%' },
  { keys: 'Shift + 1', desc: 'Fit all nodes in view' },
  { keys: '?', desc: 'Toggle this shortcuts overlay' },
  { keys: 'Esc', desc: 'Close overlay / cancel MIDI learn' },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      data-testid="shortcuts-modal"
      className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        className="w-full max-w-md rounded-xl border border-[#334030] bg-[#141914] p-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3 pb-2 border-b border-[#252e23]">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-[#b7ef70]" />
            <h2 className="text-sm font-medium text-[#edf3e8]">Keyboard Shortcuts</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts"
            className="p-1 rounded-md text-[#8f9c88] hover:text-[#edf3e8] hover:bg-[#1f281d] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ul className="space-y-1.5 max-h-[65vh] overflow-y-auto pr-1">
          {SHORTCUTS.map((s) => (
            <li
              key={s.keys}
              className="flex items-center justify-between gap-3 rounded-lg bg-[#1a2119] border border-[#252f23] px-2.5 py-1.5 text-[11px]"
            >
              <span className="text-[#c5d0bc]">{s.desc}</span>
              <kbd className="shrink-0 rounded border border-[#384635] bg-[#111611] px-1.5 py-0.5 font-mono text-[10px] text-[#b7ef70]">
                {s.keys}
              </kbd>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};
