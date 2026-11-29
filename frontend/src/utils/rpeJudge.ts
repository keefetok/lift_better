import type {
  LiftType,
  PersonalRpeCalibrationSample,
  RepMetric,
  RpeJudgeEstimate,
  RpeJudgeFactor,
  SymmetryReport,
} from '../types';

const CALIBRATION_STORAGE_KEY = 'lift_better_rpe_calibration_v1';

// Piecewise-linear VBT velocity (m/s) -> RPE anchors per lift (from powerlifting VBT literature)
// Sorted from fastest (lowest RPE) to slowest (max RPE 10)
const VELOCITY_CURVES: Record<LiftType, Array<[number, number]>> = {
  squat: [
    [0.68, 5.5],
    [0.56, 6.5],
    [0.46, 7.5],
    [0.39, 8.5],
    [0.33, 9.2],
    [0.27, 10.0],
  ],
  bench: [
    [0.48, 5.5],
    [0.38, 6.5],
    [0.30, 7.5],
    [0.23, 8.5],
    [0.18, 9.2],
    [0.14, 10.0],
  ],
  deadlift: [
    [0.62, 5.5],
    [0.50, 6.5],
    [0.40, 7.5],
    [0.32, 8.5],
    [0.26, 9.2],
    [0.20, 10.0],
  ],
};

// Uncalibrated fallback: concentric duration (seconds) -> RPE
const DURATION_CURVE: Array<[number, number]> = [
  [0.65, 5.5],
  [0.95, 6.5],
  [1.25, 7.5],
  [1.65, 8.5],
  [2.15, 9.5],
  [2.75, 10.0],
];

// Multi-rep intra-set velocity drop-off (%) -> RPE
const DROPOFF_CURVE: Array<[number, number]> = [
  [5, 5.5],
  [12, 6.5],
  [20, 7.5],
  [28, 8.5],
  [38, 9.5],
  [48, 10.0],
];

function interpDecreasing(val: number, anchors: Array<[number, number]>): number {
  if (val >= anchors[0][0]) return anchors[0][1];
  const last = anchors[anchors.length - 1];
  if (val <= last[0]) return last[1];
  for (let i = 0; i < anchors.length - 1; i += 1) {
    const [x0, y0] = anchors[i];
    const [x1, y1] = anchors[i + 1];
    if (val <= x0 && val >= x1) {
      const t = (x0 - val) / Math.max(1e-5, x0 - x1);
      return y0 + t * (y1 - y0);
    }
  }
  return last[1];
}

function interpIncreasing(val: number, anchors: Array<[number, number]>): number {
  if (val <= anchors[0][0]) return anchors[0][1];
  const last = anchors[anchors.length - 1];
  if (val >= last[0]) return last[1];
  for (let i = 0; i < anchors.length - 1; i += 1) {
    const [x0, y0] = anchors[i];
    const [x1, y1] = anchors[i + 1];
    if (val >= x0 && val <= x1) {
      const t = (val - x0) / Math.max(1e-5, x1 - x0);
      return y0 + t * (y1 - y0);
    }
  }
  return last[1];
}

export function rpeToRirLabel(rpe: number): string {
  if (rpe >= 10) return '0 RIR (Max Effort)';
  if (rpe >= 9.5) return '0–0.5 RIR';
  if (rpe >= 9) return '1 RIR';
  if (rpe >= 8.5) return '1–2 RIR';
  if (rpe >= 8) return '2 RIR';
  if (rpe >= 7.5) return '2–3 RIR';
  if (rpe >= 7) return '3 RIR';
  if (rpe >= 6.5) return '3–4 RIR';
  if (rpe >= 6) return '4 RIR';
  return '5+ RIR (Warm-up / Speed)';
}

export function loadCalibrationSamples(): PersonalRpeCalibrationSample[] {
  try {
    const raw = localStorage.getItem(CALIBRATION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PersonalRpeCalibrationSample[]) : [];
  } catch {
    return [];
  }
}

