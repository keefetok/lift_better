import { readLocalProgram } from '../api';
import type { AnalysisResult, GeminiCoachVerdict, LiftType } from '../types';
import { getPersonalCalibrationOffset, rpeToRirLabel } from './rpeJudge';

const GEMINI_KEY_STORAGE = 'lift_better_gemini_api_key_v1';
const GEMINI_MODEL = 'gemini-2.5-flash';

export function getGeminiApiKey(): string {
  return (localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
}

export function setGeminiApiKey(key: string): void {
  const cleaned = key.trim();
  if (!cleaned) localStorage.removeItem(GEMINI_KEY_STORAGE);
  else localStorage.setItem(GEMINI_KEY_STORAGE, cleaned);
}

function seekOffscreen(video: HTMLVideoElement, tSec: number): Promise<void> {
  const safe = Math.max(0.001, Math.min(Math.max(0.01, (video.duration || 1) - 0.02), tSec));
  if (Math.abs(video.currentTime - safe) < 0.01 && video.readyState >= 2) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      video.removeEventListener('seeked', finish);
      resolve();
    };
    const timer = window.setTimeout(finish, 1200);
    video.addEventListener('seeked', finish, { once: true });
    try {
      video.currentTime = safe;
    } catch {
      finish();
    }
  });
}

async function extractLastRepKeyframes(
  videoUrl: string,
  analysis: AnalysisResult
): Promise<Array<{ label: string; base64: string }>> {
  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.preload = 'auto';
  video.style.position = 'fixed';
  video.style.left = '-9999px';
  video.style.width = '2px';
  video.style.height = '2px';
  video.style.opacity = '0.001';
  document.body.appendChild(video);

  try {
    await new Promise<void>((resolve, reject) => {
      if (video.readyState >= 2 && video.duration > 0) {
        resolve();
        return;
      }
      const timer = window.setTimeout(() => {
        if (video.videoWidth > 0) resolve();
        else reject(new Error('Could not decode video keyframes for AI Coach.'));
      }, 8000);
      const onOk = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.addEventListener('loadeddata', onOk, { once: true });
      video.addEventListener('canplay', onOk, { once: true });
      video.addEventListener(
        'error',
        () => {
          window.clearTimeout(timer);
          reject(new Error('Could not load clip for AI Coach.'));
        },
        { once: true }
      );
      video.load();
    });

    const lastRep = analysis.reps[analysis.reps.length - 1];
    const startT = analysis.summary.trim_start_sec ?? 0;
    const endT = analysis.summary.trim_end_sec ?? analysis.metadata.duration;

    const samplePoints: Array<{ label: string; t: number }> = lastRep
      ? [
          { label: 'Bottom / Start of drive', t: lastRep.bottom_time },
          {
            label: 'Sticking zone / Early ascent',
            t:
              lastRep.sticking_time ??
              lastRep.concentric_start_time + 0.35 * lastRep.concentric_duration,
          },
          {
            label: 'Mid-to-late concentric',
            t: lastRep.concentric_start_time + 0.72 * lastRep.concentric_duration,
          },
          { label: 'Lockout', t: lastRep.end_time },
        ]
      : [
          { label: 'Frame 1', t: startT + 0.2 * (endT - startT) },
          { label: 'Frame 2', t: startT + 0.5 * (endT - startT) },
          { label: 'Frame 3', t: startT + 0.8 * (endT - startT) },
        ];

    const srcW = video.videoWidth || 480;
    const srcH = video.videoHeight || 640;
    const scale = Math.min(1, 440 / Math.max(srcW, srcH));
    const cw = Math.max(1, Math.round(srcW * scale));
    const ch = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];

    const framesOut: Array<{ label: string; base64: string }> = [];
    for (const sp of samplePoints) {
      await seekOffscreen(video, sp.t);
      ctx.drawImage(video, 0, 0, cw, ch);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      const base64 = dataUrl.split(',')[1];
      if (base64) {
        framesOut.push({ label: sp.label, base64 });
      }
    }
    return framesOut;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
  }
}

function getSheetHistoryContext(liftType: LiftType): Array<{
  week: number;
  name: string;
  load: number;
  reps: string;
  rpe: number;
}> {
  const prog = readLocalProgram();
  if (!prog) return [];
  const matches: Array<{ week: number; name: string; load: number; reps: string; rpe: number }> =
    [];
  const catPrefix =
    liftType === 'squat' ? 'squat' : liftType === 'bench' ? 'bench' : 'deadlift';

  for (const wk of prog.weeks) {
    for (const day of wk.days) {
      for (const ex of day.exercises) {
        const isMatch =
          ex.category.includes(catPrefix) || ex.name.toLowerCase().includes(catPrefix);
        if (isMatch && ex.actual_load && ex.rpe) {
          matches.push({
            week: wk.week_number,
            name: ex.name,
            load: ex.actual_load,
            reps: ex.rep_scheme,
            rpe: ex.rpe,
          });
        }
      }
    }
  }
  return matches.slice(-6);
}

