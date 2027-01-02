import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  AudioWaveform,
  Music,
  Spline,
  Play,
  Square,
  Trash2,
  Save,
  FilePlus2,
  Upload,
  Plus,
  Download,
  FlipHorizontal2,
  ChevronUp,
  ChevronDown,
  AlignJustify,
  TrendingUp,
  Triangle,
  Activity,
  Minus,
  Mic,
} from 'lucide-react';
import type {
  AudioLoopData,
  CurvePoint,
  LoopNode,
  MidiLoopData,
  MidiNoteEvent,
  MidiWaveType,
} from '../types/loop';
import type { CurveClipFile, LibraryClipEntry, LibraryClipKind } from '../types/hardware';
import {
  deleteCanvasAsset,
  fetchCanvasLibrary,
  fetchCurveClip,
  getCanvasAssetUrl,
  saveCurveClip,
  uploadCanvasAssetBytes,
} from '../utils/workspaceApi';
import {
  encodeMidiFile,
  midiPitchToName,
  parseMidiFile,
  quantizeMidiNotes,
} from '../utils/midiCodec';
import { clamp01, normalizeCurvePoints } from '../utils/loopMath';
import { encodeWavPcm16, extractWaveformPeaks } from '../utils/wavCodec';
import { synthEngine } from '../audio/synthEngine';
import { hardwareIoEngine } from '../audio/hardwareIoEngine';

interface LibrariesPanelProps {
  open: boolean;
  initialTab?: LibraryClipKind;
  folderName: string;
  bpm: number;
  loops: LoopNode[];
  selectedLoopId: string | null;
  onClose: () => void;
  onLoadClipIntoLoop: (
    loopId: string,
    payload:
      | { kind: 'audio'; audio: AudioLoopData }
      | { kind: 'midi'; midi: MidiLoopData }
      | { kind: 'curve'; points: CurvePoint[] },
  ) => void;
}

const WAVE_OPTIONS: MidiWaveType[] = ['sine', 'triangle', 'sawtooth', 'square'];
const GRID_STEPS = 16;
const VISIBLE_ROWS = 12;

