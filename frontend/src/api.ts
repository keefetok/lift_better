import type {
  AnalysisResult,
  ClipPrepConfig,
  LiftInputType,
  LiftType,
  ProgramData,
} from './types';
import {
  analyzeVideoOnDevice,
  exportStoryVideoOnDevice,
  generateOnDeviceDemoSquat,
  reclassifyClientSession,
} from './utils/clientPoseEngine';
import { DEFAULT_PROGRAM } from './utils/defaultProgram';

const PROGRAM_STORAGE_KEY = 'lift_better_ios_program_v2';
const API_BASE_STORAGE_KEY = 'lift_better_api_base_v1';

export function getApiBaseUrl(): string {
  return (localStorage.getItem(API_BASE_STORAGE_KEY) || '').trim().replace(/\/+$/, '');
}

export function setApiBaseUrl(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, '');
  if (!cleaned) {
    localStorage.removeItem(API_BASE_STORAGE_KEY);
  } else {
    localStorage.setItem(API_BASE_STORAGE_KEY, cleaned);
  }
}

export function resolveApiUrl(path: string): string {
  if (!path) return path;
  if (/^https?:\/\//i.test(path) || path.startsWith('blob:')) return path;
  const base = getApiBaseUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

export async function shareBlobFile(blob: Blob, filename: string): Promise<void> {
  const file = new File([blob], filename, { type: blob.type || 'video/mp4' });
  const nav = navigator as Navigator & {
    canShare?: (data?: ShareData) => boolean;
  };

  if (typeof nav.share === 'function' && typeof nav.canShare === 'function') {
    if (nav.canShare({ files: [file] })) {
      try {
        await nav.share({
          files: [file],
          title: 'Lift Better Analysis',
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }
  }

  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
}

/**
 * Primary Zero-PC Mode: Runs MediaPipe Pose CV + Biomechanics 100% on-device on the iPhone!
 * If the user explicitly configured a custom FastAPI CV Server URL in Settings, uses that first
 * and automatically falls back to on-device CV if unreachable.
 */
export async function uploadAndAnalyzeVideo(
  file: File,
  liftType: LiftInputType,
  onProgress?: (pct: number, stage: string) => void,
  prepConfig?: ClipPrepConfig
): Promise<AnalysisResult> {
  // Always run on-device when sleeve lock or trim calibration is active
  const customServer = prepConfig?.sleeveAnchor ? '' : getApiBaseUrl();
  if (customServer) {
    try {
      onProgress?.(20, 'Uploading to custom CV server...');
      const form = new FormData();
      form.append('video', file);
      form.append('lift_type', liftType);
      const res = await fetch(resolveApiUrl('/api/analyze'), { method: 'POST', body: form });
      if (res.ok) {
        const data: AnalysisResult = await res.json();
        return {
          ...data,
          video_url: resolveApiUrl(data.video_url),
          export_url: data.export_url ? resolveApiUrl(data.export_url) : null,
        };
      }
    } catch {
      // Fall through to 100% on-device MediaPipe CV!
    }
  }

  return analyzeVideoOnDevice(file, liftType, onProgress, prepConfig);
}

export async function loadSampleSquatSession(
  onProgress?: (pct: number, stage: string) => void
): Promise<AnalysisResult> {
  return generateOnDeviceDemoSquat(onProgress);
}

export async function updateSessionLiftType(
  sessionId: string,
  liftType: LiftType
): Promise<AnalysisResult> {
  const localUpdated = reclassifyClientSession(sessionId, liftType);
  if (localUpdated) {
    return localUpdated;
  }

  const res = await fetch(resolveApiUrl(`/api/sessions/${sessionId}/lift-type`), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lift_type: liftType }),
  });
  if (!res.ok) {
    throw new Error('Failed to update lift type');
  }
  return res.json();
}

export async function exportAndShareStoryVideo(
  analysis: AnalysisResult,
  videoSrcUrl: string,
  onProgress?: (pct: number) => void
): Promise<void> {
  // On-device session -> render 9:16 Story MP4 right on the iPhone via Canvas + MediaRecorder!
  if (analysis.session_id.startsWith('device-')) {
    const { blob, filename } = await exportStoryVideoOnDevice(
      analysis,
      videoSrcUrl,
      onProgress
    );
    await shareBlobFile(blob, filename);
    return;
  }

  // Optional remote server session
  const res = await fetch(resolveApiUrl(`/api/sessions/${analysis.session_id}/export`), {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error('Failed to render Story MP4');
  }
  const updated: AnalysisResult = await res.json();
  if (updated.export_url) {
    const dl = await fetch(resolveApiUrl(updated.export_url));
    const blob = await dl.blob();
    const filename = `lift_better_${updated.lift_type}_${updated.summary.rep_count}reps.mp4`;
    await shareBlobFile(blob, filename);
  }
}

/* ================================================================
   100% On-Device iPhone Storage for Session Tracker
   ================================================================ */

export function readLocalProgram(): ProgramData | null {
  try {
    const raw = localStorage.getItem(PROGRAM_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as ProgramData;
  } catch {
    return null;
  }
}

export function writeLocalProgram(program: ProgramData): void {
  try {
    localStorage.setItem(PROGRAM_STORAGE_KEY, JSON.stringify(program));
  } catch {
    // Ignore storage quota issues
  }
}

export async function fetchProgramTracker(): Promise<{
  program: ProgramData;
  syncedWithServer: boolean;
}> {
  const local = readLocalProgram();
  if (local) {
    return { program: local, syncedWithServer: false };
  }

  const seeded = structuredClone(DEFAULT_PROGRAM);
  writeLocalProgram(seeded);
  return { program: seeded, syncedWithServer: false };
}

export async function saveProgramTracker(
  program: ProgramData
): Promise<{ syncedWithServer: boolean }> {
  writeLocalProgram(program);
  const customServer = getApiBaseUrl();
  if (customServer) {
    try {
      const res = await fetch(resolveApiUrl('/api/program'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(program),
      });
      return { syncedWithServer: res.ok };
    } catch {
      return { syncedWithServer: false };
    }
  }
  return { syncedWithServer: false };
}

export async function resetProgramToDefault(): Promise<ProgramData> {
  const fresh = structuredClone(DEFAULT_PROGRAM);
  writeLocalProgram(fresh);
  return fresh;
}
