import type { ExerciseCategory } from '../types';

export type PresetGroupKey =
  | 'sbd'
  | 'squat_var'
  | 'bench_var'
  | 'deadlift_var'
  | 'upper_acc'
  | 'lower_core';

export interface PresetGroupMeta {
  key: PresetGroupKey;
  label: string;
  shortLabel: string;
  accent: string; // blue | cyan | violet | gold | emerald | rose
}

export interface DistinctExercisePreset {
  name: string;
  group: PresetGroupKey;
  category: ExerciseCategory;
}

export const PRESET_GROUPS: PresetGroupMeta[] = [
  { key: 'sbd', label: 'Competition SBD', shortLabel: 'Comp SBD', accent: 'blue' },
  { key: 'squat_var', label: 'Squat Variations', shortLabel: 'Squat Var', accent: 'cyan' },
  { key: 'bench_var', label: 'Bench & Press Vars', shortLabel: 'Bench Var', accent: 'violet' },
  { key: 'deadlift_var', label: 'Deadlift & Hinge Vars', shortLabel: 'Deadlift Var', accent: 'gold' },
  { key: 'upper_acc', label: 'Back, Delts & Arms', shortLabel: 'Upper Acc', accent: 'emerald' },
  { key: 'lower_core', label: 'Hip, Legs & Core Prep', shortLabel: 'Hip & Core', accent: 'rose' },
];

/**
 * 27 deduplicated, distinct exercise presets (exercise name + category only — no sets x reps).
 */
export const DISTINCT_EXERCISE_PRESETS: DistinctExercisePreset[] = [
  // 1. Competition SBD
  { name: 'Competition Squat', group: 'sbd', category: 'comp_squat' },
  { name: 'Competition Bench', group: 'sbd', category: 'comp_bench' },
  { name: 'Competition Deadlift', group: 'sbd', category: 'comp_deadlift' },

  // 2. Squat Variations
  { name: 'Front Foot Elevated Split Squat', group: 'squat_var', category: 'squat_var' },
  { name: 'Hack Squat', group: 'squat_var', category: 'squat_var' },

  // 3. Bench & Press Variations
  { name: 'Soft Touch Bench Press', group: 'bench_var', category: 'bench_var' },
  { name: 'Tempo 420 Bench Press', group: 'bench_var', category: 'bench_var' },
  { name: '2ct Pause Bench', group: 'bench_var', category: 'bench_var' },
  { name: 'Pause DB Press', group: 'bench_var', category: 'bench_var' },
  { name: 'Dips', group: 'bench_var', category: 'accessory' },

  // 4. Deadlift & Hinge Variations
  { name: 'Touch and Go Deadlift', group: 'deadlift_var', category: 'deadlift_var' },
  { name: 'Toe Elev RDL', group: 'deadlift_var', category: 'deadlift_var' },

  // 5. Back, Delts & Arms
  { name: 'Smith Machine Row', group: 'upper_acc', category: 'accessory' },
  { name: 'Medium Grip Row', group: 'upper_acc', category: 'accessory' },
  { name: 'Neutral Grip Lat Pull Down', group: 'upper_acc', category: 'accessory' },
  { name: 'SA Lat Pull Down', group: 'upper_acc', category: 'accessory' },
  { name: 'SA Rear Delt Pec Flye', group: 'upper_acc', category: 'accessory' },
  { name: 'Cable Lateral Raise', group: 'upper_acc', category: 'accessory' },
  { name: 'DB Lateral Raise', group: 'upper_acc', category: 'accessory' },
  { name: 'Preacher Curl', group: 'upper_acc', category: 'accessory' },
  { name: 'Bayesian Curls', group: 'upper_acc', category: 'accessory' },

  // 6. Hip, Legs & Core Prep
  { name: 'Hamstring Curl', group: 'lower_core', category: 'accessory' },
  { name: 'SL Adductor Hyper', group: 'lower_core', category: 'accessory' },
  { name: 'Lying Cable Hip Flexion', group: 'lower_core', category: 'accessory' },
  { name: 'Side Bend on Bench', group: 'lower_core', category: 'accessory' },
  { name: 'Copenhagen Plank', group: 'lower_core', category: 'warmup' },
  { name: '90/90 Hip Lift', group: 'lower_core', category: 'warmup' },
];

export function getCategoryAccentClass(category: ExerciseCategory): string {
  switch (category) {
    case 'comp_squat':
    case 'comp_bench':
    case 'comp_deadlift':
      return 'accent-blue';
    case 'squat_var':
      return 'accent-cyan';
    case 'bench_var':
      return 'accent-violet';
    case 'deadlift_var':
      return 'accent-gold';
    case 'warmup':
      return 'accent-rose';
    default:
      return 'accent-emerald';
  }
}
