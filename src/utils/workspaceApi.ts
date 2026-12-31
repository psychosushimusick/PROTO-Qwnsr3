import type { StudioCanvas } from '../types/loop';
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
  // Expect ['assets', category, fileName]
  const category = parts[1] ?? 'audio';
  const fileName = parts[2] ?? parts[parts.length - 1] ?? '';
  return `/api/workspace/canvases/${encodeURIComponent(folderName)}/assets/${encodeURIComponent(category)}/${encodeURIComponent(fileName)}`;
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
  const res = await fetch(
    `/api/workspace/canvases/${encodeURIComponent(folderName)}/assets/${encodeURIComponent(category)}/${encodeURIComponent(fileName)}`,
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
