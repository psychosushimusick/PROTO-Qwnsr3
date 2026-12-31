import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Request, Response } from 'express';
import type { StudioCanvas } from './src/types/loop.ts';
import type { CurveClipFile, HardwareIoState, LibraryClipEntry } from './src/types/hardware.ts';
import { deserializeCanvasFromYaml, serializeCanvasToYaml } from './src/utils/canvasYaml.ts';
import { createStarterCanvases, normalizeCurvePoints, slugifyFolderName } from './src/utils/loopMath.ts';
import { encodeWavPcm16, extractWaveformPeaks, generateNeutralWaveSamples } from './src/utils/wavCodec.ts';
import { encodeMidiFile } from './src/utils/midiCodec.ts';

const PORT = Number(process.env.PORT || 3000);
const WORKSPACES_BASE = path.resolve(process.cwd(), 'qwnsr-workspaces');
const CONFIG_FILE = path.join(WORKSPACES_BASE, '.config.json');

const ALLOWED_ASSET_CATEGORIES = new Set(['audio', 'midi', 'curves', 'recordings']);
const ALLOWED_AUDIO_EXTS = new Set(['.wav', '.mp3', '.ogg', '.m4a', '.webm', '.flac', '.aac']);
const ALLOWED_MIDI_EXTS = new Set(['.mid', '.midi']);
const ALLOWED_CURVE_EXTS = new Set(['.json']);
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MAX_MIDI_BYTES = 2 * 1024 * 1024;
const MAX_CURVE_BYTES = 256 * 1024;
const HARDWARE_IO_FILE = 'hardware-io.json';

const DEFAULT_STARTER_CURVE: CurveClipFile = {
  schema: 'qwnsr-curve/1',
  name: 'Arch 1',
  points: [
    { id: 'pt-0', x: 0, y: 0 },
    { id: 'pt-1', x: 0.5, y: 1 },
    { id: 'pt-2', x: 1, y: 0 },
  ],
};

function sanitizeSegment(input: string, fallback = 'item'): string {
  const cleaned = input
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

function resolveInside(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error('Path traversal denied');
  }
  return resolvedTarget;
}