export async function askGeminiRpeCoach(
  analysis: AnalysisResult,
  videoUrl: string
): Promise<GeminiCoachVerdict> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'Add your free Gemini API key in the iOS App tab first to use the AI RPE Coach.'
    );
  }

  const keyframes = await extractLastRepKeyframes(videoUrl, analysis);
  const { offset, count } = getPersonalCalibrationOffset(analysis.lift_type);
  const sheetHistory = getSheetHistoryContext(analysis.lift_type);

  const telemetryPayload = {
    lift_type: analysis.lift_type,
    rep_count: analysis.summary.rep_count,
    avg_concentric_sec: analysis.summary.avg_concentric_time,
    fastest_concentric_sec: analysis.summary.fastest_concentric_time,
    slowest_concentric_sec: analysis.summary.slowest_concentric_time,
    velocity_dropoff_pct: analysis.summary.velocity_dropoff_pct,
    avg_velocity_ms: analysis.summary.avg_velocity_ms ?? null,
    slowest_velocity_ms: analysis.summary.slowest_velocity_ms ?? null,
    max_bar_drift_cm: analysis.summary.max_drift_cm ?? null,
    on_device_vbt_rpe: analysis.summary.rpe_judge?.rpe ?? null,
    personal_rpe_offset: count > 0 ? { offset, confirmed_sets: count } : null,
    symmetry: analysis.summary.symmetry
      ? {
          camera_view: analysis.summary.symmetry.camera_view,
          bar_tilt_deg: analysis.summary.symmetry.avg_bar_tilt_deg,
          hip_shift_pct: analysis.summary.symmetry.hip_shift_pct,
          forearm_L_R_deg: [
            analysis.summary.symmetry.left_forearm_deg,
            analysis.summary.symmetry.right_forearm_deg,
          ],
          toe_L_R_deg: [
            analysis.summary.symmetry.left_toe_deg,
            analysis.summary.symmetry.right_toe_deg,
          ],
        }
      : null,
    reps: analysis.reps.map((r) => ({
      rep: r.rep_number,
      conc_s: r.concentric_duration,
      ecc_s: r.eccentric_duration,
      vel_ms: r.mean_velocity_ms ?? null,
      drift_cm: r.bar_drift_cm ?? null,
      depth_ok: r.depth_passed,
      hip_shoot_deg: r.hip_shoot_deg ?? null,
      sticking_pct: r.sticking_height_pct ?? null,
      cue: r.form_cue ?? null,
    })),
    recent_sheet_logged_sets: sheetHistory,
  };

  const promptText = `You are an elite IPF powerlifting coach judging RPE (5.0 to 10.0 in 0.5 increments) for this ${analysis.lift_type} set.
Use BOTH the attached final-rep keyframes (for visual cues like bracing, depth, lockout, knee/bar stability, hitching) AND the exact CV telemetry JSON below (especially velocity m/s, velocity drop-off %, sticking points, hip shoot, and any personal_rpe_offset).

Telemetry JSON:
${JSON.stringify(telemetryPayload)}

Return ONLY valid JSON with this exact schema:
{
  "rpe": 8.5,
  "verdict": "One concise sentence explaining the RPE call using both speed and visual cues.",
  "cues": ["Short actionable cue 1", "Short actionable cue 2"]
}`;

  const parts: Array<Record<string, unknown>> = [{ text: promptText }];
  for (const kf of keyframes) {
    parts.push({ text: `Keyframe: ${kf.label}` });
    parts.push({
      inline_data: {
        mime_type: 'image/jpeg',
        data: kf.base64,
      },
    });
  }

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          temperature: 0.25,
          responseMimeType: 'application/json',
        },
      }),
    }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `Gemini API error (${res.status}): ${errText.slice(0, 140) || 'Check your API key in iOS App settings.'}`
    );
  }

  const data = await res.json();
  const rawText: string =
    data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!rawText) {
    throw new Error('Gemini returned an empty response.');
  }

  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleaned) as {
    rpe?: number;
    verdict?: string;
    cues?: string[];
  };

  const rpeNum = Math.max(
    5,
    Math.min(10, Math.round((Number(parsed.rpe) || analysis.summary.rpe_judge?.rpe || 8) * 2) / 2)
  );

  return {
    rpe: rpeNum,
    rir_label: rpeToRirLabel(rpeNum),
    verdict: parsed.verdict || 'RPE evaluated from bar speed and final-rep form.',
    cues: Array.isArray(parsed.cues) ? parsed.cues.slice(0, 3) : [],
    model: GEMINI_MODEL,
  };
}
