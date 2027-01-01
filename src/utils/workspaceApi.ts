import type { LoopNode, PerformanceScene, StudioCanvas, TimeSignature } from '../types/loop';
import type { CurveClipFile, HardwareIoState, LibraryClipEntry } from '../types/hardware';
import { bytesToBase64 } from './midiCodec';

export interface WorkspaceInfo {
  workspaceRoot: string;
  workspaceName: string;
  availableWorkspaces: string[];
  canvasFolders: {
    folderName: string;
    id: string;
    name: string;
    bpm: number;
    loopCount: number;
    updatedAt: number;
    assets: {
      audio: string[];
      midi: string[];
      curves: string[];
      recordings: string[];
    };
  }[];
}

export async function fetchWorkspaceInfo(): Promise<WorkspaceInfo> {
  const res = await fetch('/api/workspace');
  if (!res.ok) throw new Error('Failed to load workspace info');
  return res.json() as Promise<WorkspaceInfo>;
}

export async function selectWorkspace(name: string): Promise<WorkspaceInfo> {
  const res = await fetch('/api/workspace/select', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw new Error('Failed to switch workspace');
  return res.json() as Promise<WorkspaceInfo>;
}

export async function fetchWorkspaceCanvases(): Promise<{
  workspaceName: string;
  workspaceRoot: string;
  canvases: StudioCanvas[];
}> {
  const res = await fetch('/api/workspace/canvases');
  if (!res.ok) throw new Error('Failed to load workspace canvases');
  return res.json() as Promise<{ workspaceName: string; workspaceRoot: string; canvases: StudioCanvas[] }>;
}

export async function fetchCanvasYamlDetail(folderName: string): Promise<{
  canvas: StudioCanvas;
  yaml: string;
  assets: { audio: string[]; midi: string[]; curves: string[]; recordings: string[] };
}> {
  const res = await fetch(`/api/workspace/canvases/${encodeURIComponent(folderName)}`);
  if (!res.ok) throw new Error('Failed to load canvas YAML');
  return res.json() as Promise<{
    canvas: StudioCanvas;
    yaml: string;
    assets: { audio: string[]; midi: string[]; curves: string[]; recordings: string[] };
  }>;
}

export async function createWorkspaceCanvas(canvas: StudioCanvas): Promise<{ canvas: StudioCanvas; yaml: string }> {
  const res = await fetch('/api/workspace/canvases', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ canvas }),
  });
  if (!res.ok) throw new Error('Failed to create canvas');
  return res.json() as Promise<{ canvas: StudioCanvas; yaml: string }>;
}

