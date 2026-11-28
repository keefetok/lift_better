import type {
  AthleteProfile,
  ExerciseCategory,
  ExerciseEntry,
  TrainingWeek,
} from '../types';

/**
 * Standard RTS (Reactive Training Systems) RPE-to-%1RM chart indexed by
 * effective reps-to-failure = reps + (10 - RPE).
 */
const EFFECTIVE_RM_PCT: Record<number, number> = {
  1: 1.0,
  1.5: 0.978,
  2: 0.955,
  2.5: 0.939,
  3: 0.922,
  3.5: 0.907,
  4: 0.892,
  4.5: 0.878,
  5: 0.863,
  5.5: 0.85,
  6: 0.837,
  6.5: 0.824,
  7: 0.811,
  7.5: 0.799,
  8: 0.786,
  8.5: 0.774,
  9: 0.762,
  9.5: 0.751,
  10: 0.739,
  10.5: 0.723,
  11: 0.707,
  11.5: 0.694,
  12: 0.68,
};

export function getRtsPct1RM(reps: number, rpe: number): number | null {
  if (reps <= 0 || rpe < 4 || rpe > 10) return null;
  const rir = 10 - rpe;
  const effectiveReps = Math.round((reps + rir) * 2) / 2;
  if (EFFECTIVE_RM_PCT[effectiveReps] !== undefined) {
    return EFFECTIVE_RM_PCT[effectiveReps];
  }
  return 1 / (1 + effectiveReps / 30);
}

export function roundToPlate(weight: number, step = 2.5): number {
  return Math.round(weight / step) * step;
}

export interface ParsedReps {
  isNonLoadDrill: boolean;
  minReps: number;
  maxReps: number;
  defaultReps: number;
}

export function parseRepScheme(scheme: string): ParsedReps {
  const s = (scheme || '').trim().toLowerCase();
  if (!s) {
    return { isNonLoadDrill: false, minReps: 0, maxReps: 0, defaultReps: 0 };
  }
  if (/breath|sec|min|hold|\d+\s*s\b/.test(s)) {
    const m = s.match(/(\d+)/);
    const n = m ? parseInt(m[1], 10) : 0;
    return { isNonLoadDrill: true, minReps: n, maxReps: n, defaultReps: n };
  }

  const rangeMatch = s.match(/^(\d+)\s*[-–]\s*(\d+)/);
  if (rangeMatch) {
    const lo = parseInt(rangeMatch[1], 10);
    const hi = parseInt(rangeMatch[2], 10);
    return {
      isNonLoadDrill: false,
      minReps: Math.min(lo, hi),
      maxReps: Math.max(lo, hi),
      defaultReps: Math.round((lo + hi) / 2),
    };
  }

  const singleMatch = s.match(/(\d+)/);
  if (singleMatch) {
    const n = parseInt(singleMatch[1], 10);
    return { isNonLoadDrill: false, minReps: n, maxReps: n, defaultReps: n };
  }

  return { isNonLoadDrill: true, minReps: 0, maxReps: 0, defaultReps: 0 };
}

export function getLiftBase1RM(
  category: ExerciseCategory,
  profile: AthleteProfile
): number | null {
  if (category === 'comp_squat' || category === 'squat_var') return profile.squat_1rm;
  if (category === 'comp_bench' || category === 'bench_var') return profile.bench_1rm;
  if (category === 'comp_deadlift' || category === 'deadlift_var') return profile.deadlift_1rm;
  return null;
}

export interface ComputedExerciseMetrics {
  effectiveReps: number;
  suggestedLoad: number | null;
  volume: number | null;
  e1rm: number | null;
  pct1rmEstimated: number | null; // % of today's RPE-estimated 1RM (e.g. 78.6% for 3 @ RPE 5)
  pct1rm: number | null;          // % of athlete's entered S/B/D 1RM (Actual Load / 1RM)
}

