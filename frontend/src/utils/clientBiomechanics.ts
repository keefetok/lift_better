import type {
  BarPhase,
  FramePose,
  JointPoint,
  LiftSummary,
  LiftType,
  RepMetric,
  WorldJointPoint,
} from '../types';
import { computeOnDeviceRpeJudge } from './rpeJudge';
import { analyzeSymmetryAndSetup } from './symmetryBiomechanics';

export interface RawPoseFrame {
  frame_index: number;
  timestamp: number;
  detected: boolean;
  joints: Record<string, JointPoint>;
  world_joints?: Record<string, WorldJointPoint>;
  sleeve_x?: number | null;
  sleeve_y?: number | null;
}

export interface BiomechanicsOptions {
  videoWidth?: number;
  videoHeight?: number;
  trimStartSec?: number;
  trimEndSec?: number;
  sleeveLocked?: boolean;
  plateNormHeight?: number | null;
  plateDiameterMeters?: number;
}

function calculateAngle(
  a: [number, number],
  b: [number, number],
  c: [number, number]
): number {
  const bax = a[0] - b[0];
  const bay = a[1] - b[1];
  const bcx = c[0] - b[0];
  const bcy = c[1] - b[1];
  const normBa = Math.hypot(bax, bay);
  const normBc = Math.hypot(bcx, bcy);
  if (normBa < 1e-6 || normBc < 1e-6) return 180;
  const cos = Math.max(-1, Math.min(1, (bax * bcx + bay * bcy) / (normBa * normBc)));
  return Math.round(((Math.acos(cos) * 180) / Math.PI) * 10) / 10;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function determineDominantSide(rawFrames: RawPoseFrame[]): 'left' | 'right' {
  let leftVis = 0;
  let rightVis = 0;
  const keys = ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle'];
  for (const rf of rawFrames) {
    for (const k of keys) {
      if (rf.joints[`left_${k}`]) leftVis += rf.joints[`left_${k}`].visibility;
      if (rf.joints[`right_${k}`]) rightVis += rf.joints[`right_${k}`].visibility;
    }
  }
  return leftVis >= rightVis ? 'left' : 'right';
}

export function classifyLiftType(
  rawFrames: RawPoseFrame[],
  dominantSide: 'left' | 'right'
): LiftType {
  const torsoAngles: number[] = [];
  const wristRelRatios: number[] = [];

  for (const rf of rawFrames) {
    const sh = rf.joints[`${dominantSide}_shoulder`];
    const hip = rf.joints[`${dominantSide}_hip`];
    const wr = rf.joints[`${dominantSide}_wrist`];
    if (!sh || !hip || !wr) continue;
    if (Math.min(sh.visibility, hip.visibility, wr.visibility) < 0.35) continue;

    // Prefer 3D world torso vector so Back-of-Bench (head-end) & Front/Back views classify accurately!
    const wSh = rf.world_joints?.[`${dominantSide}_shoulder`];
    const wHip = rf.world_joints?.[`${dominantSide}_hip`];
    const wWr = rf.world_joints?.[`${dominantSide}_wrist`];
    if (wSh && wHip && wWr && Math.min(wSh.visibility, wHip.visibility, wWr.visibility) >= 0.35) {
      const horiz3D = Math.hypot(wHip.x - wSh.x, wHip.z - wSh.z);
      const vert3D = Math.abs(wHip.y - wSh.y);
      const torso3D = Math.hypot(horiz3D, vert3D);
      if (torso3D >= 0.15) {
        torsoAngles.push((Math.atan2(horiz3D, Math.max(vert3D, 1e-4)) * 180) / Math.PI);
        wristRelRatios.push((wWr.y - wSh.y) / torso3D);
        continue;
      }
    }

    const dx = Math.abs(hip.x - sh.x);
    const dy = Math.abs(hip.y - sh.y);
    const torsoLen = Math.hypot(dx, dy);
    if (torsoLen < 0.04) continue;

    const angleFromVert = (Math.atan2(dx, Math.max(dy, 1e-5)) * 180) / Math.PI;
    torsoAngles.push(angleFromVert);
    wristRelRatios.push((wr.y - sh.y) / torsoLen);
  }

  if (!torsoAngles.length) return 'squat';
  if (median(torsoAngles) > 58) return 'bench';
  if (median(wristRelRatios) > 0.55) return 'deadlift';
  return 'squat';
}

function computeBarAnchor(
  joints: Record<string, JointPoint>,
  liftType: LiftType,
  dominantSide: 'left' | 'right'
): [number, number] | null {
  const sh = joints[`${dominantSide}_shoulder`];
  const wr = joints[`${dominantSide}_wrist`];
  const opp = dominantSide === 'left' ? 'right' : 'left';
  const oppSh = joints[`${opp}_shoulder`];
  const oppWr = joints[`${opp}_wrist`];

  // If filmed from Front/Back (both wrists/shoulders clearly visible & separated), use 50/50 bar center!
  const isBilateralFrontBack =
    sh &&
    oppSh &&
    Math.min(sh.visibility, oppSh.visibility) >= 0.52 &&
    Math.abs(sh.x - oppSh.x) >= 0.11;

  if (liftType === 'bench' || liftType === 'deadlift') {
    if (isBilateralFrontBack && wr && oppWr && Math.min(wr.visibility, oppWr.visibility) >= 0.5) {
      return [0.5 * (wr.x + oppWr.x), 0.5 * (wr.y + oppWr.y)];
    }
    if (wr && wr.visibility >= 0.3) {
      if (oppWr && oppWr.visibility >= 0.65) {
        return [0.75 * wr.x + 0.25 * oppWr.x, 0.75 * wr.y + 0.25 * oppWr.y];
      }
      return [wr.x, wr.y];
    }
    if (sh && sh.visibility >= 0.3) return [sh.x, sh.y];
    return null;
  }

  if (isBilateralFrontBack) {
    return [0.5 * (sh!.x + oppSh!.x), 0.5 * (sh!.y + oppSh!.y)];
  }

  // Squat side/oblique: blend dominant wrist + shoulder shelf
  if (wr && sh && wr.visibility >= 0.35 && sh.visibility >= 0.35) {
    return [0.65 * wr.x + 0.35 * sh.x, 0.55 * wr.y + 0.45 * sh.y];
  }
  if (sh && sh.visibility >= 0.3) {
    if (oppSh && oppSh.visibility >= 0.5) {
      return [0.7 * sh.x + 0.3 * oppSh.x, 0.7 * sh.y + 0.3 * oppSh.y];
    }
    return [sh.x, sh.y];
  }
  if (wr && wr.visibility >= 0.3) return [wr.x, wr.y];
  return null;
}

function interpolateMissing(values: (number | null)[]): number[] {
  const n = values.length;
  if (!n) return [];
  const validIndices: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (values[i] !== null && !Number.isNaN(values[i] as number)) {
      validIndices.push(i);
    }
  }
  if (!validIndices.length) return new Array(n).fill(0);

  const out = new Array<number>(n);
  let ptr = 0;
  for (let i = 0; i < n; i += 1) {
    if (values[i] !== null) {
      out[i] = values[i] as number;
      continue;
    }
    while (ptr + 1 < validIndices.length && validIndices[ptr + 1] < i) {
      ptr += 1;
    }
    if (i <= validIndices[0]) {
      out[i] = values[validIndices[0]] as number;
    } else if (i >= validIndices[validIndices.length - 1]) {
      out[i] = values[validIndices[validIndices.length - 1]] as number;
    } else {
      const i0 = validIndices[ptr];
      const i1 = validIndices[ptr + 1];
      const v0 = values[i0] as number;
      const v1 = values[i1] as number;
      const t = (i - i0) / Math.max(1, i1 - i0);
      out[i] = v0 + t * (v1 - v0);
    }
  }
  return out;
}