export function saveCalibrationSample(
  sample: Omit<PersonalRpeCalibrationSample, 'id' | 'timestamp'>
): PersonalRpeCalibrationSample[] {
  const existing = loadCalibrationSamples();
  const next: PersonalRpeCalibrationSample[] = [
    ...existing,
    {
      ...sample,
      id: `cal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    },
  ].slice(-60); // Keep latest 60 calibration logs across S/B/D
  try {
    localStorage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
  return next;
}

export function clearCalibrationSamples(liftType?: LiftType): PersonalRpeCalibrationSample[] {
  const existing = loadCalibrationSamples();
  const next = liftType ? existing.filter((s) => s.lift_type !== liftType) : [];
  try {
    localStorage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
  return next;
}

/**
 * Computes recency-weighted personal RPE offset for a given lift
 * based on past confirmed sets (actual_rpe - estimated_raw_rpe).
 */
export function getPersonalCalibrationOffset(liftType: LiftType): {
  offset: number;
  count: number;
} {
  const samples = loadCalibrationSamples().filter((s) => s.lift_type === liftType);
  if (!samples.length) return { offset: 0, count: 0 };

  let wSum = 0;
  let deltaSum = 0;
  samples.forEach((s, idx) => {
    // More recent sets carry higher weight (1.0 -> 2.0)
    const recencyW = 1 + idx / Math.max(1, samples.length);
    const delta = s.actual_rpe - s.estimated_raw_rpe;
    wSum += recencyW;
    deltaSum += delta * recencyW;
  });

  // Shrink slightly toward 0 on the very first sample so a single outlier doesn't over-swing
  const shrinkage = samples.length === 1 ? 0.7 : samples.length === 2 ? 0.85 : 1.0;
  const rawOffset = (deltaSum / Math.max(1e-5, wSum)) * shrinkage;
  const clamped = Math.max(-1.5, Math.min(1.5, Math.round(rawOffset * 20) / 20));
  return { offset: clamped, count: samples.length };
}

/**
 * 100% On-Device Multi-Signal RPE Judge:
 * Blends VBT velocity/duration, intra-set velocity loss, sticking-point stall,
 * rep-to-rep form degradation, inter-rep hesitation pause, and personal calibration.
 */
export function computeOnDeviceRpeJudge(
  reps: RepMetric[],
  liftType: LiftType,
  dropoffPct: number,
  symmetry?: SymmetryReport
): RpeJudgeEstimate | undefined {
  if (!reps.length) return undefined;

  const firstRep = reps[0];
  const lastRep = reps[reps.length - 1];
  const factors: RpeJudgeFactor[] = [];

  const hasVelocity =
    lastRep.mean_velocity_ms !== null && lastRep.mean_velocity_ms !== undefined;

  // 1. Last-Rep Speed Score (primary VBT signal)
  let speedRpe: number;
  if (hasVelocity) {
    speedRpe = interpDecreasing(lastRep.mean_velocity_ms as number, VELOCITY_CURVES[liftType]);
    factors.push({
      label: 'Last-rep speed',
      value: `${(lastRep.mean_velocity_ms as number).toFixed(2)} m/s`,
      impact: 'primary',
    });
  } else {
    speedRpe = interpIncreasing(lastRep.concentric_duration, DURATION_CURVE);
    factors.push({
      label: 'Last-rep concentric',
      value: `${lastRep.concentric_duration.toFixed(2)}s`,
      impact: 'primary',
    });
  }

  // 2. Intra-set Velocity Drop-off Score (for multi-rep sets)
  let baseRpe = speedRpe;
  if (reps.length >= 2) {
    const dropRpe = interpIncreasing(dropoffPct, DROPOFF_CURVE);
    // Blend 60% last-rep speed + 40% set drop-off
    baseRpe = 0.6 * speedRpe + 0.4 * dropRpe;
    factors.push({
      label: 'Velocity drop-off',
      value: `${Math.round(dropoffPct)}%`,
      impact: dropoffPct >= 25 ? 'up' : 'neutral',
    });
  } else {
    factors.push({
      label: 'Set type',
      value: 'Single (1RM/top set)',
      impact: 'neutral',
    });
  }

  let bonus = 0;

  // 3. Sticking-Point Stall on Final Rep
  if (
    lastRep.sticking_time !== null &&
    lastRep.sticking_time !== undefined &&
    lastRep.concentric_duration >= 1.2
  ) {
    bonus += 0.4;
    factors.push({
      label: 'Sticking stall',
      value: `@ ${lastRep.sticking_height_pct ?? 45}% ascent`,
      impact: 'up',
    });
  }

  // 4. Form Degradation (Hip shoot increase or L/R bar tilt)
  const hipShootLast = lastRep.hip_shoot_deg ?? 0;
  const hipShootFirst = firstRep.hip_shoot_deg ?? 0;
  const formBreakdown =
    hipShootLast >= 9 ||
    (reps.length >= 2 && hipShootLast - hipShootFirst >= 5) ||
    (symmetry?.avg_bar_tilt_deg !== null &&
      symmetry?.avg_bar_tilt_deg !== undefined &&
      symmetry.avg_bar_tilt_deg >= 3.5);

  if (formBreakdown) {
    bonus += 0.35;
    factors.push({
      label: 'Form breakdown',
      value:
        hipShootLast >= 9
          ? `Hip shoot +${hipShootLast}°`
          : `Bar tilt ${symmetry?.avg_bar_tilt_deg?.toFixed(1)}°`,
      impact: 'up',
    });
  }

  // 5. Inter-Rep Pause / Breathing Hesitation before Final Rep
  if (reps.length >= 3) {
    const earlyPause = Math.max(0, reps[1].start_time - reps[0].end_time);
    const finalPause = Math.max(0, lastRep.start_time - reps[reps.length - 2].end_time);
    const pauseIncrease = finalPause - earlyPause;
    if (finalPause >= 2.4 && pauseIncrease >= 1.2) {
      bonus += 0.35;
      factors.push({
        label: 'Final-rep pause',
        value: `+${pauseIncrease.toFixed(1)}s hesitation`,
        impact: 'up',
      });
    }
  }

  const rawUnrounded = Math.max(5.0, Math.min(10.0, baseRpe + bonus));

  // 6. Personal Calibration Offset learned from user's past confirmed sets
  const { offset, count } = getPersonalCalibrationOffset(liftType);
  if (count > 0 && Math.abs(offset) >= 0.05) {
    factors.push({
      label: 'Personal bias',
      value: `${offset > 0 ? '+' : ''}${offset.toFixed(1)} (${count} ${count === 1 ? 'set' : 'sets'})`,
      impact: offset > 0 ? 'up' : 'down',
    });
  }

  const calibratedVal = Math.max(5.0, Math.min(10.0, rawUnrounded + offset));
  const roundedRpe = Math.round(calibratedVal * 2) / 2;

  const confidence: RpeJudgeEstimate['confidence'] =
    hasVelocity && (reps.length >= 2 || count >= 2)
      ? 'high'
      : hasVelocity || reps.length >= 2
        ? 'moderate'
        : 'low';

  const summary =
    count > 0
      ? `Calibrated from ${count} past ${liftType} ${count === 1 ? 'set' : 'sets'} (${hasVelocity ? 'm/s VBT + kinematics' : 'tempo + kinematics'}).`
      : hasVelocity
        ? 'Estimated from 45cm plate VBT speed, drop-off & movement breakdown. Confirm your felt RPE below to personalize.'
        : 'Estimated from rep tempo & kinematics. Calibrate a 45cm plate or confirm your felt RPE below for higher accuracy.';

  return {
    rpe: roundedRpe,
    rir_label: rpeToRirLabel(roundedRpe),
    confidence,
    calibrated: count > 0,
    calibration_samples: count,
    calibration_offset: offset,
    base_vbt_rpe: Math.round(rawUnrounded * 100) / 100,
    factors,
    summary,
  };
}
