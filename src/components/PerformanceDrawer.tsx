import React, { useMemo, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  FileCode2,
  Play,
  Radio,
  Sliders,
  Trash2,
  X,
} from 'lucide-react';
import type {
  LaunchQuantization,
  LoopNode,
  MetronomeConfig,
  MidiMapping,
  MidiMappingTarget,
  SceneSnapshot,
  TimeSignature,
} from '../types/loop';
import {
  LAUNCH_QUANTIZATION_OPTIONS,
  TIME_SIGNATURES,
  formatMidiTargetLabel,
} from '../utils/dawMath';

interface PerformanceDrawerProps {
  open: boolean;
  onClose: () => void;
  timeSignature: TimeSignature;
  onChangeTimeSignature: (sig: TimeSignature) => void;
  swing: number;
  onChangeSwing: (swing: number) => void;
  launchQuantization: LaunchQuantization;
  onChangeLaunchQuantization: (q: LaunchQuantization) => void;
  metronome: MetronomeConfig;
  onChangeMetronome: (patch: Partial<MetronomeConfig>) => void;
  metronomeFlash: boolean;
  crossfader: number;
  onChangeCrossfader: (value: number) => void;
  scenes: SceneSnapshot[];
  activeSceneId: string | null;
  onSaveScene: (name: string) => void;
  onLaunchScene: (sceneId: string) => void;
  onDeleteScene: (sceneId: string) => void;
  onPrevScene: () => void;
  onNextScene: () => void;
  midiMappings: MidiMapping[];
  learningTarget: MidiMappingTarget | null;
  onStartMidiLearn: (target: MidiMappingTarget | null) => void;
  onDeleteMidiMapping: (mappingId: string) => void;
  onClearMidiMappings: () => void;
  selectedNode: LoopNode | null;
  loops: LoopNode[];
  onExportWav: (bars: number) => void;
  onExportYaml: () => void;
  isExportingWav: boolean;
}

const BASE_LEARN_TARGETS: ReadonlyArray<{ label: string; target: MidiMappingTarget }> = [
  { label: 'Play/Pause', target: { type: 'transportPlayStop' } },
  { label: 'Stop', target: { type: 'transportStop' } },
  { label: 'Tempo', target: { type: 'tempo' } },
  { label: 'Crossfader', target: { type: 'crossfader' } },
  { label: 'Metronome', target: { type: 'metronomeToggle' } },
];