function smoothSignal(signal: number[], fps: number, radiusScale = 0.12): number[] {
  const n = signal.length;
  if (n < 5) return [...signal];
  const radius = Math.max(1, Math.round(fps * radiusScale));
  // Two-pass Gaussian-like triangular kernel for clean zero-phase smoothing
  const pass = (arr: number[]) => {
    const res = new Array<number>(n);
    for (let i = 0; i < n; i += 1) {
      let wSum = 0;
      let vSum = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const idx = Math.max(0, Math.min(n - 1, i + k));
        const w = radius + 1 - Math.abs(k);
        wSum += w;
        vSum += arr[idx] * w;
      }
      res[i] = vSum / wSum;
    }
    return res;
  };
  return pass(pass(signal));
}

function findProminentPeaks(
  signal: number[],
  minDistance: number,
  minProminence: number
): number[] {
  const n = signal.length;
  const candidates: number[] = [];

  for (let i = 1; i < n - 1; i += 1) {
    if (signal[i] >= signal[i - 1] && signal[i] > signal[i + 1]) {
      // Compute prominence against highest saddle to higher peaks left & right
      let leftMin = signal[i];
      for (let l = i - 1; l >= 0; l -= 1) {
        if (signal[l] > signal[i]) break;
        leftMin = Math.min(leftMin, signal[l]);
      }
      let rightMin = signal[i];
      for (let r = i + 1; r < n; r += 1) {
        if (signal[r] > signal[i]) break;
        rightMin = Math.min(rightMin, signal[r]);
      }
      const refBase = Math.max(leftMin, rightMin);
      const prominence = signal[i] - refBase;
      if (prominence >= minProminence) {
        candidates.push(i);
      }
    }
  }

  // Enforce minDistance keeping taller peaks first
  const byHeight = [...candidates].sort((a, b) => signal[b] - signal[a]);
  const kept: number[] = [];
  for (const idx of byHeight) {
    if (kept.every((k) => Math.abs(k - idx) >= minDistance)) {
      kept.push(idx);
    }
  }
  return kept.sort((a, b) => a - b);
}

