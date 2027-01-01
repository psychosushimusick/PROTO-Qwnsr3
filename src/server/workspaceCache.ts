import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import type { Request, Response } from 'express';
import type { StudioCanvas } from '../types/loop.ts';
import type { CurveClipFile, HardwareIoState, LibraryClipEntry } from '../types/hardware.ts';
import { deserializeCanvasFromYaml, serializeCanvasToYaml } from '../utils/canvasYaml.ts';
import { createStarterCanvases, normalizeCurvePoints, slugifyFolderName } from '../utils/loopMath.ts';
import { encodeWavPcm16, extractWaveformPeaks, generateNeutralWaveSamples } from '../utils/wavCodec.ts';
import { encodeMidiFile } from '../utils/midiCodec.ts';

export const ALLOWED_ASSET_CATEGORIES = new Set(['audio', 'midi', 'curves', 'recordings']);
const ALLOWED_AUDIO_EXTS = new Set(['.wav', '.mp3', '.ogg', '.m4a', '.webm', '.flac', '.aac']);
const ALLOWED_MIDI_EXTS = new Set(['.mid', '.midi']);
const ALLOWED_CURVE_EXTS = new Set(['.json']);
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MAX_MIDI_BYTES = 2 * 1024 * 1024;
const MAX_CURVE_BYTES = 256 * 1024;
const HARDWARE_IO_FILE = 'hardware-io.json';
const ASSET_CACHE_MAX_BYTES = 64 * 1024 * 1024;

const DEFAULT_STARTER_CURVE: CurveClipFile = {
  schema: 'qwnsr-curve/1',
  name: 'Arch 1',
  points: [
    { id: 'pt-0', x: 0, y: 0 },
    { id: 'pt-1', x: 0.5, y: 1 },
    { id: 'pt-2', x: 1, y: 0 },
  ],
};

export interface CanvasAssetsMap {
  audio: string[];
  midi: string[];
  curves: string[];
  recordings: string[];
}

export interface CachedCanvasRecord {
  canvas: StudioCanvas;
  yaml: string;
  assets: CanvasAssetsMap;
  etag: string;
  library: LibraryClipEntry[] | null;
}

export interface CachedBinaryAsset {
  buffer: Buffer;
  etag: string;
  mimeType: string;
  sizeBytes: number;
  updatedAt: number;
}

export interface CacheStats {
  workspaceName: string | null;
  cachedCanvases: number;
  cachedAssets: number;
  assetCacheBytes: number;
  assetCacheMaxBytes: number;
  hits: number;
  misses: number;
  writes: number;
  hitRate: number;
}

export function sanitizeSegment(input: string, fallback = 'item'): string {
  const cleaned = input.trim().replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/\.{2,}/g, '.').replace(/^[.-]+|[.-]+$/g, '').slice(0, 64);
  return cleaned || fallback;
}

export function resolveInside(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Path traversal denied');
  }
  return resolvedTarget;
}

export function getMimeType(fileName: string): string {
  switch (path.extname(fileName).toLowerCase()) {
    case '.wav': return 'audio/wav';
    case '.mp3': return 'audio/mpeg';
    case '.ogg': return 'audio/ogg';
    case '.m4a': return 'audio/mp4';
    case '.webm': return 'audio/webm';
    case '.flac': return 'audio/flac';
    case '.aac': return 'audio/aac';
    case '.mid':
    case '.midi': return 'audio/midi';
    case '.json': return 'application/json; charset=utf-8';
    case '.yaml':
    case '.yml': return 'text/yaml; charset=utf-8';
    default: return 'application/octet-stream';
  }
}

function computeEtag(data: Buffer | string): string {
  return `"${crypto.createHash('sha1').update(data).digest('base64url')}"`;
}

async function listDirSafe(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isFile()).map((e) => e.name).sort();
  } catch {
    return [];
  }
}

async function listFilesRecursiveSafe(baseDir: string, relPrefix = ''): Promise<string[]> {
  const results: string[] = [];
  try {
    const entries = await fs.readdir(baseDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        const sub = await listFilesRecursiveSafe(path.join(baseDir, entry.name), relPath);
        results.push(...sub);
      } else if (entry.isFile()) {
        results.push(relPath);
      }
    }
  } catch {
    return [];
  }
  return results.sort();
}

