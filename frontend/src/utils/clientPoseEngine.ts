import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type {
  AnalysisResult,
  ClipPrepConfig,
  JointPoint,
  LiftInputType,
  LiftType,
  VideoMetadata,
  WorldJointPoint,
} from '../types';
import { BarbellSleeveTracker } from './barbellSleeveTracker';
import {
  analyzePoseSequenceClient,
  type BiomechanicsOptions,
  type RawPoseFrame,
} from './clientBiomechanics';

const WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm';
const POSE_MODEL_HEAVY_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task';
const POSE_MODEL_FULL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task';

const LANDMARK_MAP: Record<number, string> = {
  0: 'nose',
  7: 'left_ear',
  8: 'right_ear',
  11: 'left_shoulder',
  12: 'right_shoulder',
  13: 'left_elbow',
  14: 'right_elbow',
  15: 'left_wrist',
  16: 'right_wrist',
  23: 'left_hip',
  24: 'right_hip',
  25: 'left_knee',
  26: 'right_knee',
  27: 'left_ankle',
  28: 'right_ankle',
  29: 'left_heel',
  30: 'right_heel',
  31: 'left_foot_index',
  32: 'right_foot_index',
};

interface CachedClientSession {
  videoBlobUrl: string;
  metadata: VideoMetadata;
  effectiveFps: number;
  rawFrames: RawPoseFrame[];
  biomechOpts?: BiomechanicsOptions;
}

const CLIENT_SESSIONS = new Map<string, CachedClientSession>();
let landmarkerPromise: Promise<PoseLandmarker> | null = null;
// MediaPipe VIDEO mode requires strictly monotonic timestamps across ALL clips in a session
let globalVideoClockMs = 0;

async function getOnDevicePoseLandmarker(): Promise<PoseLandmarker> {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(WASM_CDN);
      // Try Heavy model (best accuracy for occluded elbows/hips/feet) -> Full fallback, GPU -> CPU
      const configs: Array<{ url: string; delegate: 'GPU' | 'CPU' }> = [
        { url: POSE_MODEL_HEAVY_URL, delegate: 'GPU' },
        { url: POSE_MODEL_HEAVY_URL, delegate: 'CPU' },
        { url: POSE_MODEL_FULL_URL, delegate: 'GPU' },
        { url: POSE_MODEL_FULL_URL, delegate: 'CPU' },
      ];
      let lastErr: unknown = null;
      for (const cfg of configs) {
        try {
          return await PoseLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: cfg.url,
              delegate: cfg.delegate,
            },
            runningMode: 'VIDEO',
            numPoses: 1,
            minPoseDetectionConfidence: 0.5,
            minPosePresenceConfidence: 0.5,
            minTrackingConfidence: 0.55,
          });
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr || new Error('Could not initialize on-device Pose AI model');
    })().catch((err) => {
      // Never cache a rejected promise permanently
      landmarkerPromise = null;
      throw err;
    });
  }
  return landmarkerPromise;
}

function seekVideoTo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  const safeTarget = Math.max(0, timeSec);
  if (Math.abs(video.currentTime - safeTarget) < 0.004 && video.readyState >= 2) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener('seeked', finish);
      resolve();
    };
    const timer = window.setTimeout(finish, 1200);
    video.addEventListener('seeked', finish, { once: true });
    try {
      video.currentTime = safeTarget;
    } catch {
      finish();
    }
  });
}

function waitForVideoReady(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= 2 && video.duration > 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('canplay', onReady);
      video.removeEventListener('loadedmetadata', onMeta);
      video.removeEventListener('error', onErr);
    };
    const onReady = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onMeta = () => {
      // On iOS Safari, nudging currentTime after metadata forces first-frame decode
      if (video.readyState >= 2) {
        onReady();
      } else {
        try {
          video.currentTime = 0.01;
        } catch {
          // Ignore seek errors before ready
        }
      }
    };
    const onErr = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Could not decode this video format on your device.'));
    };
    const timer = window.setTimeout(() => {
      if (video.videoWidth > 0 && video.duration > 0) {
        onReady();
      } else {
        onErr();
      }
    }, 12000);

    video.addEventListener('loadeddata', onReady);
    video.addEventListener('canplay', onReady);
    video.addEventListener('loadedmetadata', onMeta);
    video.addEventListener('error', onErr);
    video.load();
  });
}