function argMaxRange(arr: number[], start: number, endInclusive: number): number {
  let bestIdx = start;
  for (let i = start + 1; i <= endInclusive; i += 1) {
    if (arr[i] > arr[bestIdx]) bestIdx = i;
  }
  return bestIdx;
}

function argMinRange(arr: number[], start: number, endInclusive: number): number {
  let bestIdx = start;
  for (let i = start + 1; i <= endInclusive; i += 1) {
    if (arr[i] < arr[bestIdx]) bestIdx = i;
  }
  return bestIdx;
}

function smoothJointTrajectories(rawFrames: RawPoseFrame[], fps: number): RawPoseFrame[] {
  const n = rawFrames.length;
  if (n < 3) return rawFrames;

  const jointNames = new Set<string>();
  for (const rf of rawFrames) {
    for (const k of Object.keys(rf.joints)) jointNames.add(k);
  }

  const maxGap = Math.max(2, Math.round(fps * 0.4));
  const radius = Math.max(1, Math.min(3, Math.round(fps * 0.08)));

  const smoothedPerJoint: Record<string, (JointPoint | null)[]> = {};

  for (const name of jointNames) {
    const xs: (number | null)[] = new Array(n).fill(null);
    const ys: (number | null)[] = new Array(n).fill(null);
    const vis: number[] = new Array(n).fill(0);

    for (let i = 0; i < n; i += 1) {
      const pt = rawFrames[i].joints[name];
      if (pt && pt.visibility >= 0.35) {
        xs[i] = pt.x;
        ys[i] = pt.y;
        vis[i] = pt.visibility;
      }
    }

    // Fill only short occlusion gaps (<= maxGap frames) so occluded elbows/hips don't vanish or teleport
    let lastValid = -1;
    for (let i = 0; i < n; i += 1) {
      if (xs[i] !== null) {
        if (lastValid >= 0 && i - lastValid > 1 && i - lastValid <= maxGap) {
          const span = i - lastValid;
          const x0 = xs[lastValid] as number;
          const y0 = ys[lastValid] as number;
          const x1 = xs[i] as number;
          const y1 = ys[i] as number;
          const vMin = Math.min(vis[lastValid], vis[i]);
          for (let j = lastValid + 1; j < i; j += 1) {
            const t = (j - lastValid) / span;
            xs[j] = x0 + t * (x1 - x0);
            ys[j] = y0 + t * (y1 - y0);
            vis[j] = Math.max(0.4, vMin * 0.85);
          }
        }
        lastValid = i;
      }
    }

    // Visibility-weighted triangular smoothing pass (zero-phase, preserves crisp rep timing)
    const out: (JointPoint | null)[] = new Array(n).fill(null);
    for (let i = 0; i < n; i += 1) {
      if (xs[i] === null || ys[i] === null) {
        const rawPt = rawFrames[i].joints[name];
        if (rawPt) out[i] = rawPt;
        continue;
      }
      let wSum = 0;
      let xSum = 0;
      let ySum = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const idx = i + k;
        if (idx < 0 || idx >= n || xs[idx] === null || ys[idx] === null) continue;
        const w = (radius + 1 - Math.abs(k)) * Math.max(0.35, vis[idx]);
        wSum += w;
        xSum += (xs[idx] as number) * w;
        ySum += (ys[idx] as number) * w;
      }
      if (wSum > 0) {
        out[i] = {
          x: Math.round((xSum / wSum) * 100000) / 100000,
          y: Math.round((ySum / wSum) * 100000) / 100000,
          visibility: Math.round(vis[i] * 10000) / 10000,
        };
      }
    }
    smoothedPerJoint[name] = out;
  }

  return rawFrames.map((rf, i) => {
    const joints: Record<string, JointPoint> = {};
    for (const name of jointNames) {
      const pt = smoothedPerJoint[name][i];
      if (pt) joints[name] = pt;
    }
    return {
      ...rf,
      joints,
    };
  });
}