function sanitizeRelativeAssetPath(rawPath: string): string {
  const segments = rawPath
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '.' && s !== '..');
  if (segments.length === 0) return 'unnamed';
  return segments.map((s) => sanitizeSegment(s)).join('/');
}

export function sendCompressedJson(req: Request, res: Response, payload: unknown, status = 200, etag?: string): void {
  if (etag) {
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache');
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }
  }
  const json = JSON.stringify(payload);
  res.status(status);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (json.length > 1024) {
    const accept = String(req.headers['accept-encoding'] ?? '');
    if (accept.includes('br')) {
      res.setHeader('Content-Encoding', 'br');
      res.setHeader('Vary', 'Accept-Encoding');
      res.send(zlib.brotliCompressSync(json, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }));
      return;
    }
    if (accept.includes('gzip')) {
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.send(zlib.gzipSync(json, { level: 4 }));
      return;
    }
  }
  res.send(json);
}

export function sendBinaryWithCaching(req: Request, res: Response, asset: CachedBinaryAsset): void {
  res.setHeader('Content-Type', asset.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('ETag', asset.etag);
  res.setHeader('Cache-Control', 'public, max-age=60, must-revalidate');
  if (req.headers['if-none-match'] === asset.etag) {
    res.status(304).end();
    return;
  }
  const rangeHeader = req.headers.range;
  const total = asset.buffer.length;
  if (rangeHeader && rangeHeader.startsWith('bytes=')) {
    const [startStr, endStr] = rangeHeader.slice(6).split('-');
    const start = startStr ? Math.max(0, Number.parseInt(startStr, 10)) : 0;
    const end = endStr ? Math.min(total - 1, Number.parseInt(endStr, 10)) : total - 1;
    if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < total) {
      const chunk = asset.buffer.subarray(start, end + 1);
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(chunk.length));
      res.send(chunk);
      return;
    }
    res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
    return;
  }
  res.setHeader('Content-Length', String(total));
  res.send(asset.buffer);
}

export class WorkspaceCache {
  public readonly workspacesBase: string;
  private readonly configFile: string;
  private activeWorkspaceName: string | null = null;
  private availableWorkspacesCache: string[] | null = null;
  private ensuredDirs = new Set<string>();
  private ensuredStarterCanvases = new Set<string>();
  private seededWorkspaces = new Set<string>();
  private canvasesLoaded = false;
  private canvasMap = new Map<string, CachedCanvasRecord>();
  private sortedCanvasesCache: StudioCanvas[] | null = null;
  private hardwareIoLoaded = false;
  private hardwareIoCache: HardwareIoState | null = null;
  private assetCache = new Map<string, CachedBinaryAsset>();
  private assetCacheBytes = 0;
  private hits = 0;
  private misses = 0;
  private writes = 0;

  constructor(workspacesBase: string) {
    this.workspacesBase = path.resolve(workspacesBase);
    this.configFile = path.join(this.workspacesBase, '.config.json');
  }

  public getStats(): CacheStats {
    const total = this.hits + this.misses;
    return {
      workspaceName: this.activeWorkspaceName,
      cachedCanvases: this.canvasMap.size,
      cachedAssets: this.assetCache.size,
      assetCacheBytes: this.assetCacheBytes,
      assetCacheMaxBytes: ASSET_CACHE_MAX_BYTES,
      hits: this.hits,
      misses: this.misses,
      writes: this.writes,
      hitRate: total > 0 ? Math.round((this.hits / total) * 10000) / 10000 : 1,
    };
  }

  public invalidate(scope: 'all' | 'canvases' | 'assets' = 'all'): void {
    if (scope === 'all' || scope === 'canvases') {
      this.canvasesLoaded = false;
      this.canvasMap.clear();
      this.sortedCanvasesCache = null;
      this.availableWorkspacesCache = null;
      this.hardwareIoLoaded = false;
      this.hardwareIoCache = null;
    }
    if (scope === 'all' || scope === 'assets') {
      this.assetCache.clear();
      this.assetCacheBytes = 0;
    }
    if (scope === 'all') {
      this.activeWorkspaceName = null;
      this.ensuredDirs.clear();
      this.ensuredStarterCanvases.clear();
      this.seededWorkspaces.clear();
    }
  }