function getMimeType(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  switch (ext) {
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

async function readActiveWorkspaceName(): Promise<string> {
  try {
    const raw = await fs.readFile(CONFIG_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as { activeWorkspace?: string };
    if (parsed.activeWorkspace) {
      return sanitizeSegment(parsed.activeWorkspace, 'default');
    }
  } catch {
    // Ignore missing config
  }
  return 'default';
}

async function writeActiveWorkspaceName(name: string): Promise<string> {
  const safe = sanitizeSegment(name, 'default');
  await fs.mkdir(WORKSPACES_BASE, { recursive: true });
  await fs.writeFile(CONFIG_FILE, JSON.stringify({ activeWorkspace: safe }, null, 2), 'utf-8');
  return safe;
}

async function getActiveWorkspaceDir(): Promise<{ name: string; dir: string }> {
  const name = await readActiveWorkspaceName();
  const dir = resolveInside(WORKSPACES_BASE, name);
  await fs.mkdir(dir, { recursive: true });
  return { name, dir };
}

async function ensureCanvasAssetDirs(canvasDir: string) {
  await fs.mkdir(resolveInside(canvasDir, 'assets', 'audio'), { recursive: true });
  await fs.mkdir(resolveInside(canvasDir, 'assets', 'midi'), { recursive: true });
  await fs.mkdir(resolveInside(canvasDir, 'assets', 'curves'), { recursive: true });
  await fs.mkdir(resolveInside(canvasDir, 'assets', 'recordings'), { recursive: true });
}

async function ensureDefaultCurveClip(canvasDir: string) {
  const curvesDir = resolveInside(canvasDir, 'assets', 'curves');
  await fs.mkdir(curvesDir, { recursive: true });
  const existing = await listDirSafe(curvesDir);
  if (existing.length === 0) {
    await fs.writeFile(
      resolveInside(curvesDir, 'arch-1.curve.json'),
      JSON.stringify(DEFAULT_STARTER_CURVE, null, 2),
      'utf-8',
    );
  }
}

async function ensureReferencedStarterAssets(canvasDir: string) {
  await ensureCanvasAssetDirs(canvasDir);
  await ensureDefaultCurveClip(canvasDir);
  try {
    const raw = await fs.readFile(resolveInside(canvasDir, 'canvas.yaml'), 'utf-8');
    const folderName = path.basename(canvasDir);
    const canvas = deserializeCanvasFromYaml(raw, folderName);

    const audioLoop = canvas.loops.find((l) => l.kind === 'audio' && l.audio?.assetPath === 'assets/audio/sample-1.wav');
    if (audioLoop) {
      const target = resolveInside(canvasDir, 'assets', 'audio', 'sample-1.wav');
      try {
        await fs.access(target);
      } catch {
        const samples = generateNeutralWaveSamples(2.0, 22050, 220);
        await fs.writeFile(target, encodeWavPcm16([samples], 22050));
      }
    }

    const midiLoop = canvas.loops.find((l) => l.kind === 'midi' && l.midi?.assetPath === 'assets/midi/pattern-1.mid');
    if (midiLoop?.midi) {
      const target = resolveInside(canvasDir, 'assets', 'midi', 'pattern-1.mid');
      try {
        await fs.access(target);
      } catch {
        await fs.writeFile(target, encodeMidiFile(midiLoop.midi.notes, canvas.bpm, 480));
      }
    }
  } catch {
    // Ignore canvases without canvas.yaml
  }
}

async function listDirSafe(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isFile()).map((e) => e.name).sort();
  } catch {
    return [];
  }
}

async function listAvailableWorkspaces(): Promise<string[]> {
  try {
    await fs.mkdir(WORKSPACES_BASE, { recursive: true });
    const entries = await fs.readdir(WORKSPACES_BASE, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
  } catch {
    return ['default'];
  }
}

async function seedWorkspaceIfEmpty(workspaceDir: string) {
  const entries = await fs.readdir(workspaceDir, { withFileTypes: true });
  const hasCanvasFolder = entries.some((e) => e.isDirectory() && !e.name.startsWith('.'));
  if (hasCanvasFolder) return;

  const starters = createStarterCanvases();
  for (const canvas of starters) {
    const folderName = sanitizeSegment(canvas.folderName || slugifyFolderName(canvas.name), 'canvas-1');
    const canvasDir = resolveInside(workspaceDir, folderName);
    await ensureCanvasAssetDirs(canvasDir);

    // Seed real audio sample WAV file for starter audio loop
    const samples = generateNeutralWaveSamples(2.0, 22050, 220);
    const peaks = extractWaveformPeaks(samples, 96);
    const wavBytes = encodeWavPcm16([samples], 22050);
    await fs.writeFile(resolveInside(canvasDir, 'assets', 'audio', 'sample-1.wav'), wavBytes);

    // Seed real MIDI file for starter midi loop
    const midiLoop = canvas.loops.find((l) => l.kind === 'midi');
    if (midiLoop?.midi) {
      const midiBytes = encodeMidiFile(midiLoop.midi.notes, canvas.bpm, 480);
      await fs.writeFile(resolveInside(canvasDir, 'assets', 'midi', 'pattern-1.mid'), midiBytes);
    }

    // Seed starter normalized curve clip
    await ensureDefaultCurveClip(canvasDir);

    // Store extracted waveform peaks on the starter audio node
    const audioLoop = canvas.loops.find((l) => l.kind === 'audio');
    if (audioLoop?.audio) {
      audioLoop.audio.waveformPeaks = peaks;
    }

    const yamlText = serializeCanvasToYaml({ ...canvas, folderName });
    await fs.writeFile(resolveInside(canvasDir, 'canvas.yaml'), yamlText, 'utf-8');
  }
}

async function loadAllCanvases(workspaceDir: string): Promise<StudioCanvas[]> {
  await seedWorkspaceIfEmpty(workspaceDir);
  const entries = await fs.readdir(workspaceDir, { withFileTypes: true });
  const canvases: StudioCanvas[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const folderName = entry.name;
    const yamlPath = resolveInside(workspaceDir, folderName, 'canvas.yaml');
    try {
      const raw = await fs.readFile(yamlPath, 'utf-8');
      const canvas = deserializeCanvasFromYaml(raw, folderName);
      canvases.push(canvas);
    } catch {
      // Skip folders without valid canvas.yaml
    }
  }

  canvases.sort((a, b) => b.updatedAt - a.updatedAt);
  return canvases;
}

async function buildWorkspaceSummary(workspaceName: string, workspaceDir: string) {
  const canvases = await loadAllCanvases(workspaceDir);
  const availableWorkspaces = await listAvailableWorkspaces();

  const canvasFolders = await Promise.all(
    canvases.map(async (c) => {
      const canvasDir = resolveInside(workspaceDir, c.folderName);
      return {
        folderName: c.folderName,
        id: c.id,
        name: c.name,
        bpm: c.bpm,
        loopCount: c.loops.length,
        updatedAt: c.updatedAt,
        assets: {
          audio: await listDirSafe(resolveInside(canvasDir, 'assets', 'audio')),
          midi: await listDirSafe(resolveInside(canvasDir, 'assets', 'midi')),
          curves: await listDirSafe(resolveInside(canvasDir, 'assets', 'curves')),
          recordings: await listDirSafe(resolveInside(canvasDir, 'assets', 'recordings')),
        },
      };
    }),
  );

  return {
    workspaceRoot: path.join('qwnsr-workspaces', workspaceName),
    workspaceName,
    availableWorkspaces,
    canvasFolders,
  };
}

async function uniqueFolderName(workspaceDir: string, preferred: string): Promise<string> {
  const base = sanitizeSegment(slugifyFolderName(preferred), 'canvas');
  let candidate = base;
  let counter = 2;
  while (true) {
    const dir = resolveInside(workspaceDir, candidate);
    try {
      await fs.access(dir);
      candidate = `${base}-${counter++}`;
    } catch {
      return candidate;
    }
  }
}

async function startServer() {
  await fs.mkdir(WORKSPACES_BASE, { recursive: true });
  const initialWs = await getActiveWorkspaceDir();
  await seedWorkspaceIfEmpty(initialWs.dir);
  const existingEntries = await fs.readdir(initialWs.dir, { withFileTypes: true });
  for (const entry of existingEntries) {
    if (entry.isDirectory() && !entry.name.startsWith('.')) {
      await ensureReferencedStarterAssets(resolveInside(initialWs.dir, entry.name));
    }
  }

  const app = express();
  app.use(express.json({ limit: '40mb' }));

  app.get('/api/workspace', async (_req: Request, res: Response) => {
    try {
      const { name, dir } = await getActiveWorkspaceDir();
      const summary = await buildWorkspaceSummary(name, dir);
      res.json(summary);
    } catch (err) {
      console.error('GET /api/workspace failed:', err);
      res.status(500).json({ error: 'Failed to inspect workspace' });
    }
  });

  app.post('/api/workspace/select', async (req: Request, res: Response) => {
    try {
      const rawName = String(req.body?.name ?? '').trim();
      if (!rawName) {
        res.status(400).json({ error: 'Workspace name is required' });
        return;
      }
      const safeName = sanitizeSegment(slugifyFolderName(rawName), 'default');
      await writeActiveWorkspaceName(safeName);
      const dir = resolveInside(WORKSPACES_BASE, safeName);
      await fs.mkdir(dir, { recursive: true });
      await seedWorkspaceIfEmpty(dir);
      const summary = await buildWorkspaceSummary(safeName, dir);
      res.json(summary);
    } catch (err) {
      console.error('POST /api/workspace/select failed:', err);
      res.status(500).json({ error: 'Failed to switch workspace' });
    }
  });

  app.get('/api/workspace/canvases', async (_req: Request, res: Response) => {
    try {
      const { name, dir } = await getActiveWorkspaceDir();
      const canvases = await loadAllCanvases(dir);
      res.json({ workspaceName: name, workspaceRoot: path.join('qwnsr-workspaces', name), canvases });
    } catch (err) {
      console.error('GET /api/workspace/canvases failed:', err);
      res.status(500).json({ error: 'Failed to load canvases' });
    }
  });

  app.get('/api/workspace/canvases/:folderName', async (req: Request, res: Response) => {
    try {
      const { dir } = await getActiveWorkspaceDir();
      const folderName = sanitizeSegment(req.params.folderName);
      const canvasDir = resolveInside(dir, folderName);
      const yamlText = await fs.readFile(resolveInside(canvasDir, 'canvas.yaml'), 'utf-8');
      const canvas = deserializeCanvasFromYaml(yamlText, folderName);
      const assets = {
        audio: await listDirSafe(resolveInside(canvasDir, 'assets', 'audio')),
        midi: await listDirSafe(resolveInside(canvasDir, 'assets', 'midi')),
        curves: await listDirSafe(resolveInside(canvasDir, 'assets', 'curves')),
        recordings: await listDirSafe(resolveInside(canvasDir, 'assets', 'recordings')),
      };
      res.json({ canvas, yaml: yamlText, assets });
    } catch (err) {
      res.status(404).json({ error: 'Canvas folder not found' });
    }
  });

  app.post('/api/workspace/canvases', async (req: Request, res: Response) => {
    try {
      const { dir } = await getActiveWorkspaceDir();
      const input = req.body?.canvas as StudioCanvas | undefined;
      if (!input || typeof input.name !== 'string') {
        res.status(400).json({ error: 'Invalid canvas payload' });
        return;
      }
      const folderName = await uniqueFolderName(dir, input.folderName || input.name);
      const canvasDir = resolveInside(dir, folderName);
      await ensureCanvasAssetDirs(canvasDir);
      const nextCanvas: StudioCanvas = {
        ...input,
        folderName,
        updatedAt: Date.now(),
      };
      const yamlText = serializeCanvasToYaml(nextCanvas);
      await fs.writeFile(resolveInside(canvasDir, 'canvas.yaml'), yamlText, 'utf-8');
      res.status(201).json({ canvas: nextCanvas, yaml: yamlText });
    } catch (err) {
      console.error('POST /api/workspace/canvases failed:', err);
      res.status(500).json({ error: 'Failed to create canvas folder' });
    }
  });

  app.put('/api/workspace/canvases/:folderName', async (req: Request, res: Response) => {
    try {
      const { dir } = await getActiveWorkspaceDir();
      const folderName = sanitizeSegment(req.params.folderName);
      const input = req.body?.canvas as StudioCanvas | undefined;
      if (!input || !Array.isArray(input.loops)) {
        res.status(400).json({ error: 'Invalid canvas payload' });
        return;
      }
      const canvasDir = resolveInside(dir, folderName);
      await ensureCanvasAssetDirs(canvasDir);
      const nextCanvas: StudioCanvas = {
        ...input,
        folderName,
        updatedAt: Date.now(),
      };
      const yamlText = serializeCanvasToYaml(nextCanvas);
      await fs.writeFile(resolveInside(canvasDir, 'canvas.yaml'), yamlText, 'utf-8');
      res.json({ canvas: nextCanvas, yaml: yamlText });
    } catch (err) {
      console.error('PUT /api/workspace/canvases/:folderName failed:', err);
      res.status(500).json({ error: 'Failed to save canvas.yaml' });
    }
  });

  app.delete('/api/workspace/canvases/:folderName', async (req: Request, res: Response) => {
    try {
      const { dir } = await getActiveWorkspaceDir();
      const folderName = sanitizeSegment(req.params.folderName);
      const canvasDir = resolveInside(dir, folderName);
      await fs.rm(canvasDir, { recursive: true, force: true });
      res.json({ ok: true });
    } catch (err) {
      console.error('DELETE /api/workspace/canvases/:folderName failed:', err);
      res.status(500).json({ error: 'Failed to delete canvas folder' });
    }
  });

  app.post('/api/workspace/canvases/:folderName/assets/:category', async (req: Request, res: Response) => {
    try {
      const category = req.params.category;
      if (!ALLOWED_ASSET_CATEGORIES.has(category)) {
        res.status(400).json({ error: 'Invalid asset category' });
        return;
      }
      const { dir } = await getActiveWorkspaceDir();
      const folderName = sanitizeSegment(req.params.folderName);
      const canvasDir = resolveInside(dir, folderName);
      await ensureCanvasAssetDirs(canvasDir);

      const rawFileName = String(req.body?.fileName ?? '');
      const dataBase64 = String(req.body?.dataBase64 ?? '');
      if (!rawFileName || !dataBase64) {
        res.status(400).json({ error: 'fileName and dataBase64 are required' });
        return;
      }

      const safeFile = sanitizeSegment(
        rawFileName,
        category === 'midi' ? 'pattern.mid' : category === 'curves' ? 'curve-1.curve.json' : 'sample.wav',
      );
      const ext = path.extname(safeFile).toLowerCase();
      if (category === 'midi' && !ALLOWED_MIDI_EXTS.has(ext)) {
        res.status(400).json({ error: 'MIDI file must end in .mid or .midi' });
        return;
      }
      if (category === 'curves' && !ALLOWED_CURVE_EXTS.has(ext)) {
        res.status(400).json({ error: 'Curve file must end in .json' });
        return;
      }
      if ((category === 'audio' || category === 'recordings') && !ALLOWED_AUDIO_EXTS.has(ext)) {
        res.status(400).json({ error: 'Unsupported audio file extension' });
        return;
      }

      const buffer = Buffer.from(dataBase64, 'base64');
      const maxSize =
        category === 'midi' ? MAX_MIDI_BYTES : category === 'curves' ? MAX_CURVE_BYTES : MAX_AUDIO_BYTES;
      if (buffer.length === 0 || buffer.length > maxSize) {
        res.status(413).json({ error: 'File size exceeds allowed limit' });
        return;
      }

      let finalBuffer = buffer;
      if (category === 'curves') {
        try {
          const parsed = JSON.parse(buffer.toString('utf-8')) as Partial<CurveClipFile>;
          if (!parsed || !Array.isArray(parsed.points)) {
            res.status(400).json({ error: 'Curve JSON must contain a points array' });
            return;
          }
          const sanitized: CurveClipFile = {
            schema: 'qwnsr-curve/1',
            name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : safeFile,
            points: normalizeCurvePoints(parsed.points),
          };
          finalBuffer = Buffer.from(JSON.stringify(sanitized, null, 2), 'utf-8');
        } catch {
          res.status(400).json({ error: 'Invalid curve JSON payload' });
          return;
        }
      }

      const targetPath = resolveInside(canvasDir, 'assets', category, safeFile);
      await fs.writeFile(targetPath, finalBuffer);
      const assetPath = `assets/${category}/${safeFile}`;
      res.status(201).json({
        assetPath,
        fileName: safeFile,
        sizeBytes: finalBuffer.length,
        url: `/api/workspace/canvases/${encodeURIComponent(folderName)}/assets/${category}/${encodeURIComponent(safeFile)}`,
      });
    } catch (err) {
      console.error('Asset upload failed:', err);
      res.status(500).json({ error: 'Failed to save asset file' });
    }
  });

  app.get('/api/workspace/canvases/:folderName/library', async (req: Request, res: Response) => {
    try {
      const { dir } = await getActiveWorkspaceDir();
      const folderName = sanitizeSegment(req.params.folderName);
      const canvasDir = resolveInside(dir, folderName);
      await ensureReferencedStarterAssets(canvasDir);

      const categories: Array<{
        category: 'audio' | 'recordings' | 'midi' | 'curves';
        kind: 'audio' | 'midi' | 'curve';
      }> = [
        { category: 'audio', kind: 'audio' },
        { category: 'recordings', kind: 'audio' },
        { category: 'midi', kind: 'midi' },
        { category: 'curves', kind: 'curve' },
      ];

      const entries: LibraryClipEntry[] = [];
      for (const { category, kind } of categories) {
        const catDir = resolveInside(canvasDir, 'assets', category);
        const files = await listDirSafe(catDir);
        for (const fileName of files) {
          try {
            const stat = await fs.stat(resolveInside(catDir, fileName));
            entries.push({
              assetPath: `assets/${category}/${fileName}`,
              fileName,
              category,
              kind,
              sizeBytes: stat.size,
              updatedAt: stat.mtimeMs,
            });
          } catch {
            // Skip unreadable file
          }
        }
      }

      entries.sort((a, b) => a.kind.localeCompare(b.kind) || b.updatedAt - a.updatedAt);
      res.json({ entries });
    } catch (err) {
      console.error('Library listing failed:', err);
      res.status(500).json({ error: 'Failed to list canvas library' });
    }
  });

  app.delete('/api/workspace/canvases/:folderName/assets/:category/:fileName', async (req: Request, res: Response) => {
    try {
      const category = req.params.category;
      if (!ALLOWED_ASSET_CATEGORIES.has(category)) {
        res.status(400).json({ error: 'Invalid asset category' });
        return;
      }
      const { dir } = await getActiveWorkspaceDir();
      const folderName = sanitizeSegment(req.params.folderName);
      const fileName = sanitizeSegment(req.params.fileName);
      const filePath = resolveInside(dir, folderName, 'assets', category, fileName);
      await fs.rm(filePath, { force: true });
      res.json({ ok: true });
    } catch (err) {
      console.error('Asset delete failed:', err);
      res.status(500).json({ error: 'Failed to delete asset file' });
    }
  });

  app.get('/api/workspace/hardware-io', async (_req: Request, res: Response) => {
    try {
      const { dir } = await getActiveWorkspaceDir();
      const filePath = resolveInside(dir, HARDWARE_IO_FILE);
      try {
        const raw = await fs.readFile(filePath, 'utf-8');
        const state = JSON.parse(raw) as HardwareIoState;
        res.json({ state });
      } catch {
        res.json({ state: null });
      }
    } catch (err) {
      console.error('GET /api/workspace/hardware-io failed:', err);
      res.status(500).json({ error: 'Failed to load hardware I/O settings' });
    }
  });

  app.put('/api/workspace/hardware-io', async (req: Request, res: Response) => {
    try {
      const { dir } = await getActiveWorkspaceDir();
      const state = req.body?.state as HardwareIoState | undefined;
      if (!state || typeof state !== 'object' || !state.audioDriver) {
        res.status(400).json({ error: 'Invalid hardware I/O payload' });
        return;
      }
      const filePath = resolveInside(dir, HARDWARE_IO_FILE);
      await fs.writeFile(filePath, JSON.stringify(state, null, 2), 'utf-8');
      res.json({ ok: true, state });
    } catch (err) {
      console.error('PUT /api/workspace/hardware-io failed:', err);
      res.status(500).json({ error: 'Failed to save hardware I/O settings' });
    }
  });

  app.get('/api/workspace/canvases/:folderName/assets/:category/:fileName', async (req: Request, res: Response) => {
    try {
      const category = req.params.category;
      if (!ALLOWED_ASSET_CATEGORIES.has(category)) {
        res.status(400).json({ error: 'Invalid asset category' });
        return;
      }
      const { dir } = await getActiveWorkspaceDir();
      const folderName = sanitizeSegment(req.params.folderName);
      const fileName = sanitizeSegment(req.params.fileName);
      const filePath = resolveInside(dir, folderName, 'assets', category, fileName);
      const content = await fs.readFile(filePath);
      res.setHeader('Content-Type', getMimeType(fileName));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.send(content);
    } catch {
      res.status(404).json({ error: 'Asset not found' });
    }
  });

  app.post('/api/workspace/canvases/:folderName/duplicate', async (req: Request, res: Response) => {
    try {
      const { dir } = await getActiveWorkspaceDir();
      const sourceFolder = sanitizeSegment(req.params.folderName);
      const sourceDir = resolveInside(dir, sourceFolder);
      const rawYaml = await fs.readFile(resolveInside(sourceDir, 'canvas.yaml'), 'utf-8');
      const sourceCanvas = deserializeCanvasFromYaml(rawYaml, sourceFolder);
      const targetFolder = await uniqueFolderName(dir, `${sourceFolder}-copy`);
      const targetDir = resolveInside(dir, targetFolder);
      await fs.cp(sourceDir, targetDir, { recursive: true });
      await ensureCanvasAssetDirs(targetDir);
      const copyCanvas: StudioCanvas = {
        ...sourceCanvas,
        id: `canvas-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        folderName: targetFolder,
        name: `${sourceCanvas.name} copy`,
        updatedAt: Date.now(),
      };
      const yamlText = serializeCanvasToYaml(copyCanvas);
      await fs.writeFile(resolveInside(targetDir, 'canvas.yaml'), yamlText, 'utf-8');
      res.status(201).json({ canvas: copyCanvas, yaml: yamlText });
    } catch (err) {
      console.error('Duplicate canvas failed:', err);
      res.status(500).json({ error: 'Failed to duplicate canvas' });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Qwnsr workspace server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Qwnsr server:', err);
  process.exit(1);
});