const CURVE_PRESETS: Record<'ramp' | 'arch' | 'sine' | 'flat', CurvePoint[]> = {
  ramp: [
    { id: 'r-0', x: 0, y: 0 },
    { id: 'r-1', x: 1, y: 1 },
  ],
  arch: [
    { id: 'a-0', x: 0, y: 0 },
    { id: 'a-1', x: 0.5, y: 1 },
    { id: 'a-2', x: 1, y: 0 },
  ],
  sine: [
    { id: 's-0', x: 0, y: 0.5 },
    { id: 's-1', x: 0.25, y: 1 },
    { id: 's-2', x: 0.5, y: 0.5 },
    { id: 's-3', x: 0.75, y: 0 },
    { id: 's-4', x: 1, y: 0.5 },
  ],
  flat: [
    { id: 'f-0', x: 0, y: 0.5 },
    { id: 'f-1', x: 1, y: 0.5 },
  ],
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const LibrariesPanel: React.FC<LibrariesPanelProps> = ({
  open,
  initialTab = 'audio',
  folderName,
  bpm,
  loops,
  selectedLoopId,
  onClose,
  onLoadClipIntoLoop,
}) => {
  const [tab, setTab] = useState<LibraryClipKind>(initialTab);
  const [entries, setEntries] = useState<LibraryClipEntry[]>([]);
  const [selectedAssetPath, setSelectedAssetPath] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [newFileName, setNewFileName] = useState('');
  const [targetLoopId, setTargetLoopId] = useState<string>('');
  const [previewPlayingPath, setPreviewPlayingPath] = useState<string | null>(null);

  // Audio editor state
  const [audioDraft, setAudioDraft] = useState<AudioLoopData>({
    assetPath: null,
    fileName: null,
    originalDurationSec: 0,
    trimStart: 0,
    trimEnd: 1,
    reverse: false,
    stretchRatio: 1,
    pitchSemitones: 0,
    fadeInSec: 0.01,
    fadeOutSec: 0.02,
    waveformPeaks: [],
  });
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const recordRef = useRef<{
    stream: MediaStream;
    source: MediaStreamAudioSourceNode;
    processor: ScriptProcessorNode;
    chunks: Float32Array[];
    sampleRate: number;
  } | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement>(null);
  const waveDragRef = useRef<'start' | 'end' | null>(null);

  // MIDI editor state
  const [midiDraft, setMidiDraft] = useState<MidiLoopData>({
    assetPath: null,
    fileName: null,
    wave: 'triangle',
    transpose: 0,
    stretchRatio: 1,
    lengthBeats: 4,
    notes: [],
  });
  const [midiBasePitch, setMidiBasePitch] = useState(60);

  // Curve editor state
  const [curveName, setCurveName] = useState('Curve');
  const [curvePoints, setCurvePoints] = useState<CurvePoint[]>([]);
  const [selectedCurvePtId, setSelectedCurvePtId] = useState<string | null>(null);
  const curveSvgRef = useRef<SVGSVGElement>(null);
  const curveDragIdRef = useRef<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const midiPreviewTimerRef = useRef<number[]>([]);

  const stopAllPreviews = () => {
    synthEngine.stopAudioLoop('__library_preview__');
    midiPreviewTimerRef.current.forEach((t) => window.clearTimeout(t));
    midiPreviewTimerRef.current = [];
    setPreviewPlayingPath(null);
  };

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    } else {
      stopAllPreviews();
    }
  }, [open, initialTab]);

  useEffect(() => {
    return () => {
      stopAllPreviews();
      if (recordRef.current) {
        recordRef.current.processor.disconnect();
        recordRef.current.source.disconnect();
        recordRef.current.stream.getTracks().forEach((t) => t.stop());
        recordRef.current = null;
      }
    };
  }, []);

  const loadLibrary = async (keepSelection?: string | null) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await fetchCanvasLibrary(folderName);
      setEntries(list);
      const tabItems = list.filter((e) => e.kind === tab);
      if (keepSelection && tabItems.some((e) => e.assetPath === keepSelection)) {
        setSelectedAssetPath(keepSelection);
      } else {
        setSelectedAssetPath(tabItems[0]?.assetPath ?? null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load library');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void loadLibrary(selectedAssetPath);
  }, [open, folderName]);

  // Keep selected clip synced when switching tabs
  useEffect(() => {
    if (!open) return;
    stopAllPreviews();
    setStatusMsg(null);
    setErrorMsg(null);
    const items = entries.filter((e) => e.kind === tab);
    if (!items.some((e) => e.assetPath === selectedAssetPath)) {
      setSelectedAssetPath(items[0]?.assetPath ?? null);
    }
  }, [tab, entries, open]);

  // Sync default compatible target loop for "Load into Loop"
  useEffect(() => {
    const compatible = loops.filter((l) => l.kind === tab);
    if (selectedLoopId && compatible.some((l) => l.id === selectedLoopId)) {
      setTargetLoopId(selectedLoopId);
    } else if (compatible[0]) {
      setTargetLoopId(compatible[0].id);
    } else {
      setTargetLoopId('');
    }
  }, [tab, loops, selectedLoopId]);

  const selectedEntry = entries.find((e) => e.assetPath === selectedAssetPath) ?? null;

  // Load clip payload into editor whenever selected entry changes
  useEffect(() => {
    if (!open || !selectedEntry) return;
    let active = true;
    setErrorMsg(null);
    setStatusMsg(null);
    setNewFileName(selectedEntry.fileName.replace(/(\.curve)?\.[^.]+$/, '') + '-copy');

    if (selectedEntry.kind === 'audio') {
      void synthEngine.fetchFreshAudioBuffer(folderName, selectedEntry.assetPath).then((buf) => {
        if (!active || !buf) return;
        setAudioDraft({
          assetPath: selectedEntry.assetPath,
          fileName: selectedEntry.fileName,
          originalDurationSec: Number(buf.duration.toFixed(4)),
          trimStart: 0,
          trimEnd: 1,
          reverse: false,
          stretchRatio: 1,
          pitchSemitones: 0,
          fadeInSec: 0.01,
          fadeOutSec: 0.02,
          waveformPeaks: extractWaveformPeaks(buf.getChannelData(0), 128),
        });
      });
    } else if (selectedEntry.kind === 'midi') {
      void fetch(getCanvasAssetUrl(folderName, selectedEntry.assetPath), { cache: 'no-store' })
        .then((res) => res.arrayBuffer())
        .then((buf) => {
          if (!active) return;
          const parsed = parseMidiFile(new Uint8Array(buf));
          setMidiDraft({
            assetPath: selectedEntry.assetPath,
            fileName: selectedEntry.fileName,
            wave: 'triangle',
            transpose: 0,
            stretchRatio: 1,
            lengthBeats: parsed.lengthBeats,
            notes: parsed.notes,
          });
          if (parsed.notes.length > 0) {
            const minPitch = Math.min(...parsed.notes.map((n) => n.pitch));
            setMidiBasePitch(Math.max(24, Math.min(96, Math.floor(minPitch / 12) * 12)));
          }
        })
        .catch(() => {
          if (active) setErrorMsg('Could not parse MIDI file');
        });
    } else if (selectedEntry.kind === 'curve') {
      void fetchCurveClip(folderName, selectedEntry.assetPath)
        .then((clip) => {
          if (!active) return;
          setCurveName(clip.name || selectedEntry.fileName.replace(/\.curve\.json$/i, ''));
          setCurvePoints(normalizeCurvePoints(clip.points || []));
          setSelectedCurvePtId(null);
        })
        .catch(() => {
          if (active) setErrorMsg('Could not read curve clip');
        });
    }

    return () => {
      active = false;
    };
  }, [open, folderName, selectedEntry?.assetPath]);

  // Draw waveform canvas in Audio editor
  useEffect(() => {
    if (!open || tab !== 'audio') return;
    const canvas = waveCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#111611';
    ctx.fillRect(0, 0, w, h);

    const peaks = audioDraft.waveformPeaks ?? [];
    if (peaks.length === 0) {
      ctx.strokeStyle = '#2d372c';
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();
      return;
    }

    const trimStartX = audioDraft.trimStart * w;
    const trimEndX = audioDraft.trimEnd * w;
    ctx.fillStyle = 'rgba(123, 211, 232, 0.1)';
    ctx.fillRect(trimStartX, 0, Math.max(2, trimEndX - trimStartX), h);

    const barW = w / peaks.length;
    for (let i = 0; i < peaks.length; i++) {
      const sampleIdx = audioDraft.reverse ? peaks.length - 1 - i : i;
      const amp = peaks[sampleIdx] ?? 0;
      const x = i * barW;
      const barH = Math.max(2, amp * (h - 14));
      const inSel = x + barW >= trimStartX && x <= trimEndX;
      ctx.fillStyle = inSel ? '#7bd3e8' : '#3a484a';
      ctx.fillRect(x + 0.5, (h - barH) / 2, Math.max(1, barW - 1), barH);
    }

    ctx.fillStyle = 'rgba(12, 16, 12, 0.58)';
    ctx.fillRect(0, 0, trimStartX, h);
    ctx.fillRect(trimEndX, 0, Math.max(0, w - trimEndX), h);

    ctx.fillStyle = '#e7f8fc';
    ctx.fillRect(Math.max(0, trimStartX - 1), 0, 2, h);
    ctx.fillRect(Math.min(w - 2, trimEndX - 1), 0, 2, h);
  }, [open, tab, audioDraft.waveformPeaks, audioDraft.trimStart, audioDraft.trimEnd, audioDraft.reverse]);

  if (!open) return null;

  const filteredEntries = entries.filter((e) => e.kind === tab);
  const compatibleLoops = loops.filter((l) => l.kind === tab);
  const audioCount = entries.filter((e) => e.kind === 'audio').length;
  const midiCount = entries.filter((e) => e.kind === 'midi').length;
  const curveCount = entries.filter((e) => e.kind === 'curve').length;

  const handlePreviewEntry = async (entry: LibraryClipEntry) => {
    if (previewPlayingPath === entry.assetPath) {
      stopAllPreviews();
      return;
    }
    stopAllPreviews();
    synthEngine.ensureContext();
    setPreviewPlayingPath(entry.assetPath);

    if (entry.kind === 'audio') {
      const buf = await synthEngine.loadAudioAsset(folderName, entry.assetPath);
      if (!buf) {
        setPreviewPlayingPath(null);
        return;
      }
      const data: AudioLoopData =
        selectedEntry?.assetPath === entry.assetPath
          ? audioDraft
          : {
              assetPath: entry.assetPath,
              fileName: entry.fileName,
              originalDurationSec: buf.duration,
              trimStart: 0,
              trimEnd: 1,
              reverse: false,
              stretchRatio: 1,
              pitchSemitones: 0,
              fadeInSec: 0.01,
              fadeOutSec: 0.02,
            };
      synthEngine.startAudioLoop('__library_preview__', folderName, data, 0.85, 0);
    } else if (entry.kind === 'midi') {
      let notes = midiDraft.notes;
      let lenBeats = midiDraft.lengthBeats;
      let wave = midiDraft.wave;
      let transpose = midiDraft.transpose;
      if (selectedEntry?.assetPath !== entry.assetPath) {
        try {
          const res = await fetch(getCanvasAssetUrl(folderName, entry.assetPath));
          const parsed = parseMidiFile(new Uint8Array(await res.arrayBuffer()));
          notes = parsed.notes;
          lenBeats = parsed.lengthBeats;
          wave = 'triangle';
          transpose = 0;
        } catch {
          setPreviewPlayingPath(null);
          return;
        }
      }
      const secPerBeat = 60 / Math.max(40, bpm);
      for (const n of notes) {
        const delayMs = Math.max(0, Math.round(n.startBeat * secPerBeat * 1000));
        const durSec = Math.max(0.08, n.durationBeats * secPerBeat);
        const timer = window.setTimeout(() => {
          synthEngine.triggerMidiNote(n.pitch + transpose, durSec, n.velocity, wave, 0.78);
        }, delayMs);
        midiPreviewTimerRef.current.push(timer);
      }
      const endTimer = window.setTimeout(() => {
        setPreviewPlayingPath(null);
      }, Math.max(400, Math.round(lenBeats * secPerBeat * 1000) + 120));
      midiPreviewTimerRef.current.push(endTimer);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const category = tab === 'audio' ? 'audio' : tab === 'midi' ? 'midi' : 'curves';
      const uploaded = await uploadCanvasAssetBytes(folderName, category, file.name, bytes);
      if (tab === 'audio') {
        await synthEngine.fetchFreshAudioBuffer(folderName, uploaded.assetPath);
      }
      await loadLibrary(uploaded.assetPath);
      setStatusMsg(`Imported ${uploaded.fileName}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateNewClip = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const stamp = Date.now().toString(36).slice(-4);
      if (tab === 'midi') {
        const name = `pattern-${stamp}.mid`;
        const notes: MidiNoteEvent[] = [
          { id: 'n-0', pitch: 60, startBeat: 0, durationBeats: 0.5, velocity: 0.85 },
          { id: 'n-1', pitch: 64, startBeat: 1, durationBeats: 0.5, velocity: 0.82 },
          { id: 'n-2', pitch: 67, startBeat: 2, durationBeats: 0.5, velocity: 0.82 },
        ];
        const uploaded = await uploadCanvasAssetBytes(folderName, 'midi', name, encodeMidiFile(notes, bpm, 480));
        await loadLibrary(uploaded.assetPath);
        setStatusMsg(`Created ${uploaded.fileName}`);
      } else if (tab === 'curve') {
        const name = `curve-${stamp}.curve.json`;
        const clip: CurveClipFile = {
          schema: 'qwnsr-curve/1',
          name: `Curve ${stamp}`,
          points: CURVE_PRESETS.ramp.map((p, i) => ({ ...p, id: `p-${i}` })),
        };
        const uploaded = await saveCurveClip(folderName, name, clip);
        await loadLibrary(uploaded.assetPath);
        setStatusMsg(`Created ${uploaded.fileName}`);
      } else {
        // Blank short audio clip (1 second silent/sine cue) ready for recording or editing
        const sr = 22050;
        const samples = new Float32Array(sr);
        for (let i = 0; i < sr; i++) {
          const env = Math.exp(-(i / sr) * 4.5);
          samples[i] = Math.sin((2 * Math.PI * 330 * i) / sr) * env * 0.4;
        }
        const name = `clip-${stamp}.wav`;
        const uploaded = await uploadCanvasAssetBytes(folderName, 'audio', name, encodeWavPcm16([samples], sr));
        await synthEngine.fetchFreshAudioBuffer(folderName, uploaded.assetPath);
        await loadLibrary(uploaded.assetPath);
        setStatusMsg(`Created ${uploaded.fileName}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not create clip');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteEntry = async (entry: LibraryClipEntry) => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      stopAllPreviews();
      await deleteCanvasAsset(folderName, entry.category, entry.fileName);
      if (entry.kind === 'audio') {
        synthEngine.invalidateAudioCache(folderName, entry.assetPath);
      }
      await loadLibrary(null);
      setStatusMsg(`Deleted ${entry.fileName}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveToSource = async () => {
    if (!selectedEntry) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      if (selectedEntry.kind === 'audio' && audioDraft.assetPath) {
        const saved = await synthEngine.saveEditedAudioAsset(
          folderName,
          audioDraft.assetPath,
          selectedEntry.category === 'recordings' ? 'recordings' : 'audio',
          selectedEntry.fileName,
          {
            trimStart: audioDraft.trimStart,
            trimEnd: audioDraft.trimEnd,
            reverse: audioDraft.reverse,
            fadeInSec: audioDraft.fadeInSec,
            fadeOutSec: audioDraft.fadeOutSec,
          },
        );
        if (saved) {
          setAudioDraft((prev) => ({
            ...prev,
            assetPath: saved.assetPath,
            fileName: saved.fileName,
            originalDurationSec: saved.originalDurationSec,
            trimStart: 0,
            trimEnd: 1,
            reverse: false,
            waveformPeaks: saved.waveformPeaks,
          }));
          await loadLibrary(saved.assetPath);
          setStatusMsg(`Saved to ${saved.fileName}`);
        }
      } else if (selectedEntry.kind === 'midi') {
        const bytes = encodeMidiFile(midiDraft.notes, bpm, 480);
        const uploaded = await uploadCanvasAssetBytes(folderName, 'midi', selectedEntry.fileName, bytes);
        await loadLibrary(uploaded.assetPath);
        setStatusMsg(`Saved to ${uploaded.fileName}`);
      } else if (selectedEntry.kind === 'curve') {
        const clip: CurveClipFile = {
          schema: 'qwnsr-curve/1',
          name: curveName.trim() || selectedEntry.fileName.replace(/\.curve\.json$/i, ''),
          points: normalizeCurvePoints(curvePoints),
        };
        const uploaded = await saveCurveClip(folderName, selectedEntry.fileName, clip);
        await loadLibrary(uploaded.assetPath);
        setStatusMsg(`Saved to ${uploaded.fileName}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAsNew = async () => {
    const cleanBase = newFileName.trim().replace(/[^a-zA-Z0-9._-]+/g, '-') || `${tab}-clip-${Date.now().toString(36).slice(-4)}`;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      if (tab === 'audio' && audioDraft.assetPath) {
        const targetName = cleanBase.toLowerCase().endsWith('.wav') ? cleanBase : `${cleanBase}.wav`;
        const saved = await synthEngine.saveEditedAudioAsset(
          folderName,
          audioDraft.assetPath,
          'audio',
          targetName,
          {
            trimStart: audioDraft.trimStart,
            trimEnd: audioDraft.trimEnd,
            reverse: audioDraft.reverse,
            fadeInSec: audioDraft.fadeInSec,
            fadeOutSec: audioDraft.fadeOutSec,
          },
        );
        if (saved) {
          await loadLibrary(saved.assetPath);
          setStatusMsg(`Saved new file ${saved.fileName}`);
        }
      } else if (tab === 'midi') {
        const targetName = cleanBase.toLowerCase().endsWith('.mid') ? cleanBase : `${cleanBase}.mid`;
        const bytes = encodeMidiFile(midiDraft.notes, bpm, 480);
        const uploaded = await uploadCanvasAssetBytes(folderName, 'midi', targetName, bytes);
        await loadLibrary(uploaded.assetPath);
        setStatusMsg(`Saved new file ${uploaded.fileName}`);
      } else if (tab === 'curve') {
        const targetName = cleanBase.toLowerCase().endsWith('.json') ? cleanBase : `${cleanBase}.curve.json`;
        const clip: CurveClipFile = {
          schema: 'qwnsr-curve/1',
          name: cleanBase,
          points: normalizeCurvePoints(curvePoints),
        };
        const uploaded = await saveCurveClip(folderName, targetName, clip);
        await loadLibrary(uploaded.assetPath);
        setStatusMsg(`Saved new file ${uploaded.fileName}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Save as new failed');
    } finally {
      setBusy(false);
    }
  };

  const hasSavableContent = (l: LoopNode) =>
    (l.kind === 'midi' && (l.midi?.notes?.length ?? 0) > 0) ||
    (l.kind === 'curve' && (l.curve?.points?.length ?? 0) > 0) ||
    (l.kind === 'audio' && Boolean(l.audio?.assetPath));

  const selectedIfMatching =
    selectedLoopId ? loops.find((l) => l.id === selectedLoopId && l.kind === tab) ?? null : null;
  const targetIfMatching =
    targetLoopId ? loops.find((l) => l.id === targetLoopId && l.kind === tab) ?? null : null;
  const selectedCanvasLoop =
    (selectedIfMatching && hasSavableContent(selectedIfMatching) ? selectedIfMatching : null) ??
    (targetIfMatching && hasSavableContent(targetIfMatching) ? targetIfMatching : null) ??
    loops.find((l) => l.kind === tab && hasSavableContent(l)) ??
    selectedIfMatching ??
    targetIfMatching ??
    null;

  const canSaveCanvasLoopToLibrary = Boolean(
    selectedCanvasLoop && selectedCanvasLoop.kind === tab && hasSavableContent(selectedCanvasLoop),
  );

  const handleSaveSelectedLoopToLibrary = async () => {
    if (!selectedCanvasLoop || !canSaveCanvasLoopToLibrary) return;
    const baseName =
      (newFileName.trim() || selectedCanvasLoop.name)
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-|-$/g, '') || `${tab}-loop-${Date.now().toString(36).slice(-4)}`;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      if (tab === 'midi' && selectedCanvasLoop.midi) {
        const targetName = baseName.endsWith('.mid') ? baseName : `${baseName}.mid`;
        const bytes = encodeMidiFile(selectedCanvasLoop.midi.notes, bpm, 480);
        const uploaded = await uploadCanvasAssetBytes(folderName, 'midi', targetName, bytes);
        await loadLibrary(uploaded.assetPath);
        setStatusMsg(`Saved ${selectedCanvasLoop.name} to library as ${uploaded.fileName}`);
      } else if (tab === 'curve' && selectedCanvasLoop.curve) {
        const targetName = baseName.endsWith('.json') ? baseName : `${baseName}.curve.json`;
        const clip: CurveClipFile = {
          schema: 'qwnsr-curve/1',
          name: selectedCanvasLoop.name,
          points: normalizeCurvePoints(selectedCanvasLoop.curve.points),
        };
        const uploaded = await saveCurveClip(folderName, targetName, clip);
        await loadLibrary(uploaded.assetPath);
        setStatusMsg(`Saved ${selectedCanvasLoop.name} to library as ${uploaded.fileName}`);
      } else if (tab === 'audio' && selectedCanvasLoop.audio?.assetPath) {
        const targetName = baseName.endsWith('.wav') ? baseName : `${baseName}.wav`;
        const saved = await synthEngine.saveEditedAudioAsset(
          folderName,
          selectedCanvasLoop.audio.assetPath,
          'audio',
          targetName,
          {
            trimStart: selectedCanvasLoop.audio.trimStart,
            trimEnd: selectedCanvasLoop.audio.trimEnd,
            reverse: selectedCanvasLoop.audio.reverse,
            fadeInSec: selectedCanvasLoop.audio.fadeInSec,
            fadeOutSec: selectedCanvasLoop.audio.fadeOutSec,
          },
        );
        if (saved) {
          await loadLibrary(saved.assetPath);
          setStatusMsg(`Saved ${selectedCanvasLoop.name} to library as ${saved.fileName}`);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save loop to library');
    } finally {
      setBusy(false);
    }
  };

  const handleLoadIntoTargetLoop = () => {
    if (!targetLoopId) return;
    if (tab === 'audio') {
      onLoadClipIntoLoop(targetLoopId, { kind: 'audio', audio: { ...audioDraft } });
    } else if (tab === 'midi') {
      onLoadClipIntoLoop(targetLoopId, { kind: 'midi', midi: { ...midiDraft } });
    } else {
      onLoadClipIntoLoop(targetLoopId, { kind: 'curve', points: normalizeCurvePoints(curvePoints) });
    }
    const targetLoop = loops.find((l) => l.id === targetLoopId);
    setStatusMsg(`Loaded into ${targetLoop?.name ?? 'loop'}`);
  };

  const handleToggleRecordAudio = async () => {
    if (isRecordingAudio && recordRef.current) {
      const rec = recordRef.current;
      rec.processor.disconnect();
      rec.source.disconnect();
      rec.stream.getTracks().forEach((t) => t.stop());
      recordRef.current = null;
      setIsRecordingAudio(false);

      const total = rec.chunks.reduce((acc, c) => acc + c.length, 0);
      if (total > 0) {
        const merged = new Float32Array(total);
        let offset = 0;
        for (const c of rec.chunks) {
          merged.set(c, offset);
          offset += c.length;
        }
        const wav = encodeWavPcm16([merged], rec.sampleRate);
        const recName = `lib-rec-${Date.now().toString(36)}.wav`;
        const uploaded = await uploadCanvasAssetBytes(folderName, 'recordings', recName, wav);
        await synthEngine.fetchFreshAudioBuffer(folderName, uploaded.assetPath);
        await loadLibrary(uploaded.assetPath);
        setStatusMsg(`Recorded ${uploaded.fileName}`);
      }
      return;
    }

    setErrorMsg(null);
    try {
      const ctx = synthEngine.ensureContext();
      if (!ctx) return;
      const devId = hardwareIoEngine.resolveInputDeviceId(null);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: devId ? { deviceId: { exact: devId } } : true,
      });
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      const chunks: Float32Array[] = [];
      processor.onaudioprocess = (ev) => {
        chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
      };
      const silent = ctx.createGain();
      silent.gain.value = 0;
      source.connect(processor);
      processor.connect(silent);
      silent.connect(ctx.destination);
      recordRef.current = { stream, source, processor, chunks, sampleRate: ctx.sampleRate };
      setIsRecordingAudio(true);
    } catch {
      setErrorMsg('Audio input unavailable');
    }
  };

  // Curve SVG helpers
  const clientToNormalized = (clientX: number, clientY: number) => {
    const svg = curveSvgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Number(clamp01((clientX - rect.left) / rect.width).toFixed(3)),
      y: Number(clamp01(1 - (clientY - rect.top) / rect.height).toFixed(3)),
    };
  };

  const curvePathD = curvePoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(p.x * 100).toFixed(2)} ${((1 - p.y) * 100).toFixed(2)}`)
    .join(' ');
  const curveAreaD =
    curvePoints.length > 1
      ? `${curvePathD} L ${(curvePoints[curvePoints.length - 1].x * 100).toFixed(2)} 100 L ${(curvePoints[0].x * 100).toFixed(2)} 100 Z`
      : '';
  const selectedCurvePt = selectedCurvePtId ? curvePoints.find((p) => p.id === selectedCurvePtId) ?? null : null;

  const midiStepBeats = Math.max(0.0625, midiDraft.lengthBeats / GRID_STEPS);
  const midiPitches = Array.from({ length: VISIBLE_ROWS }, (_, i) => midiBasePitch + (VISIBLE_ROWS - 1 - i));

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Clip Libraries"
      data-testid="libraries-panel"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl h-[90dvh] sm:h-[84dvh] bg-[#151a14] border border-[#2f382e] rounded-t-2xl sm:rounded-lg flex flex-col overflow-hidden shadow-2xl overscroll-contain-panel safe-bottom"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header + Tabs */}
        <div className="h-12 shrink-0 px-4 bg-[#1d221c] border-b border-[#2b342a] flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              data-testid="library-tab-audio"
              onClick={() => setTab('audio')}
              className={`px-3 py-1.5 rounded font-mono text-xs flex items-center gap-1.5 cursor-pointer border transition-colors ${
                tab === 'audio'
                  ? 'bg-[#1b3036] border-[#42707d] text-[#7bd3e8]'
                  : 'bg-transparent border-transparent text-[#9aa698] hover:text-white hover:bg-[#242b23]'
              }`}
            >
              <AudioWaveform className="w-3.5 h-3.5" />
              <span>Audio</span>
              <span className="text-[10px] opacity-75 tabular-nums">{audioCount}</span>
            </button>
            <button
              type="button"
              data-testid="library-tab-midi"
              onClick={() => setTab('midi')}
              className={`px-3 py-1.5 rounded font-mono text-xs flex items-center gap-1.5 cursor-pointer border transition-colors ${
                tab === 'midi'
                  ? 'bg-[#2b2139] border-[#5f4980] text-[#c9a6f7]'
                  : 'bg-transparent border-transparent text-[#9aa698] hover:text-white hover:bg-[#242b23]'
              }`}
            >
              <Music className="w-3.5 h-3.5" />
              <span>MIDI</span>
              <span className="text-[10px] opacity-75 tabular-nums">{midiCount}</span>
            </button>
            <button
              type="button"
              data-testid="library-tab-curve"
              onClick={() => setTab('curve')}
              className={`px-3 py-1.5 rounded font-mono text-xs flex items-center gap-1.5 cursor-pointer border transition-colors ${
                tab === 'curve'
                  ? 'bg-[#352418] border-[#785033] text-[#f2a66d]'
                  : 'bg-transparent border-transparent text-[#9aa698] hover:text-white hover:bg-[#242b23]'
              }`}
            >
              <Spline className="w-3.5 h-3.5" />
              <span>Curves</span>
              <span className="text-[10px] opacity-75 tabular-nums">{curveCount}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept={tab === 'audio' ? 'audio/*' : tab === 'midi' ? '.mid,.midi,audio/midi' : '.json'}
              onChange={(e) => void handleImportFile(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="px-2.5 py-1 rounded border border-[#323c31] bg-[#222821] text-[#d4ded0] hover:border-[#b7ef70] hover:text-[#b7ef70] font-mono text-[10px] flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <Upload className="w-3 h-3" /> Import
            </button>
            <button
              type="button"
              data-testid="library-new-clip-btn"
              disabled={busy}
              onClick={() => void handleCreateNewClip()}
              className="px-2.5 py-1 rounded border border-[#4c693e] bg-[#22301d] text-[#b7ef70] hover:bg-[#2c3f26] font-mono text-[10px] flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <Plus className="w-3 h-3" /> New
            </button>
            <button
              type="button"
              aria-label="Close libraries panel"
              onClick={onClose}
              className="w-7 h-7 rounded flex items-center justify-center text-[#9ba699] hover:text-white hover:bg-[#2b332a] cursor-pointer ml-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main split body: Left clip browser + Right clip editor */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[270px_1fr] overflow-hidden">
          {/* Left Clip List */}
          <div className="border-r border-[#262f25] bg-[#121611] overflow-y-auto p-2.5 space-y-1.5">
            {loading ? (
              <div className="p-3 font-mono text-xs text-[#8a9788]">Loading library...</div>
            ) : filteredEntries.length === 0 ? (
              <div className="p-3 font-mono text-[11px] text-[#7c8a7a]">
                No {tab} clips yet. Click New or Import to add one.
              </div>
            ) : (
              filteredEntries.map((entry) => {
                const isSel = entry.assetPath === selectedAssetPath;
                const isPlaying = previewPlayingPath === entry.assetPath;
                return (
                  <div
                    key={entry.assetPath}
                    data-testid={`library-item-${entry.fileName}`}
                    onClick={() => setSelectedAssetPath(entry.assetPath)}
                    className={`rounded border px-2.5 py-2 flex items-center gap-2 cursor-pointer transition-colors ${
                      isSel
                        ? 'bg-[#1f271d] border-[#4f6448] text-[#f0f5ec]'
                        : 'bg-[#171c16] border-[#262e25] text-[#c1ccc0] hover:border-[#3c4a38]'
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="font-mono text-[11px] truncate">{entry.fileName}</div>
                      <div className="flex items-center gap-1.5 font-mono text-[9px] text-[#7f8c7d] tabular-nums">
                        <span>{formatBytes(entry.sizeBytes)}</span>
                        {entry.category === 'recordings' && (
                          <span className="text-[#e6c477]">rec</span>
                        )}
                      </div>
                    </div>
                    {entry.kind !== 'curve' && (
                      <button
                        type="button"
                        aria-label={isPlaying ? 'Stop preview' : `Preview ${entry.fileName}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handlePreviewEntry(entry);
                        }}
                        className="w-6 h-6 rounded border border-[#323b31] bg-[#141813] text-[#c7d3c5] hover:text-[#b7ef70] flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        {isPlaying ? <Square className="w-2.5 h-2.5 fill-current" /> : <Play className="w-2.5 h-2.5 fill-current" />}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`Delete ${entry.fileName}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteEntry(entry);
                      }}
                      className="w-6 h-6 rounded border border-[#45312d] text-[#d69586] hover:bg-[#2d1e1b] flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Right Editor Pane */}
          <div className="flex flex-col min-h-0 overflow-hidden bg-[#151a14]">
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              {!selectedEntry ? (
                <div className="h-full flex flex-col items-center justify-center gap-3 font-mono text-xs text-[#7c8a7a] text-center px-6">
                  <p>
                    {filteredEntries.length === 0
                      ? `No ${tab} clips in this library yet.`
                      : 'Select a clip from the library to edit it.'}
                  </p>
                  {canSaveCanvasLoopToLibrary && selectedCanvasLoop && (
                    <button
                      type="button"
                      data-testid="library-save-selected-loop-btn"
                      disabled={busy}
                      onClick={() => void handleSaveSelectedLoopToLibrary()}
                      className="px-3 py-1.5 rounded border border-[#4c693e] bg-[#22301d] text-[#b7ef70] hover:bg-[#2c3f26] font-mono text-[11px] flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                    >
                      <Save className="w-3.5 h-3.5" />
                      Save "{selectedCanvasLoop.name}" to Library
                    </button>
                  )}
                </div>
              ) : tab === 'audio' ? (
                <div className="space-y-4" data-testid="library-audio-editor">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <h3 className="font-mono text-sm font-semibold text-[#7bd3e8]">
                        {selectedEntry.fileName}
                      </h3>
                      <div className="font-mono text-[10px] text-[#8d9a8b] tabular-nums">
                        {audioDraft.originalDurationSec.toFixed(2)}s source · {((audioDraft.trimEnd - audioDraft.trimStart) * audioDraft.originalDurationSec).toFixed(2)}s selected
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handlePreviewEntry(selectedEntry)}
                        className="px-2.5 py-1 rounded border border-[#42707d] bg-[#1b3036] text-[#7bd3e8] font-mono text-[10px] flex items-center gap-1 cursor-pointer"
                      >
                        {previewPlayingPath === selectedEntry.assetPath ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
                        {previewPlayingPath === selectedEntry.assetPath ? 'Stop' : 'Preview'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAudioDraft((prev) => ({ ...prev, reverse: !prev.reverse }))}
                        className={`px-2.5 py-1 rounded border font-mono text-[10px] flex items-center gap-1 cursor-pointer ${
                          audioDraft.reverse
                            ? 'border-[#7bd3e8] bg-[#1e353b] text-[#7bd3e8]'
                            : 'border-[#2f3b3d] bg-[#192021] text-[#c7d5d8]'
                        }`}
                      >
                        <FlipHorizontal2 className="w-3 h-3" /> Reverse
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleRecordAudio()}
                        className={`px-2.5 py-1 rounded border font-mono text-[10px] flex items-center gap-1 cursor-pointer ${
                          isRecordingAudio
                            ? 'border-[#c45b4a] bg-[#3b1f1b] text-[#ff9f8f]'
                            : 'border-[#2f3b3d] bg-[#192021] text-[#d6dfe0]'
                        }`}
                      >
                        {isRecordingAudio ? <Square className="w-3 h-3 fill-current" /> : <Mic className="w-3 h-3" />}
                        {isRecordingAudio ? 'Stop Rec' : 'Record New'}
                      </button>
                    </div>
                  </div>

                  {/* Interactive Waveform */}
                  <div
                    className="h-36 rounded-lg overflow-hidden border border-[#2c3b3d] cursor-ew-resize select-none"
                    onPointerDown={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const norm = clamp01((e.clientX - rect.left) / rect.width);
                      const dS = Math.abs(norm - audioDraft.trimStart);
                      const dE = Math.abs(norm - audioDraft.trimEnd);
                      waveDragRef.current = dS <= dE ? 'start' : 'end';
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setAudioDraft((prev) =>
                        waveDragRef.current === 'start'
                          ? { ...prev, trimStart: Number(Math.min(prev.trimEnd - 0.02, norm).toFixed(4)) }
                          : { ...prev, trimEnd: Number(Math.max(prev.trimStart + 0.02, norm).toFixed(4)) },
                      );
                    }}
                    onPointerMove={(e) => {
                      if (!waveDragRef.current) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const norm = clamp01((e.clientX - rect.left) / rect.width);
                      setAudioDraft((prev) =>
                        waveDragRef.current === 'start'
                          ? { ...prev, trimStart: Number(Math.min(prev.trimEnd - 0.02, norm).toFixed(4)) }
                          : { ...prev, trimEnd: Number(Math.max(prev.trimStart + 0.02, norm).toFixed(4)) },
                      );
                    }}
                    onPointerUp={() => {
                      waveDragRef.current = null;
                    }}
                  >
                    <canvas ref={waveCanvasRef} width={640} height={144} className="w-full h-full block" />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 font-mono text-[10px]">
                    <label className="space-y-1">
                      <span className="flex justify-between text-[#95a496]">
                        <span>Trim Start</span>
                        <span className="tabular-nums text-[#dff3f7]">{Math.round(audioDraft.trimStart * 100)}%</span>
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="0.98"
                        step="0.01"
                        value={audioDraft.trimStart}
                        onChange={(e) =>
                          setAudioDraft((p) => ({
                            ...p,
                            trimStart: Number(Math.min(p.trimEnd - 0.02, Number(e.target.value)).toFixed(3)),
                          }))
                        }
                        className="loop-slider w-full"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="flex justify-between text-[#95a496]">
                        <span>Trim End</span>
                        <span className="tabular-nums text-[#dff3f7]">{Math.round(audioDraft.trimEnd * 100)}%</span>
                      </span>
                      <input
                        type="range"
                        min="0.02"
                        max="1"
                        step="0.01"
                        value={audioDraft.trimEnd}
                        onChange={(e) =>
                          setAudioDraft((p) => ({
                            ...p,
                            trimEnd: Number(Math.max(p.trimStart + 0.02, Number(e.target.value)).toFixed(3)),
                          }))
                        }
                        className="loop-slider w-full"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="flex justify-between text-[#95a496]">
                        <span>Elongate</span>
                        <span className="tabular-nums text-[#dff3f7]">{audioDraft.stretchRatio.toFixed(2)}×</span>
                      </span>
                      <input
                        type="range"
                        min="0.25"
                        max="4"
                        step="0.05"
                        value={audioDraft.stretchRatio}
                        onChange={(e) => setAudioDraft((p) => ({ ...p, stretchRatio: Number(e.target.value) }))}
                        className="loop-slider w-full"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="flex justify-between text-[#95a496]">
                        <span>Pitch</span>
                        <span className="tabular-nums text-[#dff3f7]">
                          {audioDraft.pitchSemitones > 0 ? `+${audioDraft.pitchSemitones}` : audioDraft.pitchSemitones} st
                        </span>
                      </span>
                      <input
                        type="range"
                        min="-24"
                        max="24"
                        step="1"
                        value={audioDraft.pitchSemitones}
                        onChange={(e) => setAudioDraft((p) => ({ ...p, pitchSemitones: Number(e.target.value) }))}
                        className="loop-slider w-full"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="flex justify-between text-[#95a496]">
                        <span>Fade In</span>
                        <span className="tabular-nums text-[#dff3f7]">{audioDraft.fadeInSec.toFixed(2)}s</span>
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.01"
                        value={audioDraft.fadeInSec}
                        onChange={(e) => setAudioDraft((p) => ({ ...p, fadeInSec: Number(e.target.value) }))}
                        className="loop-slider w-full"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="flex justify-between text-[#95a496]">
                        <span>Fade Out</span>
                        <span className="tabular-nums text-[#dff3f7]">{audioDraft.fadeOutSec.toFixed(2)}s</span>
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.01"
                        value={audioDraft.fadeOutSec}
                        onChange={(e) => setAudioDraft((p) => ({ ...p, fadeOutSec: Number(e.target.value) }))}
                        className="loop-slider w-full"
                      />
                    </label>
                  </div>
                </div>
              ) : tab === 'midi' ? (
                <div className="space-y-3" data-testid="library-midi-editor">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <h3 className="font-mono text-sm font-semibold text-[#c9a6f7]">
                        {selectedEntry.fileName}
                      </h3>
                      <div className="font-mono text-[10px] text-[#9a8eaa] tabular-nums">
                        {midiDraft.notes.length} notes · {midiDraft.lengthBeats.toFixed(2)} beats · {midiPitchToName(midiBasePitch)}–{midiPitchToName(midiBasePitch + VISIBLE_ROWS - 1)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handlePreviewEntry(selectedEntry)}
                        className="px-2.5 py-1 rounded border border-[#5f4980] bg-[#2b2139] text-[#c9a6f7] font-mono text-[10px] flex items-center gap-1 cursor-pointer"
                      >
                        {previewPlayingPath === selectedEntry.assetPath ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
                        {previewPlayingPath === selectedEntry.assetPath ? 'Stop' : 'Preview'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setMidiBasePitch((p) => Math.max(12, p - 12))}
                        className="w-7 h-7 rounded border border-[#352c40] bg-[#1d1824] text-[#cbbad9] flex items-center justify-center cursor-pointer"
                        title="Octave down"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setMidiBasePitch((p) => Math.min(96, p + 12))}
                        className="w-7 h-7 rounded border border-[#352c40] bg-[#1d1824] text-[#cbbad9] flex items-center justify-center cursor-pointer"
                        title="Octave up"
                      >
                        <ChevronUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setMidiDraft((p) => ({ ...p, notes: quantizeMidiNotes(p.notes, midiStepBeats) }))}
                        className="px-2 h-7 rounded border border-[#352c40] bg-[#1d1824] text-[#cbbad9] font-mono text-[10px] flex items-center gap-1 cursor-pointer"
                      >
                        <AlignJustify className="w-3 h-3" /> Quantize
                      </button>
                      <button
                        type="button"
                        onClick={() => setMidiDraft((p) => ({ ...p, notes: [] }))}
                        className="w-7 h-7 rounded border border-[#45312d] bg-[#22191c] text-[#dca093] flex items-center justify-center cursor-pointer"
                        title="Clear notes"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Piano Roll Grid */}
                  <div className="rounded-lg overflow-hidden border border-[#342c3f] bg-[#121016]">
                    <div className="grid" style={{ gridTemplateColumns: `40px repeat(${GRID_STEPS}, minmax(0, 1fr))` }}>
                      {midiPitches.map((pitch) => {
                        const isSharp = [1, 3, 6, 8, 10].includes(pitch % 12);
                        return (
                          <React.Fragment key={pitch}>
                            <div
                              className={`h-5 px-1.5 flex items-center justify-end font-mono text-[9px] border-r border-b border-[#241e2c] ${
                                isSharp ? 'bg-[#17131d] text-[#8c7e9c]' : 'bg-[#201a28] text-[#d5c8e3]'
                              }`}
                            >
                              {midiPitchToName(pitch)}
                            </div>
                            {Array.from({ length: GRID_STEPS }, (_, stepIdx) => {
                              const startBeat = stepIdx * midiStepBeats;
                              const hasNote = midiDraft.notes.some(
                                (n) => n.pitch === pitch && Math.abs(n.startBeat - startBeat) < midiStepBeats * 0.45,
                              );
                              return (
                                <button
                                  key={`${pitch}-${stepIdx}`}
                                  type="button"
                                  aria-label={`${midiPitchToName(pitch)} step ${stepIdx + 1}`}
                                  onClick={() => {
                                    const idx = midiDraft.notes.findIndex(
                                      (n) => n.pitch === pitch && Math.abs(n.startBeat - startBeat) < midiStepBeats * 0.45,
                                    );
                                    if (idx >= 0) {
                                      setMidiDraft((p) => ({
                                        ...p,
                                        notes: p.notes.filter((_, i) => i !== idx),
                                      }));
                                    } else {
                                      const nextNote: MidiNoteEvent = {
                                        id: `lib-n-${Date.now().toString(36)}-${stepIdx}`,
                                        pitch,
                                        startBeat: Number(startBeat.toFixed(4)),
                                        durationBeats: Number(midiStepBeats.toFixed(4)),
                                        velocity: 0.82,
                                      };
                                      setMidiDraft((p) => ({ ...p, notes: [...p.notes, nextNote] }));
                                      synthEngine.triggerMidiNote(pitch + midiDraft.transpose, 0.2, 0.8, midiDraft.wave, 0.72);
                                    }
                                  }}
                                  className={`h-5 border-r border-b border-[#1f1a26] cursor-pointer transition-colors ${
                                    stepIdx % 4 === 0 ? 'border-l border-l-[#3d334b]' : ''
                                  } ${
                                    hasNote
                                      ? 'bg-[#c9a6f7] hover:bg-[#dac1fa]'
                                      : isSharp
                                        ? 'bg-[#17141d] hover:bg-[#2a2334]'
                                        : 'bg-[#1d1924] hover:bg-[#2f273b]'
                                  }`}
                                />
                              );
                            })}
                          </React.Fragment>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-[10px]">
                    <div className="space-y-1">
                      <span className="text-[#95a496]">Wave</span>
                      <div className="grid grid-cols-4 gap-1 bg-[#18151d] p-0.5 rounded border border-[#2d2635]">
                        {WAVE_OPTIONS.map((w) => (
                          <button
                            key={w}
                            type="button"
                            onClick={() => setMidiDraft((p) => ({ ...p, wave: w }))}
                            className={`py-1 rounded text-[9px] cursor-pointer ${
                              midiDraft.wave === w ? 'bg-[#362b46] text-[#d9c0fa]' : 'text-[#978ca6]'
                            }`}
                          >
                            {w.slice(0, 3)}
                          </button>
                        ))}
                      </div>
                    </div>
                    <label className="space-y-1">
                      <span className="flex justify-between text-[#95a496]">
                        <span>Length (beats)</span>
                        <span className="tabular-nums text-[#e3d7f2]">{midiDraft.lengthBeats}</span>
                      </span>
                      <input
                        type="number"
                        min="0.5"
                        max="64"
                        step="0.5"
                        value={midiDraft.lengthBeats}
                        onChange={(e) =>
                          setMidiDraft((p) => ({
                            ...p,
                            lengthBeats: Math.max(0.5, Math.min(64, Number(e.target.value) || 4)),
                          }))
                        }
                        className="w-full bg-[#1a1620] border border-[#342c3f] rounded px-2 py-1 text-xs text-[#ece5f4] focus:outline-none focus:border-[#c9a6f7]"
                      />
                    </label>
                    <label className="space-y-1 sm:col-span-2">
                      <span className="flex justify-between text-[#95a496]">
                        <span>Transpose</span>
                        <span className="tabular-nums text-[#e3d7f2]">
                          {midiDraft.transpose > 0 ? `+${midiDraft.transpose}` : midiDraft.transpose} st
                        </span>
                      </span>
                      <input
                        type="range"
                        min="-24"
                        max="24"
                        step="1"
                        value={midiDraft.transpose}
                        onChange={(e) => setMidiDraft((p) => ({ ...p, transpose: Number(e.target.value) }))}
                        className="loop-slider w-full"
                      />
                    </label>
                  </div>
                </div>
              ) : (
                <div className="space-y-3" data-testid="library-curve-editor">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={curveName}
                        onChange={(e) => setCurveName(e.target.value)}
                        aria-label="Curve clip name"
                        className="bg-[#1b1611] border border-[#3f3124] rounded px-2.5 py-1 font-mono text-xs text-[#f2a66d] focus:outline-none focus:border-[#f2a66d]"
                      />
                      <span className="font-mono text-[10px] text-[#9e8d7d] tabular-nums">
                        {curvePoints.length} pts · normalized [0–1]
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        data-testid="library-curve-preset-ramp"
                        onClick={() => setCurvePoints(CURVE_PRESETS.ramp.map((p, i) => ({ ...p, id: `r-${Date.now()}-${i}` })))}
                        className="px-2 h-7 rounded border border-[#453528] bg-[#211a14] text-[#f2a66d] font-mono text-[10px] flex items-center gap-1 cursor-pointer"
                      >
                        <TrendingUp className="w-3 h-3" /> Ramp
                      </button>
                      <button
                        type="button"
                        onClick={() => setCurvePoints(CURVE_PRESETS.arch.map((p, i) => ({ ...p, id: `a-${Date.now()}-${i}` })))}
                        className="px-2 h-7 rounded border border-[#453528] bg-[#211a14] text-[#f2a66d] font-mono text-[10px] flex items-center gap-1 cursor-pointer"
                      >
                        <Triangle className="w-3 h-3" /> Arch
                      </button>
                      <button
                        type="button"
                        onClick={() => setCurvePoints(CURVE_PRESETS.sine.map((p, i) => ({ ...p, id: `s-${Date.now()}-${i}` })))}
                        className="px-2 h-7 rounded border border-[#453528] bg-[#211a14] text-[#f2a66d] font-mono text-[10px] flex items-center gap-1 cursor-pointer"
                      >
                        <Activity className="w-3 h-3" /> Sine
                      </button>
                      <button
                        type="button"
                        onClick={() => setCurvePoints(CURVE_PRESETS.flat.map((p, i) => ({ ...p, id: `f-${Date.now()}-${i}` })))}
                        className="px-2 h-7 rounded border border-[#453528] bg-[#211a14] text-[#f2a66d] font-mono text-[10px] flex items-center gap-1 cursor-pointer"
                      >
                        <Minus className="w-3 h-3" /> Flat
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCurvePoints([]);
                          setSelectedCurvePtId(null);
                        }}
                        className="w-7 h-7 rounded border border-[#493631] bg-[#221917] text-[#dca093] flex items-center justify-center cursor-pointer"
                        title="Clear curve"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Normalized 0-1 XY Curve Canvas */}
                  <div className="relative h-56 rounded-lg overflow-hidden border border-[#3d3126] bg-[#14120f] select-none touch-none">
                    <span className="pointer-events-none absolute top-1 left-2 font-mono text-[9px] text-[#7b6c5c] tabular-nums">
                      1.0
                    </span>
                    <span className="pointer-events-none absolute bottom-1 left-2 font-mono text-[9px] text-[#7b6c5c] tabular-nums">
                      0.0
                    </span>
                    <span className="pointer-events-none absolute bottom-1 right-2 font-mono text-[9px] text-[#7b6c5c] tabular-nums">
                      1.0
                    </span>
                    <svg
                      ref={curveSvgRef}
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      onPointerDown={(e) => {
                        const target = e.target as SVGElement;
                        const ptId = target.getAttribute('data-point-id');
                        if (ptId) {
                          e.stopPropagation();
                          curveDragIdRef.current = ptId;
                          setSelectedCurvePtId(ptId);
                          e.currentTarget.setPointerCapture(e.pointerId);
                          return;
                        }
                        const norm = clientToNormalized(e.clientX, e.clientY);
                        if (!norm) return;
                        const newId = `cp-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`;
                        setCurvePoints((prev) => normalizeCurvePoints([...prev, { id: newId, x: norm.x, y: norm.y }]));
                        setSelectedCurvePtId(newId);
                        curveDragIdRef.current = newId;
                        e.currentTarget.setPointerCapture(e.pointerId);
                      }}
                      onPointerMove={(e) => {
                        if (!curveDragIdRef.current) return;
                        const norm = clientToNormalized(e.clientX, e.clientY);
                        if (!norm) return;
                        const id = curveDragIdRef.current;
                        setCurvePoints((prev) =>
                          normalizeCurvePoints(prev.map((p) => (p.id === id ? { ...p, x: norm.x, y: norm.y } : p))),
                        );
                      }}
                      onPointerUp={() => {
                        curveDragIdRef.current = null;
                      }}
                      className="w-full h-full block cursor-crosshair"
                    >
                      {[25, 50, 75].map((pos) => (
                        <React.Fragment key={pos}>
                          <line x1={pos} y1={0} x2={pos} y2={100} stroke={pos === 50 ? '#3a3026' : '#262019'} strokeWidth="0.6" vectorEffect="non-scaling-stroke" />
                          <line x1={0} y1={pos} x2={100} y2={pos} stroke={pos === 50 ? '#3a3026' : '#262019'} strokeWidth="0.6" vectorEffect="non-scaling-stroke" />
                        </React.Fragment>
                      ))}
                      {curveAreaD && <path d={curveAreaD} fill="rgba(242, 166, 109, 0.14)" />}
                      {curvePathD && <path d={curvePathD} fill="none" stroke="#f2a66d" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
                      {curvePoints.map((pt) => {
                        const isSel = pt.id === selectedCurvePtId;
                        return (
                          <circle
                            key={pt.id}
                            data-point-id={pt.id}
                            cx={pt.x * 100}
                            cy={(1 - pt.y) * 100}
                            r={isSel ? 3.2 : 2.3}
                            fill={isSel ? '#fff3e6' : '#f2a66d'}
                            stroke="#14120f"
                            strokeWidth="0.7"
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              setCurvePoints((prev) => prev.filter((p) => p.id !== pt.id));
                              if (selectedCurvePtId === pt.id) setSelectedCurvePtId(null);
                            }}
                            className="cursor-grab active:cursor-grabbing"
                          />
                        );
                      })}
                    </svg>
                  </div>

                  {selectedCurvePt && (
                    <div className="flex items-center gap-3 font-mono text-[10px] text-[#c7b5a4] bg-[#1b1713] border border-[#322920] rounded px-3 py-1.5">
                      <label className="flex items-center gap-1.5">
                        <span className="text-[#87786a]">X</span>
                        <input
                          type="number"
                          min="0"
                          max="1"
                          step="0.01"
                          value={selectedCurvePt.x}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (!Number.isFinite(val)) return;
                            setCurvePoints((prev) =>
                              normalizeCurvePoints(prev.map((p) => (p.id === selectedCurvePt.id ? { ...p, x: clamp01(val) } : p))),
                            );
                          }}
                          className="w-16 bg-[#14120f] border border-[#3a3026] rounded px-1.5 py-0.5 tabular-nums text-[#f2e8df] focus:outline-none focus:border-[#f2a66d]"
                        />
                      </label>
                      <label className="flex items-center gap-1.5">
                        <span className="text-[#87786a]">Y</span>
                        <input
                          type="number"
                          min="0"
                          max="1"
                          step="0.01"
                          value={selectedCurvePt.y}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (!Number.isFinite(val)) return;
                            setCurvePoints((prev) =>
                              normalizeCurvePoints(prev.map((p) => (p.id === selectedCurvePt.id ? { ...p, y: clamp01(val) } : p))),
                            );
                          }}
                          className="w-16 bg-[#14120f] border border-[#3a3026] rounded px-1.5 py-0.5 tabular-nums text-[#f2e8df] focus:outline-none focus:border-[#f2a66d]"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setCurvePoints((prev) => prev.filter((p) => p.id !== selectedCurvePt.id));
                          setSelectedCurvePtId(null);
                        }}
                        className="ml-auto text-[#dca093] hover:text-white cursor-pointer flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" /> Remove
                      </button>
                    </div>
                  )}
                </div>
              )}

              {errorMsg && (
                <div className="font-mono text-[11px] text-[#f29d8e] bg-[#2e1b18] border border-[#59322c] rounded px-3 py-1.5">
                  {errorMsg}
                </div>
              )}
              {statusMsg && (
                <div className="font-mono text-[11px] text-[#b7ef70] bg-[#1c2818] border border-[#3c5633] rounded px-3 py-1.5">
                  {statusMsg}
                </div>
              )}
            </div>

            {/* Bottom Action Bar: Save to Source | Save as New | Load into Loop */}
            <div className="shrink-0 p-3 border-t border-[#262f25] bg-[#1a2019] space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    data-testid="library-save-source-btn"
                    disabled={!selectedEntry || busy}
                    title={!selectedEntry ? `Select a ${tab} clip to overwrite` : 'Overwrite selected clip'}
                    onClick={() => void handleSaveToSource()}
                    className="px-2.5 py-1.5 rounded border border-[#4c693e] bg-[#23321e] text-[#b7ef70] hover:bg-[#2d4026] font-mono text-[10px] flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Save className="w-3 h-3" /> Save to Source
                  </button>

                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      data-testid="library-new-filename-input"
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      placeholder="new-clip-name"
                      aria-label="New clip filename"
                      className="w-32 bg-[#121611] border border-[#2f392d] rounded px-2 py-1 font-mono text-[10px] text-[#e8efe3] focus:outline-none focus:border-[#b7ef70]"
                    />
                    <button
                      type="button"
                      data-testid="library-save-new-btn"
                      disabled={(!selectedEntry && !canSaveCanvasLoopToLibrary) || busy}
                      title={
                        !selectedEntry && !canSaveCanvasLoopToLibrary
                          ? `Select a clip or select a ${tab} loop with content on canvas first`
                          : 'Save as a new library clip'
                      }
                      onClick={() =>
                        void (selectedEntry ? handleSaveAsNew() : handleSaveSelectedLoopToLibrary())
                      }
                      className="px-2.5 py-1.5 rounded border border-[#343e33] bg-[#222821] text-[#dbe5d7] hover:border-[#b7ef70] hover:text-[#b7ef70] font-mono text-[10px] flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <FilePlus2 className="w-3 h-3" /> Save New
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <select
                    data-testid="library-target-loop-select"
                    aria-label="Select loop to load clip into"
                    value={targetLoopId}
                    onChange={(e) => setTargetLoopId(e.target.value)}
                    disabled={compatibleLoops.length === 0}
                    className="max-w-[160px] bg-[#121611] border border-[#2f392d] rounded px-2 py-1 font-mono text-[10px] text-[#e4ece0] focus:outline-none focus:border-[#b7ef70] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {compatibleLoops.length === 0 ? (
                      <option value="">No {tab} loops</option>
                    ) : (
                      compatibleLoops.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))
                    )}
                  </select>
                  <button
                    type="button"
                    data-testid="library-load-into-loop-btn"
                    disabled={!selectedEntry || !targetLoopId || compatibleLoops.length === 0 || busy}
                    title={
                      !selectedEntry
                        ? `Select a ${tab} clip first`
                        : compatibleLoops.length === 0 || !targetLoopId
                          ? `Add a ${tab} loop on the canvas first`
                          : 'Load selected clip into target loop'
                    }
                    onClick={handleLoadIntoTargetLoop}
                    className="px-2.5 py-1.5 rounded border border-[#b7ef70] bg-[#b7ef70] text-[#141e0f] hover:bg-[#c8f78b] font-mono font-semibold text-[10px] flex items-center gap-1 cursor-pointer disabled:bg-[#1e261d] disabled:border-[#2e382c] disabled:text-[#6f7c6a] disabled:opacity-75 disabled:cursor-not-allowed"
                  >
                    <Download className="w-3 h-3" /> Load into Loop
                  </button>
                </div>
              </div>

              {(!selectedEntry || compatibleLoops.length === 0) && (
                <div className="font-mono text-[9.5px] text-[#83907d]">
                  {!selectedEntry && !canSaveCanvasLoopToLibrary
                    ? `Tip: Click New, Import, or select a ${tab} loop with content on canvas to save it here.`
                    : compatibleLoops.length === 0
                      ? `Tip: Add a ${tab} loop node on the canvas to enable "Load into Loop".`
                      : null}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