  private async ensureDirOnce(dir: string): Promise<void> {
    if (this.ensuredDirs.has(dir)) return;
    await fs.mkdir(dir, { recursive: true });
    this.ensuredDirs.add(dir);
  }

  public async ensureCanvasAssetDirs(canvasDir: string): Promise<void> {
    await Promise.all([
      this.ensureDirOnce(resolveInside(canvasDir, 'assets', 'audio')),
      this.ensureDirOnce(resolveInside(canvasDir, 'assets', 'midi')),
      this.ensureDirOnce(resolveInside(canvasDir, 'assets', 'curves')),
      this.ensureDirOnce(resolveInside(canvasDir, 'assets', 'recordings')),
    ]);
  }

  private async ensureDefaultCurveClip(canvasDir: string): Promise<void> {
    const curvesDir = resolveInside(canvasDir, 'assets', 'curves');
    await this.ensureDirOnce(curvesDir);
    if ((await listDirSafe(curvesDir)).length === 0) {
      await fs.writeFile(resolveInside(curvesDir, 'arch-1.curve.json'), JSON.stringify(DEFAULT_STARTER_CURVE, null, 2), 'utf-8');
    }
  }

  public async ensureReferencedStarterAssets(canvasDir: string): Promise<void> {
    if (this.ensuredStarterCanvases.has(canvasDir)) return;
    await this.ensureCanvasAssetDirs(canvasDir);
    await this.ensureDefaultCurveClip(canvasDir);
    try {
      const raw = await fs.readFile(resolveInside(canvasDir, 'canvas.yaml'), 'utf-8');
      const canvas = deserializeCanvasFromYaml(raw, path.basename(canvasDir));
      const audioLoop = canvas.loops.find((l) => l.kind === 'audio' && l.audio?.assetPath === 'assets/audio/sample-1.wav');
      if (audioLoop) {
        const target = resolveInside(canvasDir, 'assets', 'audio', 'sample-1.wav');
        try { await fs.access(target); } catch {
          await fs.writeFile(target, encodeWavPcm16([generateNeutralWaveSamples(2.0, 22050, 220)], 22050));
        }
      }
      const midiLoop = canvas.loops.find((l) => l.kind === 'midi' && l.midi?.assetPath === 'assets/midi/pattern-1.mid');
      if (midiLoop?.midi) {
        const target = resolveInside(canvasDir, 'assets', 'midi', 'pattern-1.mid');
        try { await fs.access(target); } catch {
          await fs.writeFile(target, encodeMidiFile(midiLoop.midi.notes, canvas.bpm, 480));
        }
      }
    } catch { /* ignore */ }
    this.ensuredStarterCanvases.add(canvasDir);
  }

  public async getActiveWorkspace(): Promise<{ name: string; dir: string }> {
    if (this.activeWorkspaceName) {
      this.hits++;
      return { name: this.activeWorkspaceName, dir: resolveInside(this.workspacesBase, this.activeWorkspaceName) };
    }
    this.misses++;
    let name = 'default';
    try {
      const parsed = JSON.parse(await fs.readFile(this.configFile, 'utf-8')) as { activeWorkspace?: string };
      if (parsed.activeWorkspace) name = sanitizeSegment(parsed.activeWorkspace, 'default');
    } catch { /* default */ }
    this.activeWorkspaceName = name;
    const dir = resolveInside(this.workspacesBase, name);
    await this.ensureDirOnce(dir);
    return { name, dir };
  }

  public async selectWorkspace(rawName: string): Promise<{ name: string; dir: string }> {
    const safeName = sanitizeSegment(slugifyFolderName(rawName), 'default');
    await this.ensureDirOnce(this.workspacesBase);
    await fs.writeFile(this.configFile, JSON.stringify({ activeWorkspace: safeName }, null, 2), 'utf-8');
    const dir = resolveInside(this.workspacesBase, safeName);
    await this.ensureDirOnce(dir);
    this.invalidate('all');
    this.activeWorkspaceName = safeName;
    this.ensuredDirs.add(this.workspacesBase);
    this.ensuredDirs.add(dir);
    this.writes++;
    await this.seedWorkspaceIfEmpty(dir);
    await this.ensureAllCanvasesLoaded(dir);
    return { name: safeName, dir };
  }