/**
 * Run MediaPipe PoseLandmarker 100% on-device (iPhone Safari / Standalone PWA)
 * without needing any Python/PC server!
 */
export async function analyzeVideoOnDevice(
  file: File,
  liftInput: LiftInputType,
  onProgress?: (pct: number, stage: string) => void,
  prepConfig?: ClipPrepConfig
): Promise<AnalysisResult> {
  onProgress?.(4, 'Loading on-device Pose AI model...');
  const landmarker = await getOnDevicePoseLandmarker();

  onProgress?.(8, 'Decoding video frames...');
  const videoBlobUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.src = videoBlobUrl;
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.preload = 'auto';
  // iOS Safari requires the video element to be attached to DOM for reliable offscreen frame decode
  video.style.position = 'fixed';
  video.style.left = '-9999px';
  video.style.top = '0';
  video.style.width = '2px';
  video.style.height = '2px';
  video.style.opacity = '0.001';
  video.style.pointerEvents = 'none';
  document.body.appendChild(video);

  try {
    await waitForVideoReady(video);

    const fullDuration = Math.max(0.1, Number.isFinite(video.duration) ? video.duration : 0.1);
    const srcWidth = video.videoWidth || 720;
    const srcHeight = video.videoHeight || 1280;

    const trimStart = Math.max(
      0,
      Math.min(fullDuration - 0.1, prepConfig?.trimStartSec ?? 0)
    );
    const trimEnd = Math.max(
      trimStart + 0.1,
      Math.min(fullDuration, prepConfig?.trimEndSec && prepConfig.trimEndSec > trimStart ? prepConfig.trimEndSec : fullDuration)
    );
    const trimmedDuration = Math.max(0.1, trimEnd - trimStart);

    // Higher 20fps sampling on trimmed <=16s clips for crisp sticking-point & m/s precision
    const sampleFps = trimmedDuration <= 16 ? 20 : trimmedDuration > 28 ? 12 : 15;
    const totalSamples = Math.max(2, Math.floor(trimmedDuration * sampleFps));

    // 640px max dim gives ~78% more pixel detail on elbows, hips, knees & feet than 480px
    const maxInfDim = 640;
    const scale = Math.min(1, maxInfDim / Math.max(srcWidth, srcHeight));
    const infW = Math.max(1, Math.round(srcWidth * scale));
    const infH = Math.max(1, Math.round(srcHeight * scale));

    const hasSleeveAnchor = Boolean(prepConfig?.sleeveAnchor);
    const canvas = document.createElement('canvas');
    canvas.width = infW;
    canvas.height = infH;
    const ctx = canvas.getContext('2d', { willReadFrequently: hasSleeveAnchor });
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas for pose tracking');
    }

    const sleeveTracker = prepConfig?.sleeveAnchor
      ? new BarbellSleeveTracker(
          infW,
          infH,
          prepConfig.sleeveAnchor.x,
          prepConfig.sleeveAnchor.y,
          prepConfig.plateNormHeight
        )
      : null;

    const rawFrames: RawPoseFrame[] = [];
    const stepMs = Math.max(10, Math.round(1000 / sampleFps));

    for (let i = 0; i <= totalSamples; i += 1) {
      const tSec = Math.min(Math.max(0, trimEnd - 0.012), trimStart + i / sampleFps);
      await seekVideoTo(video, tSec);
      ctx.drawImage(video, 0, 0, infW, infH);

      // 1. Optical sleeve template tracking (when user tapped barbell endcap)
      const sleevePt = sleeveTracker ? sleeveTracker.processFrame(ctx, i) : null;

      // 2. MediaPipe full-body pose landmarks
      globalVideoClockMs += stepMs;
      const result = landmarker.detectForVideo(canvas, globalVideoClockMs);

      const joints: Record<string, JointPoint> = {};
      const worldJoints: Record<string, WorldJointPoint> = {};
      let detected = false;

      if (result.landmarks && result.landmarks.length > 0) {
        detected = true;
        const lms = result.landmarks[0];
        const wlms =
          result.worldLandmarks && result.worldLandmarks.length > 0
            ? result.worldLandmarks[0]
            : null;
        for (const [idxStr, name] of Object.entries(LANDMARK_MAP)) {
          const idxNum = Number(idxStr);
          const lm = lms[idxNum];
          if (lm) {
            joints[name] = {
              x: Math.round(lm.x * 100000) / 100000,
              y: Math.round(lm.y * 100000) / 100000,
              visibility: Math.round((lm.visibility ?? 1) * 10000) / 10000,
            };
          }
          const wlm = wlms ? wlms[idxNum] : null;
          if (wlm) {
            worldJoints[name] = {
              x: Math.round(wlm.x * 10000) / 10000,
              y: Math.round(wlm.y * 10000) / 10000,
              z: Math.round(wlm.z * 10000) / 10000,
              visibility: Math.round((wlm.visibility ?? lm?.visibility ?? 1) * 10000) / 10000,
            };
          }
        }
      }

      rawFrames.push({
        frame_index: i,
        timestamp: Math.round(tSec * 10000) / 10000,
        detected,
        joints,
        world_joints: Object.keys(worldJoints).length ? worldJoints : undefined,
        sleeve_x: sleevePt ? sleevePt.x : null,
        sleeve_y: sleevePt ? sleevePt.y : null,
      });

      if (i % 3 === 0 || i === totalSamples) {
        const pct = Math.min(96, Math.round(((i + 1) / (totalSamples + 1)) * 86) + 10);
        const label = sleeveTracker
          ? `Tracking locked sleeve & joints (${pct}%)...`
          : `Tracking barbell & joints (${pct}%)...`;
        onProgress?.(pct, label);
        // Yield briefly so iOS repaints the progress bar smoothly
        await new Promise((r) => window.setTimeout(r, 0));
      }
    }

    const metadata: VideoMetadata = {
      width: srcWidth,
      height: srcHeight,
      fps: sampleFps,
      frame_count: rawFrames.length,
      duration: Math.round(fullDuration * 1000) / 1000,
    };

    const biomechOpts: BiomechanicsOptions = {
      videoWidth: srcWidth,
      videoHeight: srcHeight,
      trimStartSec: Math.round(trimStart * 100) / 100,
      trimEndSec: Math.round(trimEnd * 100) / 100,
      sleeveLocked: hasSleeveAnchor,
      plateNormHeight: prepConfig?.plateNormHeight ?? null,
      plateDiameterMeters: prepConfig?.plateDiameterMeters ?? 0.45,
    };

    const sessionId = `device-${Date.now().toString(36)}`;
    CLIENT_SESSIONS.set(sessionId, {
      videoBlobUrl,
      metadata,
      effectiveFps: sampleFps,
      rawFrames,
      biomechOpts,
    });

    const { liftType, detectedLift, summary, reps, frames } = analyzePoseSequenceClient(
      rawFrames,
      sampleFps,
      liftInput,
      biomechOpts
    );

    onProgress?.(100, 'Done!');

    return {
      session_id: sessionId,
      lift_type: liftType,
      detected_lift_type: detectedLift,
      video_url: videoBlobUrl,
      export_available: false,
      export_url: null,
      metadata,
      summary,
      reps,
      frames,
    };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
  }
}