export async function saveWorkspaceCanvas(canvas: StudioCanvas): Promise<{ canvas: StudioCanvas; yaml: string }> {
  const res = await fetch(`/api/workspace/canvases/${encodeURIComponent(canvas.folderName)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ canvas }),
  });
  if (!res.ok) throw new Error('Failed to save canvas.yaml');
  return res.json() as Promise<{ canvas: StudioCanvas; yaml: string }>;
}

export async function duplicateWorkspaceCanvas(folderName: string): Promise<{ canvas: StudioCanvas; yaml: string }> {
  const res = await fetch(`/api/workspace/canvases/${encodeURIComponent(folderName)}/duplicate`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error('Failed to duplicate canvas');
  return res.json() as Promise<{ canvas: StudioCanvas; yaml: string }>;
}

export async function deleteWorkspaceCanvas(folderName: string): Promise<void> {
  const res = await fetch(`/api/workspace/canvases/${encodeURIComponent(folderName)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('Failed to delete canvas');
}

export function getCanvasAssetUrl(folderName: string, assetPath: string): string {
  const parts = assetPath.split('/').filter(Boolean);
  // Expect ['assets', category, ...nestedSegments, fileName]
  const category = parts[1] ?? 'audio';
  const relSegments = parts.length > 2 ? parts.slice(2) : [parts[parts.length - 1] ?? ''];
  const encodedRelPath = relSegments.map((seg) => encodeURIComponent(seg)).join('/');
  return `/api/workspace/canvases/${encodeURIComponent(folderName)}/assets/${encodeURIComponent(category)}/${encodedRelPath}`;
}

export async function uploadCanvasAssetBytes(
  folderName: string,
  category: 'audio' | 'midi' | 'curves' | 'recordings',
  fileName: string,
  bytes: Uint8Array,
): Promise<{ assetPath: string; fileName: string; sizeBytes: number; url: string }> {
  const res = await fetch(
    `/api/workspace/canvases/${encodeURIComponent(folderName)}/assets/${encodeURIComponent(category)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName, dataBase64: bytesToBase64(bytes) }),
    },
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Upload failed' }));
    throw new Error((err as { error?: string }).error || 'Upload failed');
  }
  return res.json() as Promise<{ assetPath: string; fileName: string; sizeBytes: number; url: string }>;
}

export async function fetchCanvasLibrary(folderName: string): Promise<LibraryClipEntry[]> {
  const res = await fetch(`/api/workspace/canvases/${encodeURIComponent(folderName)}/library`);
  if (!res.ok) throw new Error('Failed to load clip library');
  const data = (await res.json()) as { entries: LibraryClipEntry[] };
  return data.entries ?? [];
}

export async function deleteCanvasAsset(
  folderName: string,
  category: 'audio' | 'midi' | 'curves' | 'recordings',
  fileName: string,
): Promise<void> {
  const encodedRel = fileName.split('/').filter(Boolean).map((s) => encodeURIComponent(s)).join('/');
  const res = await fetch(
    `/api/workspace/canvases/${encodeURIComponent(folderName)}/assets/${encodeURIComponent(category)}/${encodedRel}`,
    { method: 'DELETE' },
  );
  if (!res.ok) throw new Error('Failed to delete library file');
}

export async function fetchCurveClip(folderName: string, assetPath: string): Promise<CurveClipFile> {
  const res = await fetch(getCanvasAssetUrl(folderName, assetPath), { cache: 'no-store' });
  if (!res.ok) throw new Error('Failed to load curve clip');
  return res.json() as Promise<CurveClipFile>;
}

export async function saveCurveClip(
  folderName: string,
  fileName: string,
  clip: CurveClipFile,
): Promise<{ assetPath: string; fileName: string; sizeBytes: number; url: string }> {
  const safeName = fileName.toLowerCase().endsWith('.json') ? fileName : `${fileName}.curve.json`;
  const encoder = new TextEncoder();
  const bytes = encoder.encode(JSON.stringify(clip, null, 2));
  return uploadCanvasAssetBytes(folderName, 'curves', safeName, bytes);
}

export async function fetchHardwareIoConfig(): Promise<HardwareIoState | null> {
  const res = await fetch('/api/workspace/hardware-io', { cache: 'no-store' });
  if (!res.ok) return null;
  const data = (await res.json()) as { state: HardwareIoState | null };
  return data.state ?? null;
}

export async function saveHardwareIoConfig(state: HardwareIoState): Promise<void> {
  const res = await fetch('/api/workspace/hardware-io', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state }),
  });
  if (!res.ok) throw new Error('Failed to save hardware I/O settings');
}

// ── High-Performance GraphQL Client API ───────────────────────────────────────

export interface GraphQLClientResponse<T = Record<string, unknown>> {
  data?: T;
  errors?: Array<{ message: string; path?: string[] }>;
  extensions?: { elapsedMs: number; cachedAst: boolean };
}

export interface ServerCacheStats {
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

export async function graphqlQuery<T = Record<string, unknown>>(
  query: string,
  variables?: Record<string, unknown>,
  operationName?: string,
): Promise<T> {
  const res = await fetch('/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables, operationName }),
  });
  if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}`);
  const payload = (await res.json()) as GraphQLClientResponse<T>;
  if (payload.errors?.length) {
    throw new Error(payload.errors.map((e) => e.message).join('; '));
  }
  return payload.data as T;
}

export async function graphqlBatch<T extends unknown[] = Record<string, unknown>[]>(
  operations: Array<{ query: string; variables?: Record<string, unknown>; operationName?: string }>,
): Promise<GraphQLClientResponse<T[number]>[]> {
  const res = await fetch('/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(operations),
  });
  if (!res.ok) throw new Error(`GraphQL batch HTTP ${res.status}`);
  return res.json() as Promise<GraphQLClientResponse<T[number]>[]>;
}

export async function gqlUpdateCanvasSettings(
  folderName: string,
  settings: {
    name?: string;
    bpm?: number;
    timeSignature?: TimeSignature;
    swing?: number;
    masterVolume?: number;
    crossfader?: number;
  },
): Promise<StudioCanvas> {
  const data = await graphqlQuery<{ updateCanvasSettings: StudioCanvas }>(
    `mutation UpdateSettings($folderName: String!, $name: String, $bpm: Float, $timeSignature: String, $swing: Float, $masterVolume: Float, $crossfader: Float) {
      updateCanvasSettings(folderName: $folderName, name: $name, bpm: $bpm, timeSignature: $timeSignature, swing: $swing, masterVolume: $masterVolume, crossfader: $crossfader) {
        id folderName name bpm timeSignature swing masterVolume crossfader updatedAt
      }
    }`,
    { folderName, ...settings },
  );
  return data.updateCanvasSettings;
}

export async function gqlUpdateNodesBatch(
  folderName: string,
  patches: Array<Partial<LoopNode> & { id: string }>,
): Promise<LoopNode[]> {
  const data = await graphqlQuery<{ updateNodesBatch: LoopNode[] }>(
    `mutation UpdateNodesBatch($folderName: String!, $patches: [JSON!]!) {
      updateNodesBatch(folderName: $folderName, patches: $patches)
    }`,
    { folderName, patches },
  );
  return data.updateNodesBatch;
}

export async function gqlToggleStep(
  folderName: string,
  nodeId: string,
  stepIndex: number,
  active?: boolean,
): Promise<LoopNode> {
  const data = await graphqlQuery<{ toggleStep: LoopNode }>(
    `mutation ToggleStep($folderName: String!, $nodeId: String!, $stepIndex: Int!, $active: Boolean) {
      toggleStep(folderName: $folderName, nodeId: $nodeId, stepIndex: $stepIndex, active: $active) {
        id activePoints numPoints
      }
    }`,
    { folderName, nodeId, stepIndex, active },
  );
  return data.toggleStep;
}

export async function gqlCaptureScene(folderName: string, name: string, color?: string): Promise<PerformanceScene> {
  const data = await graphqlQuery<{ captureScene: PerformanceScene }>(
    `mutation CaptureScene($folderName: String!, $name: String!, $color: String) {
      captureScene(folderName: $folderName, name: $name, color: $color)
    }`,
    { folderName, name, color },
  );
  return data.captureScene;
}

export async function gqlApplyScene(folderName: string, sceneId: string): Promise<StudioCanvas> {
  const data = await graphqlQuery<{ applyScene: StudioCanvas }>(
    `mutation ApplyScene($folderName: String!, $sceneId: String!) {
      applyScene(folderName: $folderName, sceneId: $sceneId)
    }`,
    { folderName, sceneId },
  );
  return data.applyScene;
}

export async function gqlGetCacheStats(): Promise<ServerCacheStats> {
  const data = await graphqlQuery<{ cacheStats: ServerCacheStats }>(
    `{ cacheStats { workspaceName cachedCanvases cachedAssets assetCacheBytes assetCacheMaxBytes hits misses writes hitRate } }`,
  );
  return data.cacheStats;
}
