import React, { useEffect, useState } from 'react';
import {
  X,
  Volume2,
  Mic,
  Plus,
  Trash2,
  RefreshCw,
  Star,
  Cable,
  Power,
  Activity,
  Sliders,
} from 'lucide-react';
import type { AudioBus, HardwareIoState, MidiDeviceConfig } from '../types/hardware';
import { hardwareIoEngine, type MidiSupportStatus } from '../audio/hardwareIoEngine';
import { buildAudioBusChannelLabel, computeLatencyMs } from '../audio/hardwareIoLogic';
import { synthEngine } from '../audio/synthEngine';

interface HardwareIoPanelProps {
  open: boolean;
  onClose: () => void;
}

const SAMPLE_RATES: Array<44100 | 48000 | 88200 | 96000> = [44100, 48000, 88200, 96000];
const BUFFER_SIZES: Array<64 | 128 | 256 | 512 | 1024> = [64, 128, 256, 512, 1024];

export const HardwareIoPanel: React.FC<HardwareIoPanelProps> = React.memo(({ open, onClose }) => {
  const [tab, setTab] = useState<'audio' | 'midi'>('audio');
  const [state, setState] = useState<HardwareIoState>(() => hardwareIoEngine.getState());
  const [audioDevices, setAudioDevices] = useState(() => hardwareIoEngine.getAudioDevices());
  const [midiStatus, setMidiStatus] = useState<MidiSupportStatus>(() => hardwareIoEngine.getMidiStatus());
  const [activeMeterIds, setActiveMeterIds] = useState<string[]>([]);
  const [meterLevels, setMeterLevels] = useState<Record<string, number>>({});
  const [midiLeds, setMidiLeds] = useState<Record<string, boolean>>({});
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    const sync = () => {
      setState(hardwareIoEngine.getState());
      setAudioDevices(hardwareIoEngine.getAudioDevices());
      setMidiStatus(hardwareIoEngine.getMidiStatus());
    };
    const unsub = hardwareIoEngine.subscribe(sync);
    if (open) {
      sync();
      void hardwareIoEngine.scanAudioDevices();
    }
    return () => {
      unsub();
    };
  }, [open]);

  // Stop meters when panel closes
  useEffect(() => {
    if (!open && activeMeterIds.length > 0) {
      hardwareIoEngine.stopAllInputMeters();
      setActiveMeterIds([]);
      setMeterLevels({});
    }
  }, [open, activeMeterIds.length]);

  // Live level meter & MIDI activity LED polling while open (dirty-checked to avoid idle re-renders)
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (tab === 'audio' && activeMeterIds.length > 0) {
        setMeterLevels((prev) => {
          let changed = false;
          const next: Record<string, number> = {};
          for (const id of activeMeterIds) {
            const val = Math.round(hardwareIoEngine.getInputLevel(id) * 100) / 100;
            next[id] = val;
            if (prev[id] !== val) changed = true;
          }
          return changed ? next : prev;
        });
      }
      if (tab === 'midi') {
        const now = performance.now();
        const devices = hardwareIoEngine.getState().midiDevices;
        setMidiLeds((prev) => {
          let changed = false;
          const nextLeds: Record<string, boolean> = {};
          for (const dev of devices) {
            const ts = hardwareIoEngine.getLastMidiActivity(dev.id);
            const active = ts > 0 && now - ts < 220;
            nextLeds[dev.id] = active;
            if (Boolean(prev[dev.id]) !== active) changed = true;
          }
          return changed ? nextLeds : prev;
        });
      }
    }, 60);
    return () => window.clearInterval(timer);
  }, [open, tab, activeMeterIds]);

  if (!open) return null;

  const inputHardware = audioDevices.filter((d) => d.kind === 'audioinput');
  const outputHardware = audioDevices.filter((d) => d.kind === 'audiooutput');
  const singleLatency = computeLatencyMs(state.audioDriver.sampleRate, state.audioDriver.bufferSize);
  const roundtripLatency = Number((singleLatency * 2).toFixed(2));

  const handleScanAudio = async () => {
    setScanning(true);
    try {
      await hardwareIoEngine.authorizeAudioDevices();
    } finally {
      setScanning(false);
    }
  };

  const handleRescanMidi = async () => {
    setScanning(true);
    try {
      const status = await hardwareIoEngine.requestMidiAccess(true);
      setMidiStatus(status);
    } finally {
      setScanning(false);
    }
  };

  const toggleMeter = async (bus: AudioBus) => {
    if (activeMeterIds.includes(bus.id)) {
      hardwareIoEngine.stopInputMeter(bus.id);
      setActiveMeterIds((prev) => prev.filter((id) => id !== bus.id));
      return;
    }
    const ok = await hardwareIoEngine.startInputMeter(bus.id, bus.deviceId);
    if (ok) {
      setActiveMeterIds((prev) => [...prev, bus.id]);
    }
  };

  const renderBusRow = (bus: AudioBus) => {
    const isInput = bus.direction === 'in';
    const hwList = isInput ? inputHardware : outputHardware;
    const meterActive = activeMeterIds.includes(bus.id);
    const level = meterLevels[bus.id] ?? 0;

    return (
      <div
        key={bus.id}
        data-testid={`audio-bus-${bus.id}`}
        className="rounded border border-[#2c332d] bg-[#1b201b] px-2.5 py-2 space-y-2"
      >
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          <button
            type="button"
            aria-label={`${bus.name}: ${bus.enabled ? 'Enabled' : 'Disabled'} (toggle)`}
            aria-pressed={bus.enabled}
            onClick={() => hardwareIoEngine.updateAudioBus(bus.id, { enabled: !bus.enabled })}
            className={`h-6 px-2 rounded border font-mono text-[9.5px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
              bus.enabled
                ? 'border-[#e08b36] bg-[#3b2611] text-[#ffbe73]'
                : 'border-[#333c34] bg-[#151915] text-[#859184] hover:text-white'
            }`}
          >
            <Power className="w-2.5 h-2.5" />
            <span>{bus.enabled ? 'Enabled' : 'Disabled'}</span>
          </button>

          <span className="px-1.5 py-0.5 rounded bg-[#242b24] font-mono text-[10px] text-[#c7d1c5] uppercase shrink-0">
            {bus.channels === 'stereo' ? 'ST' : 'MO'}
          </span>

          <input
            type="text"
            value={bus.name}
            aria-label="Bus name"
            onChange={(e) => hardwareIoEngine.updateAudioBus(bus.id, { name: e.target.value })}
            className="min-w-[110px] flex-1 bg-[#141814] border border-[#2e362e] rounded px-2 py-1 font-mono text-[11px] text-[#edf2e9] focus:outline-none focus:border-[#ff9f38]"
          />

          <select
            aria-label={`Hardware device for ${bus.name}`}
            value={bus.deviceId}
            onChange={(e) => hardwareIoEngine.updateAudioBus(bus.id, { deviceId: e.target.value })}
            className="max-w-[170px] bg-[#141814] border border-[#2e362e] rounded px-2 py-1 font-mono text-[10px] text-[#c9d3c6] focus:outline-none focus:border-[#ff9f38] cursor-pointer"
          >
            <option value="default">System Default</option>
            {hwList.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label}
              </option>
            ))}
          </select>

          <select
            aria-label={`Channel pair for ${bus.name}`}
            value={bus.channelStart}
            onChange={(e) =>
              hardwareIoEngine.updateAudioBus(bus.id, { channelStart: Number(e.target.value) })
            }
            className="w-[82px] bg-[#141814] border border-[#2e362e] rounded px-1.5 py-1 font-mono text-[10px] text-[#cfd9cb] tabular-nums focus:outline-none focus:border-[#ff9f38] cursor-pointer"
          >
            {[1, 2, 3, 4, 5, 6, 7, 8].map((ch) => (
              <option key={ch} value={ch}>
                {buildAudioBusChannelLabel({ channels: bus.channels, channelStart: ch })}
              </option>
            ))}
          </select>

          {!isInput && (
            <button
              type="button"
              aria-label={`Set ${bus.name} as Main output`}
              onClick={() => hardwareIoEngine.updateAudioBus(bus.id, { isMain: true })}
              title="Main output"
              className={`w-6 h-6 rounded border flex items-center justify-center shrink-0 cursor-pointer ${
                bus.isMain
                  ? 'border-[#e08b36] bg-[#3b2611] text-[#ff9f38]'
                  : 'border-[#313a32] bg-[#161a16] text-[#7a8679] hover:text-[#e6ede3]'
              }`}
            >
              <Star className={`w-3 h-3 ${bus.isMain ? 'fill-current' : ''}`} />
            </button>
          )}

          {isInput ? (
            <button
              type="button"
              aria-label={meterActive ? `Stop meter for ${bus.name}` : `Monitor meter for ${bus.name}`}
              onClick={() => void toggleMeter(bus)}
              title="Live input meter"
              className={`px-1.5 h-6 rounded border font-mono text-[9px] flex items-center gap-1 shrink-0 cursor-pointer ${
                meterActive
                  ? 'border-[#61a84f] bg-[#1c2e19] text-[#b7ef70]'
                  : 'border-[#313a32] bg-[#161a16] text-[#9aa698] hover:text-white'
              }`}
            >
              <Activity className="w-3 h-3" />
              {meterActive ? 'ON' : 'MTR'}
            </button>
          ) : (
            <button
              type="button"
              aria-label={`Play test tone on ${bus.name}`}
              onClick={() => synthEngine.playTestTone(0.42)}
              className="px-2 h-6 rounded border border-[#313a32] bg-[#161a16] text-[#cdd7c9] hover:border-[#ff9f38] hover:text-[#ff9f38] font-mono text-[9px] shrink-0 cursor-pointer"
            >
              Test
            </button>
          )}

          <button
            type="button"
            aria-label={`Remove ${bus.name}`}
            disabled={!isInput && state.audioOutputs.length <= 1}
            onClick={() => hardwareIoEngine.removeAudioBus(bus.id)}
            className="w-6 h-6 rounded border border-[#45312d] text-[#d69586] hover:bg-[#2d1e1b] flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-30"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>

        {isInput && (
          <div className="h-1.5 w-full rounded-sm bg-[#121612] overflow-hidden border border-[#242b24]">
            <div
              className="h-full w-full origin-left transition-transform duration-75"
              style={{
                transform: `scaleX(${Math.max(0, Math.min(1, level))})`,
                background:
                  level > 0.85
                    ? '#ee6850'
                    : level > 0.65
                      ? '#f2b84b'
                      : '#77cf5f',
              }}
            />
          </div>
        )}
      </div>
    );
  };

  const renderMidiDeviceCard = (dev: MidiDeviceConfig) => {
    const activeLed = midiLeds[dev.id] ?? false;
    const isOut = dev.direction === 'out';

    return (
      <div
        key={dev.id}
        data-testid={`midi-device-${dev.id}`}
        className="rounded border border-[#2c332d] bg-[#1b201b] p-3 space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              aria-label={`${dev.name}: ${dev.enabled ? 'Enabled' : 'Disabled'} (toggle)`}
              aria-pressed={dev.enabled}
              onClick={() => hardwareIoEngine.updateMidiDevice(dev.id, { enabled: !dev.enabled })}
              className={`h-6 px-2 rounded border font-mono text-[9.5px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer ${
                dev.enabled
                  ? 'border-[#e08b36] bg-[#3b2611] text-[#ffbe73]'
                  : 'border-[#333c34] bg-[#151915] text-[#859184] hover:text-white'
              }`}
            >
              <Power className="w-2.5 h-2.5" />
              <span>{dev.enabled ? 'Enabled' : 'Disabled'}</span>
            </button>
            <span
              className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-semibold uppercase shrink-0 ${
                isOut
                  ? 'bg-[#2a2338] text-[#c9a6f7] border border-[#4a3b64]'
                  : 'bg-[#1c2e33] text-[#7bd3e8] border border-[#345963]'
              }`}
            >
              {isOut ? 'OUT' : 'IN'}
            </span>
            <span
              className={`w-2 h-2 rounded-full shrink-0 transition-colors ${
                activeLed ? 'bg-[#ff9f38] shadow-[0_0_8px_#ff9f38]' : 'bg-[#364036]'
              }`}
              title="MIDI Activity"
            />
            <div className="min-w-0">
              <div className="font-mono text-xs text-[#edf2e9] truncate">{dev.name}</div>
              <div className="font-mono text-[9px] text-[#859184] truncate">
                {dev.manufacturer}
                {dev.isVirtual ? ' · virtual' : ''}
              </div>
            </div>
          </div>

          <button
            type="button"
            aria-label={`Remove MIDI device ${dev.name}`}
            onClick={() => hardwareIoEngine.removeMidiDevice(dev.id)}
            className="w-6 h-6 rounded border border-[#45312d] text-[#d69586] hover:bg-[#2d1e1b] flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
          <label className="flex items-center gap-1.5 text-[#a7b3a5]">
            <span>Ch</span>
            <select
              value={dev.channelFilter === 'all' ? 'all' : String(dev.channelFilter)}
              onChange={(e) => {
                const v = e.target.value;
                hardwareIoEngine.updateMidiDevice(dev.id, {
                  channelFilter: v === 'all' ? 'all' : Number(v),
                });
              }}
              className="bg-[#141814] border border-[#2e362e] rounded px-1.5 py-0.5 text-[10px] text-[#e6ede3] focus:outline-none focus:border-[#ff9f38] cursor-pointer"
            >
              <option value="all">All</option>
              {Array.from({ length: 16 }, (_, i) => (
                <option key={i + 1} value={String(i + 1)}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            aria-pressed={dev.mpeEnabled}
            onClick={() => hardwareIoEngine.updateMidiDevice(dev.id, { mpeEnabled: !dev.mpeEnabled })}
            className={`px-2 py-0.5 rounded border cursor-pointer ${
              dev.mpeEnabled
                ? 'border-[#e08b36] bg-[#3b2611] text-[#ffb86b]'
                : 'border-[#303930] bg-[#151915] text-[#95a293] hover:text-white'
            }`}
          >
            MPE
          </button>

          {!isOut && (
            <button
              type="button"
              aria-pressed={dev.midiThru}
              onClick={() => hardwareIoEngine.updateMidiDevice(dev.id, { midiThru: !dev.midiThru })}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                dev.midiThru
                  ? 'border-[#e08b36] bg-[#3b2611] text-[#ffb86b]'
                  : 'border-[#303930] bg-[#151915] text-[#95a293] hover:text-white'
              }`}
            >
              MIDI Thru
            </button>
          )}

          {isOut && (
            <>
              <button
                type="button"
                aria-pressed={dev.sendClock}
                onClick={() =>
                  hardwareIoEngine.updateMidiDevice(dev.id, { sendClock: !dev.sendClock })
                }
                className={`px-2 py-0.5 rounded border cursor-pointer ${
                  dev.sendClock
                    ? 'border-[#e08b36] bg-[#3b2611] text-[#ffb86b]'
                    : 'border-[#303930] bg-[#151915] text-[#95a293] hover:text-white'
                }`}
              >
                Send Clock
              </button>
              <button
                type="button"
                aria-pressed={dev.sendTransport}
                onClick={() =>
                  hardwareIoEngine.updateMidiDevice(dev.id, { sendTransport: !dev.sendTransport })
                }
                className={`px-2 py-0.5 rounded border cursor-pointer ${
                  dev.sendTransport
                    ? 'border-[#e08b36] bg-[#3b2611] text-[#ffb86b]'
                    : 'border-[#303930] bg-[#151915] text-[#95a293] hover:text-white'
                }`}
              >
                Send Transport
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Hardware Audio and MIDI I/O Settings"
      data-testid="hardware-io-panel"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90dvh] sm:max-h-[84dvh] bg-[#181c18] border border-[#323932] rounded-t-2xl sm:rounded-lg flex flex-col overflow-hidden shadow-2xl overscroll-contain-panel safe-bottom"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header styled after Bitwig Settings window */}
        <div className="h-11 shrink-0 px-4 bg-[#222722] border-b border-[#323932] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#ff9f38]" />
            <span className="font-['Manrope',sans-serif] font-bold text-sm text-[#f2f5f0]">
              Hardware Audio &amp; MIDI I/O
            </span>
          </div>
          <button
            type="button"
            aria-label="Close hardware I/O settings"
            onClick={onClose}
            className="w-7 h-7 rounded flex items-center justify-center text-[#9ba699] hover:text-white hover:bg-[#313831] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body with left Bitwig-style rail */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <nav className="w-36 sm:w-44 shrink-0 bg-[#141814] border-r border-[#2c332d] p-2 space-y-1">
            <button
              type="button"
              data-testid="hardware-tab-audio"
              onClick={() => setTab('audio')}
              className={`w-full px-3 py-2 rounded flex items-center gap-2 font-mono text-xs cursor-pointer transition-colors ${
                tab === 'audio'
                  ? 'bg-[#362717] text-[#ff9f38] border border-[#6e461d]'
                  : 'text-[#a5b0a3] hover:bg-[#1e241e] hover:text-white border border-transparent'
              }`}
            >
              <Volume2 className="w-3.5 h-3.5 shrink-0" />
              <span>Audio</span>
            </button>
            <button
              type="button"
              data-testid="hardware-tab-midi"
              onClick={() => setTab('midi')}
              className={`w-full px-3 py-2 rounded flex items-center gap-2 font-mono text-xs cursor-pointer transition-colors ${
                tab === 'midi'
                  ? 'bg-[#362717] text-[#ff9f38] border border-[#6e461d]'
                  : 'text-[#a5b0a3] hover:bg-[#1e241e] hover:text-white border border-transparent'
              }`}
            >
              <Cable className="w-3.5 h-3.5 shrink-0" />
              <span>MIDI</span>
              {state.midiDevices.length > 0 && (
                <span className="ml-auto text-[10px] tabular-nums opacity-75">
                  {state.midiDevices.length}
                </span>
              )}
            </button>
          </nav>

          {/* Main settings pane */}
          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5 bg-[#181c18]">
            {tab === 'audio' ? (
              <>
                {/* Driver / Device section */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-mono text-[11px] uppercase tracking-wider text-[#b5c0b3]">
                      Audio System
                    </h3>
                    <button
                      type="button"
                      onClick={() => void handleScanAudio()}
                      disabled={scanning}
                      className="px-2.5 py-1 rounded border border-[#3a423a] bg-[#222822] text-[#d5dfd3] hover:border-[#ff9f38] hover:text-[#ff9f38] font-mono text-[10px] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
                      Scan / Authorize Devices
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded border border-[#2c332d] bg-[#1e231e] p-3">
                    <label className="space-y-1">
                      <span className="block font-mono text-[10px] text-[#9aa698]">Input Device</span>
                      <select
                        value={state.audioDriver.inputDeviceId}
                        onChange={(e) =>
                          hardwareIoEngine.updateAudioDriver({ inputDeviceId: e.target.value })
                        }
                        className="w-full bg-[#141814] border border-[#323b32] rounded px-2 py-1.5 font-mono text-xs text-[#edf2e9] focus:outline-none focus:border-[#ff9f38] cursor-pointer"
                      >
                        <option value="default">System Default Input</option>
                        {inputHardware.map((d) => (
                          <option key={d.deviceId} value={d.deviceId}>
                            {d.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="block font-mono text-[10px] text-[#9aa698]">Output Device</span>
                      <select
                        value={state.audioDriver.outputDeviceId}
                        onChange={(e) =>
                          hardwareIoEngine.updateAudioDriver({ outputDeviceId: e.target.value })
                        }
                        className="w-full bg-[#141814] border border-[#323b32] rounded px-2 py-1.5 font-mono text-xs text-[#edf2e9] focus:outline-none focus:border-[#ff9f38] cursor-pointer"
                      >
                        <option value="default">System Default Output</option>
                        {outputHardware.map((d) => (
                          <option key={d.deviceId} value={d.deviceId}>
                            {d.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="block font-mono text-[10px] text-[#9aa698]">Sample Rate</span>
                      <select
                        data-testid="audio-samplerate-select"
                        value={state.audioDriver.sampleRate}
                        onChange={(e) =>
                          hardwareIoEngine.updateAudioDriver({
                            sampleRate: Number(e.target.value) as 44100 | 48000 | 88200 | 96000,
                          })
                        }
                        className="w-full bg-[#141814] border border-[#323b32] rounded px-2 py-1.5 font-mono text-xs text-[#edf2e9] tabular-nums focus:outline-none focus:border-[#ff9f38] cursor-pointer"
                      >
                        {SAMPLE_RATES.map((sr) => (
                          <option key={sr} value={sr}>
                            {(sr / 1000).toFixed(sr % 1000 === 0 ? 0 : 1)} kHz
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="block font-mono text-[10px] text-[#9aa698]">Block Size</span>
                      <select
                        data-testid="audio-buffersize-select"
                        value={state.audioDriver.bufferSize}
                        onChange={(e) =>
                          hardwareIoEngine.updateAudioDriver({
                            bufferSize: Number(e.target.value) as 64 | 128 | 256 | 512 | 1024,
                          })
                        }
                        className="w-full bg-[#141814] border border-[#323b32] rounded px-2 py-1.5 font-mono text-xs text-[#edf2e9] tabular-nums focus:outline-none focus:border-[#ff9f38] cursor-pointer"
                      >
                        {BUFFER_SIZES.map((bs) => (
                          <option key={bs} value={bs}>
                            {bs} samples
                          </option>
                        ))}
                      </select>
                    </label>

                    <div className="sm:col-span-2 pt-1 border-t border-[#2c342c] flex flex-wrap items-center justify-between gap-3 font-mono text-[11px]">
                      <div
                        data-testid="audio-latency-readout"
                        className="flex items-center gap-4 text-[#a9b5a7] tabular-nums"
                      >
                        <span>In: {singleLatency.toFixed(2)} ms</span>
                        <span>Out: {singleLatency.toFixed(2)} ms</span>
                        <span className="text-[#ff9f38]">Roundtrip: {roundtripLatency.toFixed(2)} ms</span>
                      </div>
                      <button
                        type="button"
                        aria-pressed={state.audioDriver.monitoringEnabled}
                        onClick={() =>
                          hardwareIoEngine.updateAudioDriver({
                            monitoringEnabled: !state.audioDriver.monitoringEnabled,
                          })
                        }
                        className={`px-2.5 py-1 rounded border text-[10px] cursor-pointer ${
                          state.audioDriver.monitoringEnabled
                            ? 'border-[#e08b36] bg-[#3b2611] text-[#ffb86b]'
                            : 'border-[#333c34] bg-[#151915] text-[#98a496] hover:text-white'
                        }`}
                      >
                        Input Monitoring: {state.audioDriver.monitoringEnabled ? 'ON' : 'OFF'}
                      </button>
                    </div>
                  </div>
                </section>

                {/* Input Buses */}
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h3 className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-[#b5c0b3]">
                      <Mic className="w-3.5 h-3.5 text-[#7bd3e8]" />
                      Input Busses ({state.audioInputs.length})
                    </h3>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="add-mono-in-btn"
                        onClick={() => hardwareIoEngine.addAudioBus('in', 'mono')}
                        className="px-2 py-1 rounded border border-[#343e34] bg-[#222822] text-[#d5dfd3] hover:border-[#ff9f38] font-mono text-[10px] flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Mono
                      </button>
                      <button
                        type="button"
                        data-testid="add-stereo-in-btn"
                        onClick={() => hardwareIoEngine.addAudioBus('in', 'stereo')}
                        className="px-2 py-1 rounded border border-[#343e34] bg-[#222822] text-[#d5dfd3] hover:border-[#ff9f38] font-mono text-[10px] flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Stereo
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {state.audioInputs.length === 0 ? (
                      <div className="rounded border border-dashed border-[#2f382f] p-3 font-mono text-[11px] text-[#7f8c7d]">
                        No input busses configured. Add a Mono or Stereo input bus above.
                      </div>
                    ) : (
                      state.audioInputs.map(renderBusRow)
                    )}
                  </div>
                </section>

                {/* Output Buses */}
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h3 className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-[#b5c0b3]">
                      <Volume2 className="w-3.5 h-3.5 text-[#ff9f38]" />
                      Output Busses ({state.audioOutputs.length})
                    </h3>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="add-mono-out-btn"
                        onClick={() => hardwareIoEngine.addAudioBus('out', 'mono')}
                        className="px-2 py-1 rounded border border-[#343e34] bg-[#222822] text-[#d5dfd3] hover:border-[#ff9f38] font-mono text-[10px] flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Mono
                      </button>
                      <button
                        type="button"
                        data-testid="add-stereo-out-btn"
                        onClick={() => hardwareIoEngine.addAudioBus('out', 'stereo')}
                        className="px-2 py-1 rounded border border-[#343e34] bg-[#222822] text-[#d5dfd3] hover:border-[#ff9f38] font-mono text-[10px] flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Stereo
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1.5">{state.audioOutputs.map(renderBusRow)}</div>
                </section>
              </>
            ) : (
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 font-mono text-[11px]">
                    <span className="uppercase tracking-wider text-[#b5c0b3]">MIDI Devices</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] ${
                        midiStatus === 'ready'
                          ? 'bg-[#1d2e1a] text-[#b7ef70] border border-[#3f5e36]'
                          : midiStatus === 'denied'
                            ? 'bg-[#361f1c] text-[#f29d8e] border border-[#613630]'
                            : 'bg-[#2a271c] text-[#e6c477] border border-[#544a30]'
                      }`}
                    >
                      {midiStatus === 'ready'
                        ? 'Web MIDI Ready'
                        : midiStatus === 'denied'
                          ? 'Permission Denied'
                          : midiStatus === 'unsupported'
                            ? 'Web MIDI Unavailable'
                            : 'Not Scanned'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => void handleRescanMidi()}
                      disabled={scanning}
                      className="px-2.5 py-1 rounded border border-[#3a423a] bg-[#222822] text-[#d5dfd3] hover:border-[#ff9f38] hover:text-[#ff9f38] font-mono text-[10px] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
                      Rescan MIDI
                    </button>
                    <button
                      type="button"
                      data-testid="add-virtual-midi-in-btn"
                      onClick={() => hardwareIoEngine.addVirtualMidiDevice('in')}
                      className="px-2 py-1 rounded border border-[#345963] bg-[#1a272b] text-[#7bd3e8] hover:bg-[#22343a] font-mono text-[10px] flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Virtual In
                    </button>
                    <button
                      type="button"
                      data-testid="add-virtual-midi-out-btn"
                      onClick={() => hardwareIoEngine.addVirtualMidiDevice('out')}
                      className="px-2 py-1 rounded border border-[#4a3b64] bg-[#241e2f] text-[#c9a6f7] hover:bg-[#312840] font-mono text-[10px] flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Virtual Out
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {state.midiDevices.length === 0 ? (
                    <div className="rounded border border-dashed border-[#303830] p-4 font-mono text-xs text-[#8b988a] space-y-1.5">
                      <p>No hardware MIDI ports detected.</p>
                      <p className="text-[10px] text-[#738072]">
                        Connect a USB MIDI controller and click Rescan MIDI, or add a Virtual In/Out device to pre-configure routing.
                      </p>
                    </div>
                  ) : (
                    state.midiDevices.map(renderMidiDeviceCard)
                  )}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});
HardwareIoPanel.displayName = 'HardwareIoPanel';