export function reclassifyClientSession(
  sessionId: string,
  newLift: LiftType
): AnalysisResult | null {
  const cached = CLIENT_SESSIONS.get(sessionId);
  if (!cached) return null;

  const { liftType, detectedLift, summary, reps, frames } = analyzePoseSequenceClient(
    cached.rawFrames,
    cached.effectiveFps,
    newLift,
    cached.biomechOpts
  );

  return {
    session_id: sessionId,
    lift_type: liftType,
    detected_lift_type: detectedLift,
    video_url: cached.videoBlobUrl,
    export_available: false,
    export_url: null,
    metadata: cached.metadata,
    summary,
    reps,
    frames,
  };
}

function pickSupportedRecorderMime(): { mimeType: string; ext: string } {
  const candidates = [
    { mimeType: 'video/mp4;codecs=avc1', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  if (typeof MediaRecorder !== 'undefined') {
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported(c.mimeType)) {
        return c;
      }
    }
  }
  return { mimeType: '', ext: 'mp4' };
}

/**
 * Generate a 100% on-device 5-rep Squat demo video + biomechanics session
 * so the Demo tile works on GitHub Pages even with zero backend server!
 */
export async function generateOnDeviceDemoSquat(
  onProgress?: (pct: number, stage: string) => void
): Promise<AnalysisResult> {
  const w = 480;
  const h = 588;
  const fps = 24;
  const totalDuration = 16.8;
  const totalFrames = Math.round(totalDuration * fps);

  const repSpecs: [number, number, number][] = [
    [0.8, 1.15, 1.15],
    [3.9, 1.15, 1.15],
    [7.0, 1.2, 1.26],
    [10.2, 1.05, 0.66],
    [12.8, 1.25, 1.42],
  ];

  const depthAtTime = (t: number) => {
    for (const [t0, ecc, conc] of repSpecs) {
      const tBot = t0 + ecc;
      const tEnd = tBot + conc;
      if (t >= t0 && t <= tBot) {
        const u = (t - t0) / ecc;
        return 0.5 * (1 - Math.cos(Math.PI * u));
      }
      if (t > tBot && t <= tEnd) {
        const u = (t - tBot) / conc;
        const uShaped = conc >= 1.38 ? Math.pow(u, 1.18) : u;
        return 0.5 * (1 + Math.cos(Math.PI * Math.max(0, Math.min(1, uShaped))));
      }
    }
    return 0;
  };

  onProgress?.(10, 'Synthesizing 5-rep Squat demo on device...');

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const { mimeType } = pickSupportedRecorderMime();
  const stream = canvas.captureStream(fps);
  const recorder = mimeType
    ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_500_000 })
    : new MediaRecorder(stream);
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const rawFrames: RawPoseFrame[] = [];
  recorder.start();

  for (let idx = 0; idx < totalFrames; idx += 1) {
    const t = idx / fps;
    const d = depthAtTime(t);

    const lAnkle: [number, number] = [0.635, 0.855];
    const rAnkle: [number, number] = [0.735, 0.795];
    const lKnee: [number, number] = [0.635 - 0.065 * d, 0.675 + 0.025 * d];
    const rKnee: [number, number] = [0.735 - 0.055 * d, 0.635 + 0.02 * d];
    const lHip: [number, number] = [0.68 + 0.045 * d, 0.495 + 0.21 * d];
    const rHip: [number, number] = [0.75 + 0.04 * d, 0.485 + 0.2 * d];
    const lShoulder: [number, number] = [0.615 - 0.012 * d, 0.275 + 0.225 * d];
    const rShoulder: [number, number] = [0.69 - 0.01 * d, 0.27 + 0.22 * d];
    const lElbow: [number, number] = [0.665 + 0.01 * d, 0.34 + 0.22 * d];
    const rElbow: [number, number] = [0.74 + 0.01 * d, 0.33 + 0.215 * d];
    const lWrist: [number, number] = [0.59 - 0.01 * d, 0.268 + 0.225 * d];
    const rWrist: [number, number] = [0.715 - 0.008 * d, 0.264 + 0.22 * d];

    rawFrames.push({
      frame_index: idx,
      timestamp: Math.round(t * 10000) / 10000,
      detected: true,
      joints: {
        left_ankle: { x: lAnkle[0], y: lAnkle[1], visibility: 0.98 },
        right_ankle: { x: rAnkle[0], y: rAnkle[1], visibility: 0.92 },
        left_knee: { x: lKnee[0], y: lKnee[1], visibility: 0.98 },
        right_knee: { x: rKnee[0], y: rKnee[1], visibility: 0.92 },
        left_hip: { x: lHip[0], y: lHip[1], visibility: 0.98 },
        right_hip: { x: rHip[0], y: rHip[1], visibility: 0.93 },
        left_shoulder: { x: lShoulder[0], y: lShoulder[1], visibility: 0.99 },
        right_shoulder: { x: rShoulder[0], y: rShoulder[1], visibility: 0.88 },
        left_elbow: { x: lElbow[0], y: lElbow[1], visibility: 0.97 },
        right_elbow: { x: rElbow[0], y: rElbow[1], visibility: 0.82 },
        left_wrist: { x: lWrist[0], y: lWrist[1], visibility: 0.98 },
        right_wrist: { x: rWrist[0], y: rWrist[1], visibility: 0.84 },
      },
    });

    // Draw clean gym rack frame
    ctx.fillStyle = '#14151a';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1e2028';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.78);
    ctx.lineTo(w, h * 0.73);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.fill();

    for (const rx of [w * 0.27, w * 0.46]) {
      ctx.fillStyle = '#3e3d38';
      ctx.fillRect(rx, 24, 14, h * 0.86);
    }

    const px = (pt: [number, number]): [number, number] => [pt[0] * w, pt[1] * h];
    const strokeChain = (pts: [number, number][], color: string, width: number) => {
      ctx.beginPath();
      pts.forEach((p, i) => {
        const [x, y] = px(p);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    };

    strokeChain([rAnkle, rKnee, rHip], '#444854', 16);
    strokeChain(
      [
        [0.5 * (lHip[0] + rHip[0]), 0.5 * (lHip[1] + rHip[1])],
        [0.5 * (lShoulder[0] + rShoulder[0]), 0.5 * (lShoulder[1] + rShoulder[1])],
      ],
      '#343844',
      30
    );
    const [hx, hy] = px([lShoulder[0] + 0.02, lShoulder[1] - 0.065]);
    ctx.beginPath();
    ctx.arc(hx, hy, 15, 0, Math.PI * 2);
    ctx.fillStyle = '#585d6c';
    ctx.fill();

    strokeChain([lAnkle, lKnee, lHip], '#606676', 19);
    strokeChain([lShoulder, lElbow, lWrist], '#606676', 13);

    for (const ank of [rAnkle, lAnkle]) {
      const [ax, ay] = px(ank);
      ctx.fillStyle = '#e5e5df';
      ctx.fillRect(ax - 20, ay - 4, 32, 14);
    }

    strokeChain(
      [
        [lWrist[0] - 0.13, lWrist[1] - 0.012],
        [rWrist[0] + 0.1, rWrist[1] - 0.008],
      ],
      '#c8cdd8',
      5
    );
    const [plx, ply] = px([lWrist[0] - 0.075, lWrist[1] - 0.01]);
    ctx.beginPath();
    ctx.ellipse(plx, ply, 34, 54, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#22242a';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#525664';
    ctx.stroke();

    // Yield briefly every few frames so MediaRecorder encodes real-time timestamps
    await new Promise((r) => window.setTimeout(r, 1000 / 120));
    if (idx % 40 === 0) {
      onProgress?.(
        10 + Math.round((idx / totalFrames) * 80),
        'Generating demo video frames...'
      );
    }
  }

  const videoBlob = await new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mimeType || 'video/mp4' }));
    };
    recorder.stop();
  });

  // Note: recorded canvas runs 5x faster than wall-clock, so use true biomechanical duration
  const videoBlobUrl = URL.createObjectURL(videoBlob);
  const metadata: VideoMetadata = {
    width: w,
    height: h,
    fps,
    frame_count: totalFrames,
    duration: totalDuration,
  };

  const demoOpts: BiomechanicsOptions = {
    videoWidth: w,
    videoHeight: h,
    trimStartSec: 0,
    trimEndSec: totalDuration,
    sleeveLocked: true,
    plateNormHeight: 0.184,
    plateDiameterMeters: 0.45,
  };

  const sessionId = 'device-demo-squat';
  CLIENT_SESSIONS.set(sessionId, {
    videoBlobUrl,
    metadata,
    effectiveFps: fps,
    rawFrames,
    biomechOpts: demoOpts,
  });

  const { liftType, detectedLift, summary, reps, frames } = analyzePoseSequenceClient(
    rawFrames,
    fps,
    'squat',
    demoOpts
  );

  onProgress?.(100, 'Ready!');

  return {
    session_id: sessionId,
    lift_type: liftType,
    detected_lift_type: detectedLift,
    video_url: videoBlobUrl,
    export_available: false,
    export_url: null,
    metadata,
    summary,
    reps,
    frames,
  };
}

