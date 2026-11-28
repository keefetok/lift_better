import type { AnalysisResult, LiftInputType, LiftType } from './types';

export async function uploadAndAnalyzeVideo(
  file: File,
  liftType: LiftInputType
): Promise<AnalysisResult> {
  const form = new FormData();
  form.append('video', file);
  form.append('lift_type', liftType);

  const res = await fetch('/api/analyze', {
    method: 'POST',
    body: form,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || 'Failed to analyze video');
  }
  return res.json();
}

export async function loadSampleSquatSession(): Promise<AnalysisResult> {
  const res = await fetch('/api/demo', { method: 'POST' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || 'Failed to generate sample squat session');
  }
  return res.json();
}

export async function updateSessionLiftType(
  sessionId: string,
  liftType: LiftType
): Promise<AnalysisResult> {
  const res = await fetch(`/api/sessions/${sessionId}/lift-type`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lift_type: liftType }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || 'Failed to update lift type');
  }
  return res.json();
}

export async function exportStoryVideo(sessionId: string): Promise<AnalysisResult> {
  const res = await fetch(`/api/sessions/${sessionId}/export`, {
    method: 'POST',
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || 'Failed to render Story MP4');
  }
  return res.json();
}