  public async listAvailableWorkspaces(): Promise<string[]> {
    if (this.availableWorkspacesCache) { this.hits++; return this.availableWorkspacesCache; }
    this.misses++;
    try {
      await this.ensureDirOnce(this.workspacesBase);
      const entries = await fs.readdir(this.workspacesBase, { withFileTypes: true });
      const list = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort();
      this.availableWorkspacesCache = list.length > 0 ? list : ['default'];
      return this.availableWorkspacesCache;
    } catch { return ['default']; }
  }

  public async seedWorkspaceIfEmpty(workspaceDir: string): Promise<void> {
    if (this.seededWorkspaces.has(workspaceDir)) return;
    const entries = await fs.readdir(workspaceDir, { withFileTypes: true });
    if (entries.some((e) => e.isDirectory() && !e.name.startsWith('.'))) {
      this.seededWorkspaces.add(workspaceDir);
      return;
    }
    for (const canvas of createStarterCanvases()) {
      const folderName = sanitizeSegment(canvas.folderName || slugifyFolderName(canvas.name), 'canvas-1');
      const canvasDir = resolveInside(workspaceDir, folderName);
      await this.ensureCanvasAssetDirs(canvasDir);
      const samples = generateNeutralWaveSamples(2.0, 22050, 220);
      await fs.writeFile(resolveInside(canvasDir, 'assets', 'audio', 'sample-1.wav'), encodeWavPcm16([samples], 22050));
      const midiLoop = canvas.loops.find((l) => l.kind === 'midi');
      if (midiLoop?.midi) {
        await fs.writeFile(resolveInside(canvasDir, 'assets', 'midi', 'pattern-1.mid'), encodeMidiFile(midiLoop.midi.notes, canvas.bpm, 480));
      }
      await this.ensureDefaultCurveClip(canvasDir);
      const audioLoop = canvas.loops.find((l) => l.kind === 'audio');
      if (audioLoop?.audio) audioLoop.audio.waveformPeaks = extractWaveformPeaks(samples, 96);
      await fs.writeFile(resolveInside(canvasDir, 'canvas.yaml'), serializeCanvasToYaml({ ...canvas, folderName }), 'utf-8');
    }
    this.seededWorkspaces.add(workspaceDir);
  }

  private async readCanvasAssetsMap(canvasDir: string): Promise<CanvasAssetsMap> {
    const [audio, midi, curves, recordings] = await Promise.all([
      listDirSafe(resolveInside(canvasDir, 'assets', 'audio')),
      listDirSafe(resolveInside(canvasDir, 'assets', 'midi')),
      listDirSafe(resolveInside(canvasDir, 'assets', 'curves')),
      listDirSafe(resolveInside(canvasDir, 'assets', 'recordings')),
    ]);
    return { audio, midi, curves, recordings };
  }