/**
 * Render the 9:16 Hevy Blue-and-Black Story video 100% on-device using Canvas + MediaRecorder
 * (outputs native H.264 .mp4 on iOS Safari!) and open the native iOS Share Sheet.
 */
export async function exportStoryVideoOnDevice(
  analysis: AnalysisResult,
  videoSrcUrl: string,
  onProgress?: (pct: number) => void
): Promise<{ blob: Blob; filename: string }> {
  const cw = 720;
  const ch = 1280;
  const padX = 36;
  const vx0 = padX;
  const vy0 = 44;
  const vw = cw - 2 * padX;
  const vh = 780;
  const cx0 = padX;
  const cy0 = 912;
  const cx1 = cw - padX;
  const cy1 = 1188;

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d')!;

  const video = document.createElement('video');
  video.src = videoSrcUrl;
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.preload = 'auto';
  video.style.position = 'fixed';
  video.style.left = '-9999px';
  video.style.top = '0';
  video.style.width = '2px';
  video.style.height = '2px';
  video.style.opacity = '0.001';
  video.style.pointerEvents = 'none';
  document.body.appendChild(video);

  try {
    await waitForVideoReady(video);

    const { mimeType, ext } = pickSupportedRecorderMime();
    const stream = canvas.captureStream(30);
    const recorder = mimeType
      ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_500_000 })
      : new MediaRecorder(stream);

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    const fullDur = Math.max(0.1, video.duration || analysis.metadata.duration);
    const startSec = Math.max(0, Math.min(fullDur - 0.1, analysis.summary.trim_start_sec ?? 0));
    const endSec = Math.max(
      startSec + 0.1,
      Math.min(fullDur, analysis.summary.trim_end_sec ?? fullDur)
    );
    const clipSpan = Math.max(0.1, endSec - startSec);

    const liftHeading = {
      squat: 'SQUAT',
      bench: 'BENCH PRESS',
      deadlift: 'DEADLIFT',
    }[analysis.lift_type];
    const repCount = analysis.summary.rep_count;
    const repLabel = `${repCount} ${repCount === 1 ? 'REP' : 'REPS'}`;

    const plotX0 = cx0 + 24;
    const plotX1 = cx1 - 24;
    const plotY0 = cy0 + 40;
    const plotY1 = cy1 - 42;
    const plotW = plotX1 - plotX0;
    const plotH = plotY1 - plotY0;

    const drawCompositeFrame = (tSec: number) => {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, cw, ch);

      // Rounded video card clip
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(vx0, vy0, vw, vh, 22);
      ctx.clip();
      ctx.fillStyle = '#141418';
      ctx.fillRect(vx0, vy0, vw, vh);

      const srcW = video.videoWidth || vw;
      const srcH = video.videoHeight || vh;
      const srcAspect = srcW / Math.max(1, srcH);
      const boxAspect = vw / vh;

      let drawW = vw;
      let drawH = vh;
      let offX = vx0;
      let offY = vy0;

      if (srcAspect > boxAspect) {
        drawW = vw;
        drawH = vw / srcAspect;
        offY = vy0 + (vh - drawH) / 2;
      } else {
        drawH = vh;
        drawW = vh * srcAspect;
        offX = vx0 + (vw - drawW) / 2;
      }

      ctx.drawImage(video, offX, offY, drawW, drawH);

      const toPx = (nx: number, ny: number): [number, number] => [
        offX + nx * drawW,
        offY + ny * drawH,
      ];

      // Dashed vertical plumb line reference
      if (analysis.summary.plumb_x !== null && analysis.summary.plumb_x !== undefined) {
        const [px] = toPx(analysis.summary.plumb_x, 0);
        ctx.save();
        ctx.setLineDash([7, 7]);
        ctx.beginPath();
        ctx.moveTo(px, offY + drawH * 0.12);
        ctx.lineTo(px, offY + drawH * 0.88);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.restore();
      }

      // Phase-colored trailing barbell path (Blue = Eccentric, Emerald/Gold = Concentric)
      const trailFrames = analysis.frames.filter(
        (f) => f.timestamp <= tSec && f.timestamp >= Math.max(startSec, tSec - 2.6) && f.bar_x !== null
      );
      if (trailFrames.length >= 2) {
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 1; i < trailFrames.length; i += 1) {
          const prev = trailFrames[i - 1];
          const curr = trailFrames[i];
          const [x0, y0] = toPx(prev.bar_x as number, prev.bar_y as number);
          const [x1, y1] = toPx(curr.bar_x as number, curr.bar_y as number);
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.strokeStyle =
            curr.phase === 'eccentric'
              ? 'rgba(56, 189, 248, 0.9)'
              : curr.phase === 'concentric'
                ? 'rgba(52, 211, 153, 0.94)'
                : 'rgba(242, 204, 15, 0.72)';
          ctx.stroke();
        }
      }

      // Sticking-point diamond markers on recent trail
      for (const rep of analysis.reps) {
        if (
          rep.sticking_time !== null &&
          rep.sticking_time !== undefined &&
          rep.sticking_x !== null &&
          rep.sticking_x !== undefined &&
          rep.sticking_y !== null &&
          rep.sticking_y !== undefined &&
          rep.sticking_time <= tSec &&
          rep.sticking_time >= tSec - 2.6
        ) {
          const [sx, sy] = toPx(rep.sticking_x, rep.sticking_y);
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = '#f97316';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.fillRect(-5.5, -5.5, 11, 11);
          ctx.strokeRect(-5.5, -5.5, 11, 11);
          ctx.restore();
        }
      }

      // Nearest pose
      let pose = analysis.frames[0];
      for (const fp of analysis.frames) {
        if (Math.abs(fp.timestamp - tSec) < Math.abs((pose?.timestamp ?? 0) - tSec)) {
          pose = fp;
        }
      }

      if (pose && pose.detected) {
        const dom = analysis.summary.dominant_side;
        const opp = dom === 'left' ? 'right' : 'left';
        const joints = pose.joints;

        const drawSeg = (a: string, b: string, color: string, width: number, minVis: number) => {
          const ja = joints[a];
          const jb = joints[b];
          if (ja && jb && ja.visibility >= minVis && jb.visibility >= minVis) {
            const [ax, ay] = toPx(ja.x, ja.y);
            const [bx, by] = toPx(jb.x, jb.y);
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.strokeStyle = color;
            ctx.lineWidth = width;
            ctx.lineCap = 'round';
            ctx.stroke();
          }
        };

        const farSegs: [string, string][] = [
          [`${opp}_shoulder`, `${opp}_elbow`],
          [`${opp}_elbow`, `${opp}_wrist`],
          [`${opp}_hip`, `${opp}_shoulder`],
          [`${opp}_hip`, `${opp}_knee`],
          [`${opp}_knee`, `${opp}_ankle`],
          [`${opp}_ankle`, `${opp}_heel`],
          [`${opp}_heel`, `${opp}_foot_index`],
          [`${opp}_ankle`, `${opp}_foot_index`],
        ];
        for (const [a, b] of farSegs) drawSeg(a, b, 'rgba(56, 189, 248, 0.45)', 2.4, 0.45);

        const nearSegs: [string, string][] = [
          ['left_shoulder', 'right_shoulder'],
          ['left_hip', 'right_hip'],
          [`${dom}_hip`, `${dom}_shoulder`],
          [`${dom}_shoulder`, `${dom}_elbow`],
          [`${dom}_elbow`, `${dom}_wrist`],
          [`${dom}_hip`, `${dom}_knee`],
          [`${dom}_knee`, `${dom}_ankle`],
          [`${dom}_ankle`, `${dom}_heel`],
          [`${dom}_heel`, `${dom}_foot_index`],
          [`${dom}_ankle`, `${dom}_foot_index`],
        ];
        for (const [a, b] of nearSegs) drawSeg(a, b, 'rgba(29, 155, 240, 0.96)', 3.2, 0.35);

        const headPt =
          joints[`${dom}_ear`] && joints[`${dom}_ear`].visibility >= 0.4
            ? joints[`${dom}_ear`]
            : joints.nose && joints.nose.visibility >= 0.4
              ? joints.nose
              : null;
        const lSh = joints.left_shoulder;
        const rSh = joints.right_shoulder;
        const domSh = joints[`${dom}_shoulder`];
        if (headPt) {
          const neckBase =
            lSh && rSh && lSh.visibility >= 0.35 && rSh.visibility >= 0.35
              ? { x: 0.5 * (lSh.x + rSh.x), y: 0.5 * (lSh.y + rSh.y) }
              : domSh && domSh.visibility >= 0.35
                ? { x: domSh.x, y: domSh.y }
                : null;
          if (neckBase) {
            const [nx, ny] = toPx(neckBase.x, neckBase.y);
            const [hx, hy] = toPx(headPt.x, headPt.y);
            ctx.beginPath();
            ctx.moveTo(nx, ny);
            ctx.lineTo(hx, hy);
            ctx.strokeStyle = 'rgba(29, 155, 240, 0.96)';
            ctx.lineWidth = 2.8;
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(hx, hy, 10, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        }

        const nodes = [
          `${dom}_shoulder`,
          `${dom}_elbow`,
          `${dom}_wrist`,
          `${dom}_hip`,
          `${dom}_knee`,
          `${dom}_ankle`,
          `${dom}_heel`,
          `${dom}_foot_index`,
          `${opp}_knee`,
          `${opp}_ankle`,
        ];
        for (const name of nodes) {
          const j = joints[name];
          if (j && j.visibility >= 0.35) {
            const [jx, jy] = toPx(j.x, j.y);
            ctx.beginPath();
            ctx.arc(jx, jy, 5, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
          }
        }

        if (pose.bar_x !== null && pose.bar_y !== null) {
          const [bx, by] = toPx(pose.bar_x, pose.bar_y);
          ctx.beginPath();
          ctx.arc(bx, by, 14, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(18, 18, 24, 0.6)';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(bx, by, 6, 0, Math.PI * 2);
          ctx.fillStyle = '#f2cc0f';
          ctx.fill();
        }
      }
      ctx.restore();

      // Lift Title & Rep Count Header
      ctx.font = '800 48px "Barlow Condensed", Inter, sans-serif';
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(liftHeading, cx0 + 2, cy0 - 20);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#1d9bf0';
      ctx.fillText(repLabel, cx1 - 2, cy0 - 20);

      // Telemetry Chart Card
      ctx.fillStyle = '#161618';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(cx0, cy0, cx1 - cx0, cy1 - cy0, 16);
      ctx.fill();
      ctx.stroke();

      const timeToX = (t: number) =>
        plotX0 + Math.max(0, Math.min(1, (t - startSec) / clipSpan)) * plotW;
      const heightToY = (v: number) => plotY1 - Math.max(0, Math.min(1, v)) * plotH;

      // Concentric phase bands
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const rep of analysis.reps) {
        const rx0 = timeToX(rep.concentric_start_time);
        const rx1 = Math.max(rx0 + 4, timeToX(rep.end_time));
        const midX = 0.5 * (rx0 + rx1);

        ctx.fillStyle = 'rgba(29, 155, 240, 0.22)';
        ctx.fillRect(rx0, plotY0, rx1 - rx0, plotH);

        ctx.font = '700 18px Inter, sans-serif';
        ctx.fillStyle = '#e5e5ea';
        ctx.fillText(String(rep.rep_number), midX, cy0 + 21);

        ctx.font = '700 16px Inter, sans-serif';
        ctx.fillStyle =
          rep.is_slowest && analysis.reps.length > 1 ? '#f2cc0f' : '#e5e5ea';
        const metricLabel =
          rep.mean_velocity_ms !== null && rep.mean_velocity_ms !== undefined
            ? `${rep.mean_velocity_ms.toFixed(2)}m/s`
            : `${rep.concentric_duration.toFixed(1)}s`;
        ctx.fillText(metricLabel, midX, plotY1 + 20);
      }

      // Bar-height curve
      const valid = analysis.frames.filter((f) => f.bar_height !== null);
      if (valid.length >= 2) {
        ctx.beginPath();
        valid.forEach((f, i) => {
          const px = timeToX(f.timestamp);
          const py = heightToY(f.bar_height as number);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 3.2;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }

      // White playhead cursor
      const curX = timeToX(tSec);
      ctx.beginPath();
      ctx.moveTo(curX, plotY0 - 14);
      ctx.lineTo(curX, plotY1 + 8);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      // Footer captions
      ctx.font = '700 14px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#8e8e93';
      ctx.fillText(
        analysis.summary.tracking_mode === 'sleeve_locked'
          ? 'BAR HEIGHT · SLEEVE LOCKED'
          : 'BAR HEIGHT',
        cx0 + 4,
        cy1 + 24
      );
      ctx.textAlign = 'right';
      ctx.fillStyle = '#1d9bf0';
      ctx.fillText(
        analysis.summary.avg_velocity_ms !== null && analysis.summary.avg_velocity_ms !== undefined
          ? 'MEAN VELOCITY · M/S'
          : 'REP TIME · SECONDS',
        cx1 - 4,
        cy1 + 24
      );
    };

    await seekVideoTo(video, startSec);
    recorder.start();
    await video.play();

    await new Promise<void>((resolve) => {
      const tick = () => {
        if (video.paused || video.ended || video.currentTime >= endSec) {
          video.pause();
          drawCompositeFrame(endSec);
          resolve();
          return;
        }
        const t = video.currentTime;
        drawCompositeFrame(t);
        onProgress?.(Math.min(98, Math.round(((t - startSec) / clipSpan) * 100)));
        requestAnimationFrame(tick);
      };
      video.onended = () => resolve();
      requestAnimationFrame(tick);
    });

    const blob = await new Promise<Blob>((resolve) => {
      recorder.onstop = () => {
        resolve(new Blob(chunks, { type: mimeType || 'video/mp4' }));
      };
      recorder.stop();
    });

    const filename = `lift_better_${analysis.lift_type}_${repCount}reps.${ext}`;
    return { blob, filename };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
  }
}