export function computeExerciseMetrics(
  entry: ExerciseEntry,
  precedingSameLiftLoad: number | null,
  profile: AthleteProfile
): ComputedExerciseMetrics {
  const parsed = parseRepScheme(entry.rep_scheme);
  const effectiveReps =
    entry.actual_reps !== null && entry.actual_reps > 0
      ? entry.actual_reps
      : parsed.defaultReps;

  let suggestedLoad: number | null = entry.target_load;
  const intText = (entry.intensity || '').trim();

  if (suggestedLoad === null && intText) {
    const dropMatch = intText.match(/^-\s*(\d+(?:\.\d+)?)\s*%$/);
    if (dropMatch && precedingSameLiftLoad !== null) {
      const dropPct = parseFloat(dropMatch[1]) / 100;
      suggestedLoad = roundToPlate(precedingSameLiftLoad * (1 - dropPct), 2.5);
    } else if (
      entry.category === 'comp_squat' ||
      entry.category === 'comp_bench' ||
      entry.category === 'comp_deadlift'
    ) {
      const base1RM = getLiftBase1RM(entry.category, profile);
      const pctMatch = intText.match(/^(\d+(?:\.\d+)?)\s*%$/);
      const rpeMatch = intText.match(/(?:rpe\s*|@\s*)?(\d+(?:\.\d+)?)/i);
      if (base1RM && pctMatch) {
        suggestedLoad = roundToPlate((base1RM * parseFloat(pctMatch[1])) / 100, 2.5);
      } else if (base1RM && rpeMatch && !intText.includes('%')) {
        const targetRpe = parseFloat(rpeMatch[1]);
        const pct = getRtsPct1RM(effectiveReps || 1, targetRpe);
        if (pct) {
          suggestedLoad = roundToPlate(base1RM * pct, 2.5);
        }
      }
    }
  }

  if (parsed.isNonLoadDrill || entry.actual_load === null || entry.actual_load <= 0) {
    return {
      effectiveReps,
      suggestedLoad,
      volume: null,
      e1rm: null,
      pct1rmEstimated: null,
      pct1rm: null,
    };
  }

  const sets = Math.max(0, entry.sets || 0);
  const volume = Math.round(sets * effectiveReps * entry.actual_load * 10) / 10;

  let e1rm: number | null = null;
  let pct1rmEstimated: number | null = null;

  if (entry.rpe !== null && effectiveReps > 0) {
    const rtsPct = getRtsPct1RM(effectiveReps, entry.rpe);
    if (rtsPct && rtsPct > 0) {
      e1rm = roundToPlate(entry.actual_load / rtsPct, 0.5);
      pct1rmEstimated = rtsPct;
    }
  }

  let pct1rm: number | null = null;
  const base1RM = getLiftBase1RM(entry.category, profile);
  if (base1RM && base1RM > 0) {
    pct1rm = entry.actual_load / base1RM;
  }

  return {
    effectiveReps,
    suggestedLoad,
    volume,
    e1rm,
    pct1rmEstimated,
    pct1rm,
  };
}

export interface SbdSummaryRow {
  label: string;
  totalSets: number;
  totalReps: number;
  totalVolume: number;
  avgRpe: number | null;
  topE1rm: number | null;
}

export function computeWeeklySbdSummary(
  week: TrainingWeek,
  profile: AthleteProfile
): SbdSummaryRow[] {
  const buckets: { label: string; match: ExerciseCategory[] }[] = [
    { label: 'Competition Squat', match: ['comp_squat'] },
    { label: 'All Squat Variations', match: ['comp_squat', 'squat_var'] },
    { label: 'Competition Bench', match: ['comp_bench'] },
    { label: 'All Bench Variations', match: ['comp_bench', 'bench_var'] },
    { label: 'Competition Deadlift', match: ['comp_deadlift'] },
    { label: 'All Deadlift Variations', match: ['comp_deadlift', 'deadlift_var'] },
  ];

  const allEntries: { entry: ExerciseEntry; metrics: ComputedExerciseMetrics }[] = [];
  week.days.forEach((day) => {
    let lastLiftName = '';
    let lastLiftLoad: number | null = null;
    day.exercises.forEach((ex) => {
      const refLoad = ex.name === lastLiftName ? lastLiftLoad : null;
      const m = computeExerciseMetrics(ex, refLoad, profile);
      allEntries.push({ entry: ex, metrics: m });
      if (ex.actual_load !== null || m.suggestedLoad !== null) {
        lastLiftName = ex.name;
        lastLiftLoad = ex.actual_load ?? m.suggestedLoad;
      }
    });
  });

  return buckets.map((b) => {
    const matched = allEntries.filter(({ entry }) => b.match.includes(entry.category));
    let totalSets = 0;
    let totalReps = 0;
    let totalVolume = 0;
    const rpes: number[] = [];
    let topE1rm: number | null = null;

    matched.forEach(({ entry, metrics }) => {
      const s = Math.max(0, entry.sets || 0);
      totalSets += s;
      totalReps += s * metrics.effectiveReps;
      if (metrics.volume !== null) {
        totalVolume += metrics.volume;
      }
      if (entry.rpe !== null) {
        for (let i = 0; i < Math.max(1, s); i += 1) {
          rpes.push(entry.rpe);
        }
      }
      if (metrics.e1rm !== null && (topE1rm === null || metrics.e1rm > topE1rm)) {
        topE1rm = metrics.e1rm;
      }
    });

    const avgRpe =
      rpes.length > 0
        ? Math.round((rpes.reduce((acc, v) => acc + v, 0) / rpes.length) * 100) / 100
        : null;

    return {
      label: b.label,
      totalSets,
      totalReps,
      totalVolume: Math.round(totalVolume * 10) / 10,
      avgRpe,
      topE1rm,
    };
  });
}

export function weeksUntilMeet(dateStr: string | null): string | null {
  if (!dateStr) return null;
  const target = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  const diffDays = (target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
  const weeks = Math.round((diffDays / 7) * 10) / 10;
  if (weeks < 0) return `${Math.abs(weeks).toFixed(1)} wks post-meet`;
  return `${weeks.toFixed(1)} wks out`;
}