  private async ensureAllCanvasesLoaded(workspaceDir: string): Promise<void> {
    if (this.canvasesLoaded) return;
    await this.seedWorkspaceIfEmpty(workspaceDir);
    const entries = await fs.readdir(workspaceDir, { withFileTypes: true });
    const folders = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name);
    await Promise.all(
      folders.map(async (folderName) => {
        const canvasDir = resolveInside(workspaceDir, folderName);
        try {
          const [yaml, assets] = await Promise.all([
            fs.readFile(resolveInside(canvasDir, 'canvas.yaml'), 'utf-8'),
            this.readCanvasAssetsMap(canvasDir),
          ]);
          const canvas = deserializeCanvasFromYaml(yaml, folderName);
          this.canvasMap.set(folderName, { canvas, yaml, assets, etag: computeEtag(yaml), library: null });
        } catch { /* skip invalid */ }
      }),
    );
    this.canvasesLoaded = true;
    this.sortedCanvasesCache = null;
  }

  public async warm(): Promise<CacheStats> {
    const { dir } = await this.getActiveWorkspace();
    await Promise.all([this.ensureAllCanvasesLoaded(dir), this.listAvailableWorkspaces(), this.getHardwareIo()]);
    return this.getStats();
  }

  public async getAllCanvases(): Promise<StudioCanvas[]> {
    const { dir } = await this.getActiveWorkspace();
    if (this.canvasesLoaded && this.sortedCanvasesCache) { this.hits++; return this.sortedCanvasesCache; }
    this.misses++;
    await this.ensureAllCanvasesLoaded(dir);
    const list = Array.from(this.canvasMap.values(), (r) => r.canvas);
    list.sort((a, b) => b.updatedAt - a.updatedAt);
    this.sortedCanvasesCache = list;
    return list;
  }

  public async getCanvas(rawFolderName: string): Promise<CachedCanvasRecord | null> {
    const { dir } = await this.getActiveWorkspace();
    const folderName = sanitizeSegment(rawFolderName);
    const existing = this.canvasMap.get(folderName);
    if (existing) { this.hits++; return existing; }
    this.misses++;
    const canvasDir = resolveInside(dir, folderName);
    try {
      const [yaml, assets] = await Promise.all([
        fs.readFile(resolveInside(canvasDir, 'canvas.yaml'), 'utf-8'),
        this.readCanvasAssetsMap(canvasDir),
      ]);
      const record: CachedCanvasRecord = { canvas: deserializeCanvasFromYaml(yaml, folderName), yaml, assets, etag: computeEtag(yaml), library: null };
      this.canvasMap.set(folderName, record);
      this.sortedCanvasesCache = null;
      return record;
    } catch { return null; }
  }

  public async uniqueFolderName(preferred: string): Promise<string> {
    const { dir } = await this.getActiveWorkspace();
    await this.ensureAllCanvasesLoaded(dir);
    const base = sanitizeSegment(slugifyFolderName(preferred), 'canvas');
    let candidate = base;
    let counter = 2;
    while (this.canvasMap.has(candidate)) candidate = `${base}-${counter++}`;
    while (true) {
      try { await fs.access(resolveInside(dir, candidate)); candidate = `${base}-${counter++}`; } catch { return candidate; }
    }
  }

  public async createCanvas(input: StudioCanvas): Promise<CachedCanvasRecord> {
    const { dir } = await this.getActiveWorkspace();
    const folderName = await this.uniqueFolderName(input.folderName || input.name);
    const canvasDir = resolveInside(dir, folderName);
    await this.ensureCanvasAssetDirs(canvasDir);
    const nextCanvas: StudioCanvas = { ...input, folderName, updatedAt: Date.now() };
    const yaml = serializeCanvasToYaml(nextCanvas);
    await fs.writeFile(resolveInside(canvasDir, 'canvas.yaml'), yaml, 'utf-8');
    const record: CachedCanvasRecord = { canvas: nextCanvas, yaml, assets: { audio: [], midi: [], curves: [], recordings: [] }, etag: computeEtag(yaml), library: null };
    this.canvasMap.set(folderName, record);
    this.sortedCanvasesCache = null;
    this.writes++;
    return record;
  }

  public async saveCanvas(rawFolderName: string, input: StudioCanvas): Promise<CachedCanvasRecord> {
    const { dir } = await this.getActiveWorkspace();
    const folderName = sanitizeSegment(rawFolderName);
    const canvasDir = resolveInside(dir, folderName);
    await this.ensureCanvasAssetDirs(canvasDir);
    const nextCanvas: StudioCanvas = { ...input, folderName, updatedAt: Date.now() };
    const yaml = serializeCanvasToYaml(nextCanvas);
    await fs.writeFile(resolveInside(canvasDir, 'canvas.yaml'), yaml, 'utf-8');
    const prev = this.canvasMap.get(folderName);
    const record: CachedCanvasRecord = {
      canvas: nextCanvas,
      yaml,
      assets: prev ? prev.assets : await this.readCanvasAssetsMap(canvasDir),
      etag: computeEtag(yaml),
      library: prev?.library ?? null,
    };
    this.canvasMap.set(folderName, record);
    this.sortedCanvasesCache = null;
    this.writes++;
    return record;
  }

  public async duplicateCanvas(rawSourceFolder: string): Promise<CachedCanvasRecord> {
    const { dir } = await this.getActiveWorkspace();
    const sourceFolder = sanitizeSegment(rawSourceFolder);
    const sourceRec = await this.getCanvas(sourceFolder);
    if (!sourceRec) throw new Error('Source canvas not found');
    const targetFolder = await this.uniqueFolderName(`${sourceFolder}-copy`);
    const targetDir = resolveInside(dir, targetFolder);
    await fs.cp(resolveInside(dir, sourceFolder), targetDir, { recursive: true });
    await this.ensureCanvasAssetDirs(targetDir);
    const copyCanvas: StudioCanvas = {
      ...sourceRec.canvas,
      id: `canvas-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      folderName: targetFolder,
      name: `${sourceRec.canvas.name} copy`,
      updatedAt: Date.now(),
    };
    const yaml = serializeCanvasToYaml(copyCanvas);
    await fs.writeFile(resolveInside(targetDir, 'canvas.yaml'), yaml, 'utf-8');
    const record: CachedCanvasRecord = { canvas: copyCanvas, yaml, assets: await this.readCanvasAssetsMap(targetDir), etag: computeEtag(yaml), library: null };
    this.canvasMap.set(targetFolder, record);
    this.sortedCanvasesCache = null;
    this.writes++;
    return record;
  }

  public async deleteCanvas(rawFolderName: string): Promise<boolean> {
    const { dir } = await this.getActiveWorkspace();
    const folderName = sanitizeSegment(rawFolderName);
    await fs.rm(resolveInside(dir, folderName), { recursive: true, force: true });
    this.canvasMap.delete(folderName);
    this.sortedCanvasesCache = null;
    this.evictFolderAssets(folderName);
    this.writes++;
    return true;
  }

  public async getSummary() {
    const { name, dir } = await this.getActiveWorkspace();
    await this.ensureAllCanvasesLoaded(dir);
    const [canvases, availableWorkspaces] = await Promise.all([this.getAllCanvases(), this.listAvailableWorkspaces()]);
    const canvasFolders = canvases.map((c) => ({
      folderName: c.folderName,
      id: c.id,
      name: c.name,
      bpm: c.bpm,
      loopCount: c.loops.length,
      updatedAt: c.updatedAt,
      assets: this.canvasMap.get(c.folderName)?.assets ?? { audio: [], midi: [], curves: [], recordings: [] },
    }));
    return { workspaceRoot: path.join('qwnsr-workspaces', name), workspaceName: name, availableWorkspaces, canvasFolders };
  }

  public async getLibrary(rawFolderName: string): Promise<LibraryClipEntry[]> {
    const { dir } = await this.getActiveWorkspace();
    const folderName = sanitizeSegment(rawFolderName);
    const rec = await this.getCanvas(folderName);
    if (rec?.library) { this.hits++; return rec.library; }
    this.misses++;
    const canvasDir = resolveInside(dir, folderName);
    await this.ensureReferencedStarterAssets(canvasDir);
    const categories: Array<{ category: 'audio' | 'recordings' | 'midi' | 'curves'; kind: 'audio' | 'midi' | 'curve' }> = [
      { category: 'audio', kind: 'audio' },
      { category: 'recordings', kind: 'audio' },
      { category: 'midi', kind: 'midi' },
      { category: 'curves', kind: 'curve' },
    ];
    const perCat = await Promise.all(
      categories.map(async ({ category, kind }) => {
        const catDir = resolveInside(canvasDir, 'assets', category);
        const relFiles = await listFilesRecursiveSafe(catDir);
        const items = await Promise.all(
          relFiles.map(async (relFile): Promise<LibraryClipEntry | null> => {
            try {
              const stat = await fs.stat(resolveInside(catDir, ...relFile.split('/')));
              const parts = relFile.split('/');
              const fileName = parts[parts.length - 1];
              const subFolder = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
              const folderPath = subFolder ? `${category}/${subFolder}` : category;
              return {
                assetPath: `assets/${category}/${relFile}`,
                fileName,
                folderPath,
                category,
                kind,
                sizeBytes: stat.size,
                updatedAt: stat.mtimeMs,
              };
            } catch { return null; }
          }),
        );
        return items.filter((x): x is LibraryClipEntry => x !== null);
      }),
    );
    const entries = perCat.flat().sort((a, b) => a.kind.localeCompare(b.kind) || b.updatedAt - a.updatedAt);
    if (rec) rec.library = entries;
    return entries;
  }

  private assetKey(ws: string, folder: string, category: string, fileName: string): string {
    return `${ws}/${folder}/${category}/${fileName}`;
  }

  private putAssetInLru(key: string, entry: CachedBinaryAsset): void {
    const existing = this.assetCache.get(key);
    if (existing) { this.assetCacheBytes -= existing.sizeBytes; this.assetCache.delete(key); }
    if (entry.sizeBytes > ASSET_CACHE_MAX_BYTES / 2) return;
    while (this.assetCacheBytes + entry.sizeBytes > ASSET_CACHE_MAX_BYTES && this.assetCache.size > 0) {
      const oldestKey = this.assetCache.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.assetCache.get(oldestKey);
      if (oldest) this.assetCacheBytes -= oldest.sizeBytes;
      this.assetCache.delete(oldestKey);
    }
    this.assetCache.set(key, entry);
    this.assetCacheBytes += entry.sizeBytes;
  }

  private evictFolderAssets(folderName: string): void {
    const prefix = `${this.activeWorkspaceName ?? 'default'}/${folderName}/`;
    for (const [k, v] of this.assetCache.entries()) {
      if (k.startsWith(prefix)) { this.assetCacheBytes -= v.sizeBytes; this.assetCache.delete(k); }
    }
  }

  public async getAsset(rawFolderName: string, category: string, rawFileName: string): Promise<CachedBinaryAsset | null> {
    if (!ALLOWED_ASSET_CATEGORIES.has(category)) return null;
    const { name, dir } = await this.getActiveWorkspace();
    const folderName = sanitizeSegment(rawFolderName);
    const relPath = sanitizeRelativeAssetPath(rawFileName);
    const fileName = relPath.split('/').pop() ?? relPath;
    const key = this.assetKey(name, folderName, category, relPath);
    const cached = this.assetCache.get(key);
    if (cached) { this.hits++; this.assetCache.delete(key); this.assetCache.set(key, cached); return cached; }
    this.misses++;
    const filePath = resolveInside(dir, folderName, 'assets', category, ...relPath.split('/'));
    try {
      const [buffer, stat] = await Promise.all([fs.readFile(filePath), fs.stat(filePath)]);
      const entry: CachedBinaryAsset = { buffer, etag: computeEtag(buffer), mimeType: getMimeType(fileName), sizeBytes: buffer.length, updatedAt: stat.mtimeMs };
      this.putAssetInLru(key, entry);
      return entry;
    } catch { return null; }
  }

  public async uploadAsset(rawFolderName: string, category: string, rawFileName: string, dataBase64: string) {
    if (!ALLOWED_ASSET_CATEGORIES.has(category)) throw Object.assign(new Error('Invalid asset category'), { statusCode: 400 });
    if (!rawFileName || !dataBase64) throw Object.assign(new Error('fileName and dataBase64 are required'), { statusCode: 400 });
    const { name, dir } = await this.getActiveWorkspace();
    const folderName = sanitizeSegment(rawFolderName);
    const canvasDir = resolveInside(dir, folderName);
    await this.ensureCanvasAssetDirs(canvasDir);
    const safeFile = sanitizeSegment(rawFileName, category === 'midi' ? 'pattern.mid' : category === 'curves' ? 'curve-1.curve.json' : 'sample.wav');
    const ext = path.extname(safeFile).toLowerCase();
    if (category === 'midi' && !ALLOWED_MIDI_EXTS.has(ext)) throw Object.assign(new Error('MIDI file must end in .mid or .midi'), { statusCode: 400 });
    if (category === 'curves' && !ALLOWED_CURVE_EXTS.has(ext)) throw Object.assign(new Error('Curve file must end in .json'), { statusCode: 400 });
    if ((category === 'audio' || category === 'recordings') && !ALLOWED_AUDIO_EXTS.has(ext)) throw Object.assign(new Error('Unsupported audio file extension'), { statusCode: 400 });
    const buffer = Buffer.from(dataBase64, 'base64');
    const maxSize = category === 'midi' ? MAX_MIDI_BYTES : category === 'curves' ? MAX_CURVE_BYTES : MAX_AUDIO_BYTES;
    if (buffer.length === 0 || buffer.length > maxSize) throw Object.assign(new Error('File size exceeds allowed limit'), { statusCode: 413 });
    let finalBuffer = buffer;
    if (category === 'curves') {
      try {
        const parsed = JSON.parse(buffer.toString('utf-8')) as Partial<CurveClipFile>;
        if (!parsed || !Array.isArray(parsed.points)) throw Object.assign(new Error('Curve JSON must contain a points array'), { statusCode: 400 });
        finalBuffer = Buffer.from(JSON.stringify({ schema: 'qwnsr-curve/1', name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : safeFile, points: normalizeCurvePoints(parsed.points) }, null, 2), 'utf-8');
      } catch (err) {
        if ((err as { statusCode?: number }).statusCode) throw err;
        throw Object.assign(new Error('Invalid curve JSON payload'), { statusCode: 400 });
      }
    }
    await fs.writeFile(resolveInside(canvasDir, 'assets', category, safeFile), finalBuffer);
    this.putAssetInLru(this.assetKey(name, folderName, category, safeFile), { buffer: finalBuffer, etag: computeEtag(finalBuffer), mimeType: getMimeType(safeFile), sizeBytes: finalBuffer.length, updatedAt: Date.now() });
    const rec = this.canvasMap.get(folderName);
    if (rec) {
      const catKey = category as keyof CanvasAssetsMap;
      if (!rec.assets[catKey].includes(safeFile)) rec.assets[catKey] = [...rec.assets[catKey], safeFile].sort();
      rec.library = null;
    }
    this.writes++;
    return { assetPath: `assets/${category}/${safeFile}`, fileName: safeFile, sizeBytes: finalBuffer.length, url: `/api/workspace/canvases/${encodeURIComponent(folderName)}/assets/${category}/${encodeURIComponent(safeFile)}` };
  }

  public async deleteAsset(rawFolderName: string, category: string, rawFileName: string): Promise<boolean> {
    if (!ALLOWED_ASSET_CATEGORIES.has(category)) throw Object.assign(new Error('Invalid asset category'), { statusCode: 400 });
    const { name, dir } = await this.getActiveWorkspace();
    const folderName = sanitizeSegment(rawFolderName);
    const relPath = sanitizeRelativeAssetPath(rawFileName);
    const fileName = relPath.split('/').pop() ?? relPath;
    await fs.rm(resolveInside(dir, folderName, 'assets', category, ...relPath.split('/')), { force: true });
    const key = this.assetKey(name, folderName, category, relPath);
    const existing = this.assetCache.get(key);
    if (existing) { this.assetCacheBytes -= existing.sizeBytes; this.assetCache.delete(key); }
    const rec = this.canvasMap.get(folderName);
    if (rec) {
      const catKey = category as keyof CanvasAssetsMap;
      rec.assets[catKey] = rec.assets[catKey].filter((f) => f !== fileName);
      rec.library = null;
    }
    this.writes++;
    return true;
  }

  public async getHardwareIo(): Promise<HardwareIoState | null> {
    if (this.hardwareIoLoaded) { this.hits++; return this.hardwareIoCache; }
    this.misses++;
    const { dir } = await this.getActiveWorkspace();
    try { this.hardwareIoCache = JSON.parse(await fs.readFile(resolveInside(dir, HARDWARE_IO_FILE), 'utf-8')) as HardwareIoState; }
    catch { this.hardwareIoCache = null; }
    this.hardwareIoLoaded = true;
    return this.hardwareIoCache;
  }

  public async saveHardwareIo(state: HardwareIoState): Promise<HardwareIoState> {
    const { dir } = await this.getActiveWorkspace();
    await fs.writeFile(resolveInside(dir, HARDWARE_IO_FILE), JSON.stringify(state, null, 2), 'utf-8');
    this.hardwareIoCache = state;
    this.hardwareIoLoaded = true;
    this.writes++;
    return state;
  }
}