export const PerformanceDrawer: React.FC<PerformanceDrawerProps> = React.memo(({
  open,
  onClose,
  timeSignature,
  onChangeTimeSignature,
  swing,
  onChangeSwing,
  launchQuantization,
  onChangeLaunchQuantization,
  metronome,
  onChangeMetronome,
  metronomeFlash,
  crossfader,
  onChangeCrossfader,
  scenes,
  activeSceneId,
  onSaveScene,
  onLaunchScene,
  onDeleteScene,
  onPrevScene,
  onNextScene,
  midiMappings,
  learningTarget,
  onStartMidiLearn,
  onDeleteMidiMapping,
  onClearMidiMappings,
  selectedNode,
  loops,
  onExportWav,
  onExportYaml,
  isExportingWav,
}) => {
  const [sceneDraftName, setSceneDraftName] = useState('');
  const [bounceBars, setBounceBars] = useState(4);

  const selectedNodeId = selectedNode?.id ?? null;
  const learnTargets = useMemo<ReadonlyArray<{ label: string; target: MidiMappingTarget }>>(
    () =>
      selectedNodeId
        ? [
            ...BASE_LEARN_TARGETS,
            { label: 'Gain Node', target: { type: 'nodeGain' as const, nodeId: selectedNodeId } },
          ]
        : BASE_LEARN_TARGETS,
    [selectedNodeId],
  );

  if (!open) return null;

  const isTargetLearning = (t: MidiMappingTarget): boolean => {
    if (!learningTarget) return false;
    if (learningTarget.type !== t.type) return false;
    if ('nodeId' in learningTarget && 'nodeId' in t) return learningTarget.nodeId === t.nodeId;
    if ('sceneId' in learningTarget && 'sceneId' in t) return learningTarget.sceneId === t.sceneId;
    return true;
  };

  const toggleLearn = (target: MidiMappingTarget) => {
    if (isTargetLearning(target)) {
      onStartMidiLearn(null);
    } else {
      onStartMidiLearn(target);
    }
  };

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 z-30 bg-black/40 lg:hidden"
      />
      <aside
        data-testid="performance-drawer"
        className="fixed top-[calc(2.75rem+env(safe-area-inset-top))] sm:top-[calc(3.25rem+env(safe-area-inset-top))] left-0 bottom-[calc(2.75rem+env(safe-area-inset-bottom))] sm:bottom-[calc(3rem+env(safe-area-inset-bottom))] z-40 w-[308px] max-w-[90vw] pl-[env(safe-area-inset-left)] flex flex-col bg-[#131813]/96 border-r border-[#2a3428] shadow-[12px_0_32px_rgba(0,0,0,0.45)] overflow-y-auto overscroll-contain-panel"
      >
      <div className="sticky top-0 z-10 flex items-center justify-between px-3.5 py-2.5 bg-[#131813] border-b border-[#252e23]">
        <div className="flex items-center gap-2">
          <Sliders className="w-3.5 h-3.5 text-[#b7ef70]" />
          <h2 className="text-xs font-medium tracking-[0.04em] text-[#edf3e8]">Performance</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close performance panel"
          className="p-1 rounded text-[#8f9c88] hover:text-[#edf3e8] hover:bg-[#1f281d] cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-3.5 space-y-4 text-[11px]">
        {/* Timing & Groove */}
        <section className="space-y-2.5">
          <div className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-[#83917c]">
            Timing &amp; Groove
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[10px] text-[#9aa893]">Time Sig</span>
              <select
                data-testid="time-signature-select"
                value={timeSignature}
                onChange={(e) => onChangeTimeSignature(e.target.value as TimeSignature)}
                className="w-full h-7 rounded-md bg-[#192018] border border-[#2d382a] px-2 font-mono text-[11px] text-[#e7eee2] focus:outline-none focus:border-[#b7ef70]"
              >
                {TIME_SIGNATURES.map((sig) => (
                  <option key={sig} value={sig}>
                    {sig}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#9aa893]">Launch Quant</span>
              <select
                data-testid="launch-quantization-select"
                value={launchQuantization}
                onChange={(e) => onChangeLaunchQuantization(e.target.value as LaunchQuantization)}
                className="w-full h-7 rounded-md bg-[#192018] border border-[#2d382a] px-2 font-mono text-[11px] text-[#e7eee2] focus:outline-none focus:border-[#b7ef70]"
              >
                {LAUNCH_QUANTIZATION_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <div className="flex justify-between text-[10px] text-[#9aa893]">
              <span>Swing</span>
              <span className="font-mono text-[#d8e3d1]">{Math.round(swing * 100)}%</span>
            </div>
            <input
              data-testid="swing-slider"
              type="range"
              min={0}
              max={0.75}
              step={0.01}
              value={swing}
              onChange={(e) => onChangeSwing(Number(e.target.value))}
              className="w-full accent-[#b7ef70]"
            />
          </label>
        </section>

        {/* Metronome & Count-in */}
        <section className="space-y-2.5 pt-3 border-t border-[#222b20]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-[#83917c]">
                Metronome
              </span>
              <span
                data-testid="metronome-flash-led"
                className={`w-2 h-2 rounded-full transition-colors duration-75 ${
                  metronomeFlash
                    ? 'bg-[#b7ef70] shadow-[0_0_8px_rgba(183,239,112,0.9)]'
                    : 'bg-[#2e382b]'
                }`}
              />
            </div>
            <button
              type="button"
              data-testid="metronome-drawer-toggle"
              aria-pressed={metronome.enabled}
              onClick={() => onChangeMetronome({ enabled: !metronome.enabled })}
              className={`px-2 py-0.5 rounded font-mono text-[10px] border cursor-pointer ${
                metronome.enabled
                  ? 'bg-[#25361f] border-[#6ca34a] text-[#cdf59d]'
                  : 'bg-[#192018] border-[#2d382a] text-[#98a691]'
              }`}
            >
              {metronome.enabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 items-center">
            <label className="space-y-1">
              <span className="text-[10px] text-[#9aa893]">Count-in</span>
              <select
                data-testid="count-in-select"
                value={metronome.countInBars}
                onChange={(e) =>
                  onChangeMetronome({ countInBars: Number(e.target.value) as 0 | 1 | 2 | 4 })
                }
                className="w-full h-7 rounded-md bg-[#192018] border border-[#2d382a] px-2 font-mono text-[11px] text-[#e7eee2]"
              >
                <option value={0}>Off</option>
                <option value={1}>1 bar</option>
                <option value={2}>2 bars</option>
                <option value={4}>4 bars</option>
              </select>
            </label>
            <label className="flex items-center gap-2 pt-4 text-[10px] text-[#c3ceb9] cursor-pointer">
              <input
                type="checkbox"
                checked={metronome.accent}
                onChange={(e) => onChangeMetronome({ accent: e.target.checked })}
                className="accent-[#b7ef70]"
              />
              Accent Beat 1
            </label>
          </div>

          <label className="block space-y-1">
            <div className="flex justify-between text-[10px] text-[#9aa893]">
              <span>Click Volume</span>
              <span className="font-mono text-[#d8e3d1]">{Math.round(metronome.volume * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={metronome.volume}
              onChange={(e) => onChangeMetronome({ volume: Number(e.target.value) })}
              className="w-full accent-[#b7ef70]"
            />
          </label>
        </section>

        {/* Crossfader A/B */}
        <section className="space-y-2 pt-3 border-t border-[#222b20]">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-[#83917c]">
              Crossfader A / B
            </span>
            <button
              type="button"
              onClick={() => onChangeCrossfader(0.5)}
              className="font-mono text-[9.5px] text-[#9aa893] hover:text-[#e7eee2] cursor-pointer"
            >
              Center
            </button>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10px] font-semibold text-[#7bd3e8]">A</span>
            <input
              data-testid="crossfader-slider"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={crossfader}
              onChange={(e) => onChangeCrossfader(Number(e.target.value))}
              className="flex-1 accent-[#b7ef70]"
            />
            <span className="font-mono text-[10px] font-semibold text-[#f2a66d]">B</span>
          </div>
        </section>

        {/* Scenes / Snapshots */}
        <section className="space-y-2 pt-3 border-t border-[#222b20]">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-[#83917c]">
              Scenes ({scenes.length})
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onPrevScene}
                disabled={scenes.length === 0}
                title="Previous scene ([)"
                className="p-1 rounded bg-[#192018] border border-[#2d382a] text-[#b4c2ac] hover:text-[#edf3e8] disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={onNextScene}
                disabled={scenes.length === 0}
                title="Next scene (])"
                className="p-1 rounded bg-[#192018] border border-[#2d382a] text-[#b4c2ac] hover:text-[#edf3e8] disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="w-3 h-3" />
              </button>
            </div>
          </div>

          <div className="flex gap-1.5">
            <input
              data-testid="scene-name-input"
              type="text"
              value={sceneDraftName}
              onChange={(e) => setSceneDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  onSaveScene(sceneDraftName.trim() || `Scene ${scenes.length + 1}`);
                  setSceneDraftName('');
                }
              }}
              placeholder={`Scene ${scenes.length + 1}`}
              className="flex-1 h-7 rounded-md bg-[#192018] border border-[#2d382a] px-2 text-[11px] text-[#e7eee2] placeholder:text-[#63705d] focus:outline-none focus:border-[#b7ef70]"
            />
            <button
              type="button"
              data-testid="save-scene-btn"
              onClick={() => {
                onSaveScene(sceneDraftName.trim() || `Scene ${scenes.length + 1}`);
                setSceneDraftName('');
              }}
              className="h-7 px-2.5 rounded-md bg-[#23331e] border border-[#49693b] text-[#d5f5b0] hover:bg-[#2b4024] flex items-center gap-1 cursor-pointer"
            >
              <Camera className="w-3 h-3" />
              Save
            </button>
          </div>

          {scenes.length === 0 ? (
            <p className="text-[10px] text-[#707d6a]">
              Save a snapshot to capture node gain, position, crossfade, and FX states.
            </p>
          ) : (
            <ul className="space-y-1">
              {scenes.map((sc) => {
                const isActive = sc.id === activeSceneId;
                return (
                  <li
                    key={sc.id}
                    className={`flex items-center gap-1.5 rounded-md border px-2 py-1 ${
                      isActive
                        ? 'bg-[#22321d] border-[#5f8f47] text-[#e9f7da]'
                        : 'bg-[#192018] border-[#283226] text-[#c7d3bf]'
                    }`}
                  >
                    <button
                      type="button"
                      data-testid={`launch-scene-${sc.id}`}
                      onClick={() => onLaunchScene(sc.id)}
                      className="flex-1 flex items-center gap-1.5 text-left truncate cursor-pointer"
                    >
                      <Play className="w-3 h-3 text-[#b7ef70] shrink-0" />
                      <span className="truncate">{sc.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteScene(sc.id)}
                      aria-label={`Delete scene ${sc.name}`}
                      className="p-0.5 text-[#7a8774] hover:text-[#f29b9b] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* MIDI Learn */}
        <section className="space-y-2 pt-3 border-t border-[#222b20]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Radio className={`w-3 h-3 ${learningTarget ? 'text-[#f0c96d]' : 'text-[#83917c]'}`} />
              <span className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-[#83917c]">
                MIDI Learn
              </span>
            </div>
            {midiMappings.length > 0 && (
              <button
                type="button"
                onClick={onClearMidiMappings}
                className="font-mono text-[9.5px] text-[#c48d8d] hover:text-[#f2b3b3] cursor-pointer"
              >
                Clear All
              </button>
            )}
          </div>

          {learningTarget && (
            <div className="rounded-md bg-[#2c2514] border border-[#8c702d] px-2 py-1.5 text-[10px] text-[#f5de9a]">
              Move a MIDI CC knob or press a note to bind:{' '}
              <strong>{formatMidiTargetLabel(learningTarget, loops, scenes)}</strong>
            </div>
          )}

          <div className="grid grid-cols-2 gap-1">
            {learnTargets.map((item) => {
              const active = isTargetLearning(item.target);
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => toggleLearn(item.target)}
                  className={`h-6 rounded border px-1.5 font-mono text-[9.5px] truncate cursor-pointer ${
                    active
                      ? 'bg-[#362c14] border-[#d6ab45] text-[#fae6aa]'
                      : 'bg-[#192018] border-[#2d382a] text-[#aebca6] hover:text-[#edf3e8]'
                  }`}
                >
                  {active ? 'Listening…' : item.label}
                </button>
              );
            })}
          </div>

          {midiMappings.length > 0 && (
            <ul className="space-y-1 max-h-28 overflow-y-auto">
              {midiMappings.map((m) => (
                <li
                  key={m.id}
                  className="flex items-center justify-between gap-1 rounded bg-[#181f17] border border-[#252e23] px-2 py-1 font-mono text-[9.5px]"
                >
                  <span className="truncate text-[#cdd8c6]">
                    {m.messageType.toUpperCase()} {m.number} →{' '}
                    {formatMidiTargetLabel(m.target, loops, scenes)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onDeleteMidiMapping(m.id)}
                    aria-label="Remove MIDI mapping"
                    className="text-[#7a8774] hover:text-[#f29b9b] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Export / Render */}
        <section className="space-y-2 pt-3 border-t border-[#222b20]">
          <div className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-[#83917c]">
            Export / Render
          </div>
          <div className="flex items-center gap-1.5">
            <select
              data-testid="bounce-bars-select"
              value={bounceBars}
              onChange={(e) => setBounceBars(Number(e.target.value))}
              className="h-7 rounded-md bg-[#192018] border border-[#2d382a] px-2 font-mono text-[11px] text-[#e7eee2]"
            >
              <option value={1}>1 bar</option>
              <option value={2}>2 bars</option>
              <option value={4}>4 bars</option>
              <option value={8}>8 bars</option>
              <option value={16}>16 bars</option>
            </select>
            <button
              type="button"
              data-testid="export-wav-btn"
              disabled={isExportingWav}
              onClick={() => onExportWav(bounceBars)}
              className="flex-1 h-7 rounded-md bg-[#1b2c31] border border-[#3d6c78] text-[#c7eef7] hover:bg-[#22383e] disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              {isExportingWav ? 'Rendering…' : 'Bounce WAV'}
            </button>
          </div>
          <button
            type="button"
            data-testid="export-yaml-btn"
            onClick={onExportYaml}
            className="w-full h-7 rounded-md bg-[#192018] border border-[#2d382a] text-[#d5dfd0] hover:bg-[#222c20] flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <FileCode2 className="w-3 h-3 text-[#b7ef70]" />
            Export Canvas YAML
          </button>
        </section>
      </div>
      </aside>
    </>
  );
});
PerformanceDrawer.displayName = 'PerformanceDrawer';
