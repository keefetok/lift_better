import type {
  AthleteProfile,
  ExerciseCategory,
  ExerciseEntry,
  TrainingWeek,
} from '../types';

/**
 * Exact Tuchscherer / RTS Individualized RPE Chart (Reps 1..12, RPE 4.0..10.0)
 * Indexed by effective reps = reps + (10 - RPE).
 * Verified to 3 decimal places against the athlete's Google Sheet:
 *   eff 6  (1@5, 3@7)   = 0.837
 *   eff 7  (3@6, 4@7)   = 0.811
 *   eff 8  (3@5, 4@6)   = 0.786
 *   eff 9  (4@5, 3@4)   = 0.762
 *   eff 10 (6@6, 8@8)   = 0.739
 *   eff 11 (6@5, 8@7)   = 0.707
 *   eff 12 (6@4, 8@6)   = 0.680
 *   eff 14 (12@8, 10@6) = 0.626
 *   eff 16 (12@6)       = 0.572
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
  12.5: 0.667,
  13: 0.653,
  13.5: 0.64,
  14: 0.626,
  14.5: 0.613,
  15: 0.599,
  15.5: 0.586,
  16: 0.572,
  16.5: 0.559,
  17: 0.545,
  17.5: 0.532,
  18: 0.518,
  18.5: 0.505,
  19: 0.491,
  19.5: 0.478,
  20: 0.464,
};

export function getRtsPct1RM(reps: number, rpe: number): number | null {
  if (reps <= 0 || rpe < 4 || rpe > 10) return null;
  const rir = 10 - rpe;
  const effectiveReps = Math.round((reps + rir) * 2) / 2;
  if (EFFECTIVE_RM_PCT[effectiveReps] !== undefined) {
    return EFFECTIVE_RM_PCT[effectiveReps];
  }
  if (effectiveReps > 20) {
    return Math.max(0.3, Math.round((0.68 - (effectiveReps - 12) * 0.027) * 1000) / 1000);
  }
  return null;
}

/** Matches Excel/Sheets MROUND(value, multiple) */
export function mround(weight: number, multiple = 2.5): number {
  if (multiple <= 0) return weight;
  return Math.round(weight / multiple) * multiple;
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
      defaultReps: Math.max(lo, hi),
    };
  }

  const singleMatch = s.match(/(\d+)/);
  if (singleMatch) {
    const n = parseInt(singleMatch[1], 10);
    return { isNonLoadDrill: false, minReps: n, maxReps: n, defaultReps: n };
  }

  return { isNonLoadDrill: true, minReps: 0, maxReps: 0, defaultReps: 0 };
}

/**
 * Parse prescribed Intensity RPE/% field:
 * - "RPE 7" / "@7" / "7" -> { rpe: 7 }
 * - "7-8" / "RPE 7-8"    -> { rpe: 7.5 }
 * - "-10%"               -> { dropPct: 0.10 }
 * - "78%" / "0.786"      -> { fixedPct: 0.78 }
 */