export function analyzePoseSequenceClient(
  rawFramesInput: RawPoseFrame[],
  fps: number,
  requestedLift: 'auto' | LiftType = 'auto',
  opts?: BiomechanicsOptions
): {
  liftType: LiftType;
  detectedLift: LiftType;
  summary: LiftSummary;
  reps: RepMetric[];
  frames: FramePose[];
} {
  const rawFrames = smoothJointTrajectories(rawFramesInput, fps);
  const dominantSide = determineDominantSide(rawFrames);
  const detectedLift = classifyLiftType(rawFrames, dominantSide);
  const liftType: LiftType = requestedLift === 'auto' ? detectedLift : requestedLift;

  const useSleeve = Boolean(
    opts?.sleeveLocked && rawFrames.some((f) => f.sleeve_x !== null && f.sleeve_x !== undefined)
  );

  const metersPerNormY =
    opts?.plateNormHeight &&
    opts.plateNormHeight > 0.02 &&
    (opts.plateDiameterMeters ?? 0) > 0
      ? (opts.plateDiameterMeters as number) / opts.plateNormHeight
      : null;
  const aspect = (opts?.videoWidth || 720) / Math.max(1, opts?.videoHeight || 1280);
  const metersPerNormX = metersPerNormY !== null ? metersPerNormY * aspect : null;

  const rawBarX: (number | null)[] = [];
  const rawBarY: (number | null)[] = [];
  const barSources: Array<'sleeve' | 'pose'> = [];
  const kneeAngles: (number | null)[] = [];
  const hipAngles: (number | null)[] = [];
  const torsoLeans: (number | null)[] = [];
  const hipBelowKneeFlags: (boolean | null)[] = [];

  for (const rf of rawFrames) {
    if (
      useSleeve &&
      rf.sleeve_x !== null &&
      rf.sleeve_x !== undefined &&
      rf.sleeve_y !== null &&
      rf.sleeve_y !== undefined
    ) {
      rawBarX.push(rf.sleeve_x);
      rawBarY.push(rf.sleeve_y);
      barSources.push('sleeve');
    } else if (useSleeve) {
      // Leave short sleeve occlusions null so interpolateMissing bridges the exact sleeve path
      rawBarX.push(null);
      rawBarY.push(null);
      barSources.push('sleeve');
    } else {
      const anchor = computeBarAnchor(rf.joints, liftType, dominantSide);
      rawBarX.push(anchor ? anchor[0] : null);
      rawBarY.push(anchor ? anchor[1] : null);
      barSources.push('pose');
    }

    const sh = rf.joints[`${dominantSide}_shoulder`];
    const hip = rf.joints[`${dominantSide}_hip`];
    const knee = rf.joints[`${dominantSide}_knee`];
    const ankle = rf.joints[`${dominantSide}_ankle`];

    let kAng: number | null = null;
    let hAng: number | null = null;
    let tLean: number | null = null;
    let belowParallel: boolean | null = null;

    if (hip && knee && ankle && Math.min(hip.visibility, knee.visibility, ankle.visibility) >= 0.3) {
      kAng = calculateAngle([hip.x, hip.y], [knee.x, knee.y], [ankle.x, ankle.y]);
      belowParallel = hip.y >= knee.y - 0.008;
    }
    if (sh && hip && knee && Math.min(sh.visibility, hip.visibility, knee.visibility) >= 0.3) {
      hAng = calculateAngle([sh.x, sh.y], [hip.x, hip.y], [knee.x, knee.y]);
    }
    if (sh && hip && Math.min(sh.visibility, hip.visibility) >= 0.35) {
      const dx = Math.abs(sh.x - hip.x);
      const dy = Math.max(1e-4, hip.y - sh.y);
      tLean = Math.round(((Math.atan2(dx, dy) * 180) / Math.PI) * 10) / 10;
    }

    kneeAngles.push(kAng);
    hipAngles.push(hAng);
    torsoLeans.push(tLean);
    hipBelowKneeFlags.push(belowParallel);
  }

  // Sleeve optical tracking is already sub-pixel clean, so use a tighter smoothing kernel
  const smoothScale = useSleeve ? 0.065 : 0.12;
  const smoothX = smoothSignal(interpolateMissing(rawBarX), fps, smoothScale);
  const smoothY = smoothSignal(interpolateMissing(rawBarY), fps, smoothScale);

  const rawHeight = smoothY.map((y) => 1 - y);
  const hMin = percentile(rawHeight, 2);
  const hMax = percentile(rawHeight, 98);
  const span = hMax - hMin;
  const normHeight =
    span > 0.025
      ? rawHeight.map((h) => Math.max(0, Math.min(1, (h - hMin) / span)))
      : rawHeight.map(() => 0.5);

  const timestamps = rawFrames.map((f) => f.timestamp);
  const n = normHeight.length;

  // Instantaneous upward bar velocity in normalized-Y / sec
  const velNorm = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(n - 1, i + 1);
    const dt = Math.max(0.02, timestamps[i1] - timestamps[i0]);
    velNorm[i] = (rawHeight[i1] - rawHeight[i0]) / dt;
  }

  const phases: BarPhase[] = new Array<BarPhase>(n).fill('setup');
  let plumbX: number | null = smoothX.length ? median(smoothX.slice(0, Math.min(8, n))) : null;

  const findStickingPoint = (
    cStart: number,
    cEnd: number,
    concDur: number
  ): {
    time: number | null;
    x: number | null;
    y: number | null;
    heightPct: number | null;
    peakVelNorm: number;
  } => {
    const h0 = rawHeight[cStart];
    const h1 = rawHeight[cEnd];
    const hSpan = Math.max(1e-4, h1 - h0);
    let peakVelNorm = 0;
    for (let i = cStart; i <= cEnd; i += 1) {
      if (velNorm[i] > peakVelNorm) peakVelNorm = velNorm[i];
    }

    if (cEnd - cStart < 4 || concDur < 0.65) {
      return { time: null, x: null, y: null, heightPct: null, peakVelNorm };
    }

    let minVel = Infinity;
    let minIdx = -1;
    for (let i = cStart + 1; i <= cEnd - 1; i += 1) {
      const prog = (rawHeight[i] - h0) / hSpan;
      if (prog >= 0.18 && prog <= 0.82) {
        if (velNorm[i] < minVel) {
          minVel = velNorm[i];
          minIdx = i;
        }
      }
    }

    if (minIdx >= 0 && (minVel <= 0.75 * peakVelNorm || concDur >= 1.25)) {
      const pct = Math.round(Math.max(15, Math.min(85, ((rawHeight[minIdx] - h0) / hSpan) * 100)));
      return {
        time: Math.round(timestamps[minIdx] * 1000) / 1000,
        x: Math.round(smoothX[minIdx] * 100000) / 100000,
        y: Math.round(smoothY[minIdx] * 100000) / 100000,
        heightPct: pct,
        peakVelNorm,
      };
    }

    return { time: null, x: null, y: null, heightPct: null, peakVelNorm };
  };

  const minRepFrames = Math.max(5, Math.round(fps * 0.75));
  const totalRom = percentile(rawHeight, 96) - percentile(rawHeight, 4);
  const reps: RepMetric[] = [];

  if (n >= Math.max(8, Math.round(fps * 0.8)) && totalRom >= 0.035) {
    if (liftType === 'squat' || liftType === 'bench') {
      const inverted = normHeight.map((v) => 1 - v);
      const valleys = findProminentPeaks(inverted, minRepFrames, 0.25);

      valleys.forEach((vIdx, idxNum) => {
        const leftBound = idxNum > 0 ? valleys[idxNum - 1] : 0;
        const rightBound = idxNum + 1 < valleys.length ? valleys[idxNum + 1] : n - 1;
        if (vIdx <= leftBound + 1 || rightBound <= vIdx + 1) return;

        const prePeakIdx = argMaxRange(normHeight, leftBound, vIdx);
        const postPeakIdx = argMaxRange(normHeight, vIdx, rightBound);

        const bottomVal = normHeight[vIdx];
        const drop = normHeight[prePeakIdx] - bottomVal;
        const rise = normHeight[postPeakIdx] - bottomVal;
        if (drop < 0.24 || rise < 0.24) return;

        const eccThreshold = bottomVal + 0.97 * drop;
        let eccStartIdx = prePeakIdx;
        for (let i = vIdx; i >= prePeakIdx; i -= 1) {
          if (normHeight[i] >= eccThreshold) {
            eccStartIdx = i;
            break;
          }
        }

        const dwellCeiling = bottomVal + 0.008 * rise;
        let dwellEndIdx = vIdx;
        for (let i = vIdx; i <= postPeakIdx; i += 1) {
          if (normHeight[i] <= dwellCeiling) dwellEndIdx = i;
          else break;
        }
        const concStartIdx =
          timestamps[dwellEndIdx] - timestamps[vIdx] >= 0.35 ? dwellEndIdx : vIdx;

        const lockoutThreshold = bottomVal + 0.975 * rise;
        let lockoutIdx = postPeakIdx;
        for (let i = concStartIdx + 1; i <= postPeakIdx; i += 1) {
          if (normHeight[i] >= lockoutThreshold) {
            lockoutIdx = i;
            break;
          }
        }

        // Tag phases for color-coded bar trail
        for (let i = eccStartIdx; i <= vIdx; i += 1) phases[i] = 'eccentric';
        for (let i = vIdx; i <= concStartIdx; i += 1) phases[i] = 'bottom';
        for (let i = concStartIdx; i <= lockoutIdx; i += 1) phases[i] = 'concentric';
        if (reps.length === 0) plumbX = smoothX[eccStartIdx];

        const tStart = timestamps[eccStartIdx];
        const tBottom = timestamps[vIdx];
        const tConcStart = timestamps[concStartIdx];
        const tEnd = timestamps[lockoutIdx];

        const concDur = Math.max(0.15, Math.round((tEnd - tConcStart) * 100) / 100);
        const eccDur = Math.max(0.15, Math.round((tBottom - tStart) * 100) / 100);
        const totDur = Math.round((tEnd - tStart) * 100) / 100;
        const repRom = Math.max(
          0.01,
          Math.round((rawHeight[lockoutIdx] - rawHeight[vIdx]) * 10000) / 10000
        );

        const repKnees = kneeAngles
          .slice(eccStartIdx, lockoutIdx + 1)
          .filter((k): k is number => k !== null);
        const minKnee = repKnees.length ? Math.min(...repKnees) : null;

        let depthOk: boolean | null = null;
        if (liftType === 'squat') {
          const flags = hipBelowKneeFlags
            .slice(Math.max(0, vIdx - 3), Math.min(n, vIdx + 4))
            .filter((f): f is boolean => f !== null);
          if (flags.length) depthOk = flags.some(Boolean);
        }

        // Velocity (m/s), horizontal drift (cm), sticking point & form cues
        const stick = findStickingPoint(concStartIdx, lockoutIdx, concDur);
        const meanVelMs =
          metersPerNormY !== null
            ? Math.round(((repRom * metersPerNormY) / concDur) * 100) / 100
            : null;
        const peakVelMs =
          metersPerNormY !== null
            ? Math.round(stick.peakVelNorm * metersPerNormY * 100) / 100
            : null;

        const refX = smoothX[eccStartIdx];
        let maxHorizNorm = 0;
        for (let i = eccStartIdx; i <= lockoutIdx; i += 1) {
          maxHorizNorm = Math.max(maxHorizNorm, Math.abs(smoothX[i] - refX));
        }
        const barDriftCm =
          metersPerNormX !== null ? Math.round(maxHorizNorm * metersPerNormX * 1000) / 10 : null;

        const repLeans = torsoLeans
          .slice(eccStartIdx, lockoutIdx + 1)
          .filter((l): l is number => l !== null);
        const maxTorsoLean = repLeans.length ? Math.round(Math.max(...repLeans)) : null;

        let hipShootDeg: number | null = null;
        let formCue: string | null = null;
        let formCueTone: 'good' | 'warn' | 'neutral' = 'good';

        if (liftType === 'squat') {
          const bottomWindow = torsoLeans
            .slice(Math.max(0, vIdx - 1), Math.min(n, vIdx + 2))
            .filter((l): l is number => l !== null);
          const earlyEnd = Math.min(
            lockoutIdx,
            concStartIdx + Math.max(2, Math.round(0.55 * (lockoutIdx - concStartIdx)))
          );
          const ascentLeans = torsoLeans
            .slice(concStartIdx, earlyEnd + 1)
            .filter((l): l is number => l !== null);
          if (bottomWindow.length && ascentLeans.length) {
            const botLean = median(bottomWindow);
            const peakAscentLean = Math.max(...ascentLeans);
            hipShootDeg = Math.max(0, Math.round(peakAscentLean - botLean));
          }

          if (hipShootDeg !== null && hipShootDeg >= 9) {
            formCue = `Hip shoot +${hipShootDeg}° · chest up`;
            formCueTone = 'warn';
          } else if (depthOk === false) {
            formCue = 'High depth · sink 2–3cm';
            formCueTone = 'warn';
          } else if (stick.heightPct !== null && concDur >= 1.35) {
            formCue = `Sticking @ ${stick.heightPct}% ascent`;
            formCueTone = 'warn';
          } else {
            formCue = maxTorsoLean !== null ? `Clean drive · ${maxTorsoLean}° lean` : 'Clean drive ✓';
            formCueTone = 'good';
          }
        } else {
          // Bench press cues
          const pressHorizSpan = Math.abs(smoothX[lockoutIdx] - smoothX[vIdx]);
          if (stick.heightPct !== null && concDur >= 1.35) {
            formCue = `Sticking @ ${stick.heightPct}% press`;
            formCueTone = 'warn';
          } else if (pressHorizSpan < 0.008) {
            formCue = 'Vertical path · press back off chest';
            formCueTone = 'neutral';
          } else {
            formCue = 'Clean J-curve press ✓';
            formCueTone = 'good';
          }
        }

        reps.push({
          rep_number: reps.length + 1,
          start_time: Math.round(tStart * 1000) / 1000,
          bottom_time: Math.round(tBottom * 1000) / 1000,
          concentric_start_time: Math.round(tConcStart * 1000) / 1000,
          end_time: Math.round(tEnd * 1000) / 1000,
          eccentric_duration: eccDur,
          concentric_duration: concDur,
          total_duration: totDur,
          rom_normalized: repRom,
          min_knee_angle: minKnee,
          depth_passed: depthOk,
          is_slowest: false,
          is_fastest: false,
          mean_velocity_ms: meanVelMs,
          peak_velocity_ms: peakVelMs,
          bar_drift_cm: barDriftCm,
          sticking_time: stick.time,
          sticking_x: stick.x,
          sticking_y: stick.y,
          sticking_height_pct: stick.heightPct,
          max_torso_lean_deg: maxTorsoLean,
          hip_shoot_deg: hipShootDeg,
          form_cue: formCue,
          form_cue_tone: formCueTone,
        });
      });
    } else {
      // Deadlift
      const peaks = findProminentPeaks(normHeight, minRepFrames, 0.26);
      peaks.forEach((pIdx, idxNum) => {
        const leftBound = idxNum > 0 ? peaks[idxNum - 1] : 0;
        const rightBound = idxNum + 1 < peaks.length ? peaks[idxNum + 1] : n - 1;

        const floorStartIdx = argMinRange(normHeight, leftBound, pIdx);
        const floorEndIdx = argMinRange(normHeight, pIdx, rightBound);

        const peakVal = normHeight[pIdx];
        const startVal = normHeight[floorStartIdx];
        const rise = peakVal - startVal;
        if (rise < 0.25) return;

        const breakThresh = startVal + 0.08 * rise;
        let concStartIdx = floorStartIdx;
        for (let i = pIdx; i >= floorStartIdx; i -= 1) {
          if (normHeight[i] <= breakThresh) {
            concStartIdx = i;
            break;
          }
        }

        const lockoutThresh = startVal + 0.95 * rise;
        let lockoutIdx = pIdx;
        for (let i = concStartIdx + 1; i <= pIdx; i += 1) {
          if (normHeight[i] >= lockoutThresh) {
            lockoutIdx = i;
            break;
          }
        }

        const drop = peakVal - normHeight[floorEndIdx];
        let repEndIdx = floorEndIdx;
        if (drop > 0.15) {
          const floorRet = normHeight[floorEndIdx] + 0.1 * drop;
          for (let i = pIdx; i <= floorEndIdx; i += 1) {
            if (normHeight[i] <= floorRet) {
              repEndIdx = i;
              break;
            }
          }
        }

        for (let i = concStartIdx; i <= lockoutIdx; i += 1) phases[i] = 'concentric';
        for (let i = lockoutIdx + 1; i <= repEndIdx; i += 1) phases[i] = 'eccentric';
        if (reps.length === 0) plumbX = smoothX[concStartIdx];

        const tConcStart = timestamps[concStartIdx];
        const tLockout = timestamps[lockoutIdx];
        const tRepEnd = timestamps[repEndIdx];

        const concDur = Math.max(0.15, Math.round((tLockout - tConcStart) * 100) / 100);
        const eccDur = Math.max(0.1, Math.round((tRepEnd - tLockout) * 100) / 100);
        const totDur = Math.round(Math.max(concDur, tRepEnd - tConcStart) * 100) / 100;
        const repRom = Math.max(
          0.01,
          Math.round((rawHeight[lockoutIdx] - rawHeight[concStartIdx]) * 10000) / 10000
        );

        const stick = findStickingPoint(concStartIdx, lockoutIdx, concDur);
        const meanVelMs =
          metersPerNormY !== null
            ? Math.round(((repRom * metersPerNormY) / concDur) * 100) / 100
            : null;
        const peakVelMs =
          metersPerNormY !== null
            ? Math.round(stick.peakVelNorm * metersPerNormY * 100) / 100
            : null;

        const refX = smoothX[concStartIdx];
        let maxHorizNorm = 0;
        for (let i = concStartIdx; i <= lockoutIdx; i += 1) {
          maxHorizNorm = Math.max(maxHorizNorm, Math.abs(smoothX[i] - refX));
        }
        const barDriftCm =
          metersPerNormX !== null ? Math.round(maxHorizNorm * metersPerNormX * 1000) / 10 : null;

        const repLeans = torsoLeans
          .slice(concStartIdx, lockoutIdx + 1)
          .filter((l): l is number => l !== null);
        const maxTorsoLean = repLeans.length ? Math.round(Math.max(...repLeans)) : null;

        const startLean = torsoLeans[concStartIdx];
        const earlyPullEnd = Math.min(
          lockoutIdx,
          concStartIdx + Math.max(2, Math.round(0.42 * (lockoutIdx - concStartIdx)))
        );
        const earlyPullLeans = torsoLeans
          .slice(concStartIdx, earlyPullEnd + 1)
          .filter((l): l is number => l !== null);
        const hipShootDeg =
          startLean !== null && earlyPullLeans.length
            ? Math.max(0, Math.round(Math.max(...earlyPullLeans) - startLean))
            : null;

        let formCue = 'Solid wedge off floor ✓';
        let formCueTone: 'good' | 'warn' | 'neutral' = 'good';
        if (hipShootDeg !== null && hipShootDeg >= 8) {
          formCue = `Hips rose early +${hipShootDeg}°`;
          formCueTone = 'warn';
        } else if (stick.heightPct !== null && concDur >= 1.4) {
          formCue = `Lockout grind @ ${stick.heightPct}%`;
          formCueTone = 'warn';
        }

        reps.push({
          rep_number: reps.length + 1,
          start_time: Math.round(tConcStart * 1000) / 1000,
          bottom_time: Math.round(tConcStart * 1000) / 1000,
          concentric_start_time: Math.round(tConcStart * 1000) / 1000,
          end_time: Math.round(tLockout * 1000) / 1000,
          eccentric_duration: eccDur,
          concentric_duration: concDur,
          total_duration: totDur,
          rom_normalized: repRom,
          min_knee_angle: null,
          depth_passed: null,
          is_slowest: false,
          is_fastest: false,
          mean_velocity_ms: meanVelMs,
          peak_velocity_ms: peakVelMs,
          bar_drift_cm: barDriftCm,
          sticking_time: stick.time,
          sticking_x: stick.x,
          sticking_y: stick.y,
          sticking_height_pct: stick.heightPct,
          max_torso_lean_deg: maxTorsoLean,
          hip_shoot_deg: hipShootDeg,
          form_cue: formCue,
          form_cue_tone: formCueTone,
        });
      });
    }
  }

  if (reps.length) {
    const times = reps.map((r) => r.concentric_duration);
    const maxT = Math.max(...times);
    const minT = Math.min(...times);
    const slowestIdx = times.indexOf(maxT);
    const fastestIdx = times.indexOf(minT);
    if (reps.length === 1 || maxT > minT) reps[slowestIdx].is_slowest = true;
    if (reps.length > 1 && maxT > minT) reps[fastestIdx].is_fastest = true;
  }

  const { report: symmetryReport, perFrame: symPerFrame } = analyzeSymmetryAndSetup(
    rawFrames,
    reps,
    liftType,
    aspect
  );

  const frames: FramePose[] = rawFrames.map((rf, i) => ({
    frame_index: rf.frame_index,
    timestamp: Math.round(rf.timestamp * 10000) / 10000,
    detected: rf.detected,
    bar_x: smoothX.length ? Math.round(smoothX[i] * 100000) / 100000 : null,
    bar_y: smoothY.length ? Math.round(smoothY[i] * 100000) / 100000 : null,
    bar_height: normHeight.length ? Math.round(normHeight[i] * 100000) / 100000 : null,
    raw_bar_height: rawHeight.length ? Math.round(rawHeight[i] * 100000) / 100000 : null,
    knee_angle: kneeAngles[i],
    hip_angle: hipAngles[i],
    hip_below_knee: hipBelowKneeFlags[i],
    torso_lean_deg: torsoLeans[i],
    bar_tilt_deg: symPerFrame[i]?.bar_tilt_deg ?? null,
    hip_shift_pct: symPerFrame[i]?.hip_shift_pct ?? null,
    left_forearm_deg: symPerFrame[i]?.left_forearm_deg ?? null,
    right_forearm_deg: symPerFrame[i]?.right_forearm_deg ?? null,
    left_toe_deg: symPerFrame[i]?.left_toe_deg ?? null,
    right_toe_deg: symPerFrame[i]?.right_toe_deg ?? null,
    phase: phases[i],
    bar_source: barSources[i],
    joints: rf.joints,
  }));

  const vels = reps
    .map((r) => r.mean_velocity_ms)
    .filter((v): v is number => v !== null && v !== undefined);
  const drifts = reps
    .map((r) => r.bar_drift_cm)
    .filter((d): d is number => d !== null && d !== undefined);

  let summary: LiftSummary;
  if (reps.length) {
    const times = reps.map((r) => r.concentric_duration);
    const avg = Math.round((times.reduce((a, b) => a + b, 0) / times.length) * 100) / 100;
    const fastest = Math.round(Math.min(...times) * 100) / 100;
    const slowest = Math.round(Math.max(...times) * 100) / 100;
    const dropoff = slowest > 0 ? Math.round((1 - fastest / slowest) * 1000) / 10 : 0;
    const rpeJudge = computeOnDeviceRpeJudge(reps, liftType, dropoff, symmetryReport);
    summary = {
      rep_count: reps.length,
      avg_concentric_time: avg,
      fastest_concentric_time: fastest,
      slowest_concentric_time: slowest,
      velocity_dropoff_pct: dropoff,
      dominant_side: dominantSide,
      tracking_mode: useSleeve ? 'sleeve_locked' : 'pose_estimated',
      calibrated_plate_cm:
        metersPerNormY !== null && opts?.plateDiameterMeters
          ? Math.round(opts.plateDiameterMeters * 100)
          : null,
      meters_per_norm_y: metersPerNormY !== null ? Math.round(metersPerNormY * 10000) / 10000 : null,
      plumb_x: plumbX !== null ? Math.round(plumbX * 100000) / 100000 : null,
      trim_start_sec: opts?.trimStartSec,
      trim_end_sec: opts?.trimEndSec,
      avg_velocity_ms: vels.length
        ? Math.round((vels.reduce((a, b) => a + b, 0) / vels.length) * 100) / 100
        : null,
      fastest_velocity_ms: vels.length ? Math.round(Math.max(...vels) * 100) / 100 : null,
      slowest_velocity_ms: vels.length ? Math.round(Math.min(...vels) * 100) / 100 : null,
      max_drift_cm: drifts.length ? Math.round(Math.max(...drifts) * 10) / 10 : null,
      symmetry: symmetryReport,
      rpe_judge: rpeJudge,
    };
  } else {
    summary = {
      rep_count: 0,
      avg_concentric_time: 0,
      fastest_concentric_time: 0,
      slowest_concentric_time: 0,
      velocity_dropoff_pct: 0,
      dominant_side: dominantSide,
      tracking_mode: useSleeve ? 'sleeve_locked' : 'pose_estimated',
      calibrated_plate_cm:
        metersPerNormY !== null && opts?.plateDiameterMeters
          ? Math.round(opts.plateDiameterMeters * 100)
          : null,
      meters_per_norm_y: metersPerNormY !== null ? Math.round(metersPerNormY * 10000) / 10000 : null,
      plumb_x: plumbX !== null ? Math.round(plumbX * 100000) / 100000 : null,
      trim_start_sec: opts?.trimStartSec,
      trim_end_sec: opts?.trimEndSec,
      avg_velocity_ms: null,
      fastest_velocity_ms: null,
      slowest_velocity_ms: null,
      max_drift_cm: null,
      symmetry: symmetryReport,
    };
  }

  return { liftType, detectedLift, summary, reps, frames };
}