export function parseTargetIntensity(intensity: string): {
  targetRpe: number | null;
  dropPct: number | null;
  fixedPct: number | null;
} {
  const s = (intensity || '').trim();
  if (!s) return { targetRpe: null, dropPct: null, fixedPct: null };

  const dropMatch = s.match(/^-\s*(\d+(?:\.\d+)?)\s*%$/);
  if (dropMatch) {
    return { targetRpe: null, dropPct: parseFloat(dropMatch[1]) / 100, fixedPct: null };
  }

  const pctMatch = s.match(/^(\d+(?:\.\d+)?)\s*%$/);
  if (pctMatch) {
    return { targetRpe: null, dropPct: null, fixedPct: parseFloat(pctMatch[1]) / 100 };
  }

  const rpeRangeMatch = s.match(/(?:rpe\s*|@\s*)?(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/i);
  if (rpeRangeMatch) {
    const a = parseFloat(rpeRangeMatch[1]);
    const b = parseFloat(rpeRangeMatch[2]);
    if (a >= 4 && b <= 10) {
      return { targetRpe: (a + b) / 2, dropPct: null, fixedPct: null };
    }
  }

  const rpeSingle = s.match(/^(?:rpe\s*|@\s*)?(\d+(?:\.\d+)?)$/i);
  if (rpeSingle) {
    const val = parseFloat(rpeSingle[1]);
    if (val >= 4 && val <= 10) {
      return { targetRpe: val, dropPct: null, fixedPct: null };
    }
    if (val > 0 && val <= 1) {
      return { targetRpe: null, dropPct: null, fixedPct: val };
    }
  }

  return { targetRpe: null, dropPct: null, fixedPct: null };
}

export function getLiftBase1RM(
  category: ExerciseCategory,
  profile: AthleteProfile
): number | null {
  if (category === 'comp_squat') return profile.squat_1rm;
  if (category === 'comp_bench') return profile.bench_1rm;
  if (category === 'comp_deadlift') return profile.deadlift_1rm;
  return null;
}

export interface ComputedExerciseMetrics {
  effectiveReps: number;
  suggestedLoad: number | null;
  volume: number | null;          // =PRODUCT(Sets, Reps, Actual_Load)
  e1rm: number | null;            // =MROUND(Actual_Load / pct1rmEstimated, 2.5)
  pct1rmEstimated: number | null; // Sheet col 1 (%1RM from Actual LS RPE & Reps)
  pct1rm: number | null;          // Sheet col 2 (%1RM from Target Intensity RPE & Reps)
}

export function computeExerciseMetrics(
  entry: ExerciseEntry,
  precedingSameLiftLoad: number | null,
  profile: AthleteProfile,
  prevWeekE1rm: number | null = null
): ComputedExerciseMetrics {
  const parsedReps = parseRepScheme(entry.rep_scheme);
  const effectiveReps =
    entry.actual_reps !== null && entry.actual_reps > 0
      ? entry.actual_reps
      : parsedReps.defaultReps;

  const parsedInt = parseTargetIntensity(entry.intensity);

  // Sheet Formula #4: Prescribed %1RM = INDEX(Indiv_RPE_Chart, Target_RPE, Reps)
  let pct1rm: number | null = null;
  if (parsedInt.fixedPct !== null) {
    pct1rm = parsedInt.fixedPct;
  } else if (parsedInt.targetRpe !== null && effectiveReps > 0 && !parsedReps.isNonLoadDrill) {
    pct1rm = getRtsPct1RM(effectiveReps, parsedInt.targetRpe);
  }

  // Auto-suggest Target Load using RTS logic:
  // 1) Back-off "-10%" -> MROUND(Preceding_Top_Set_Load * (1 - dropPct), 2.5)
  // 2) Prior week E1RM or Comp 1RM * Prescribed %1RM -> MROUND(ref1RM * pct1rm, 2.5)
  let suggestedLoad: number | null = entry.target_load;
  if (suggestedLoad === null) {
    if (parsedInt.dropPct !== null && precedingSameLiftLoad !== null) {
      suggestedLoad = mround(precedingSameLiftLoad * (1 - parsedInt.dropPct), 2.5);
    } else if (pct1rm !== null) {
      const ref1rm = prevWeekE1rm ?? getLiftBase1RM(entry.category, profile);
      if (ref1rm && ref1rm > 0) {
        suggestedLoad = mround(ref1rm * pct1rm, 2.5);
      }
    }
  }

  // Sheet Formula #1: VOL = PRODUCT(Sets, Reps, Actual_Load)
  let volume: number | null = null;
  if (!parsedReps.isNonLoadDrill && entry.actual_load !== null && entry.actual_load > 0) {
    const sets = Math.max(0, entry.sets || 0);
    volume = Math.round(sets * effectiveReps * entry.actual_load * 10) / 10;
  }

  // Sheet Formula #2: %1RM Estimated = INDEX(Indiv_RPE_Chart, LS_RPE, Reps)
  let pct1rmEstimated: number | null = null;
  if (!parsedReps.isNonLoadDrill && entry.rpe !== null && effectiveReps > 0) {
    pct1rmEstimated = getRtsPct1RM(effectiveReps, entry.rpe);
  }

  // Sheet Formula #3: E1RM = IFERROR(MROUND(Actual_Load / %1RM_Estimated, 2.5), "")
  let e1rm: number | null = null;
  if (
    entry.actual_load !== null &&
    entry.actual_load > 0 &&
    pct1rmEstimated !== null &&
    pct1rmEstimated > 0
  ) {
    e1rm = mround(entry.actual_load / pct1rmEstimated, 2.5);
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
