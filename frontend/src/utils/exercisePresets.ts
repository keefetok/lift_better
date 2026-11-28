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
  accent: string; // CSS class suffix: blue | cyan | violet | gold | emerald | rose
}

export interface DistinctExercisePreset {
  name: string;
  group: PresetGroupKey;
  category: ExerciseCategory;
  defaultSets: number;
  defaultReps: string;
  defaultIntensity: string;
  defaultNote?: string;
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
 * 27 deduplicated, distinct exercises extracted from the athlete's Mon/Tue/Thu/Sat block.
 */
export const DISTINCT_EXERCISE_PRESETS: DistinctExercisePreset[] = [
  // 1. Competition SBD (Electric Blue)
  {
    name: 'Competition Squat',
    group: 'sbd',
    category: 'comp_squat',
    defaultSets: 3,
    defaultReps: '3',
    defaultIntensity: 'RPE 6',
  },
  {
    name: 'Competition Bench',
    group: 'sbd',
    category: 'comp_bench',
    defaultSets: 3,
    defaultReps: '4',
    defaultIntensity: 'RPE 6',
  },
  {
    name: 'Competition Deadlift',
    group: 'sbd',
    category: 'comp_deadlift',
    defaultSets: 2,
    defaultReps: '3',
    defaultIntensity: 'RPE 6',
  },

  // 2. Squat Variations (Cyan)
  {
    name: 'Front Foot Elevated Split Squat',
    group: 'squat_var',
    category: 'squat_var',
    defaultSets: 2,
    defaultReps: '5',
    defaultIntensity: 'RPE 7',
  },
  {
    name: 'Hack Squat',
    group: 'squat_var',
    category: 'squat_var',
    defaultSets: 3,
    defaultReps: '8',
    defaultIntensity: 'RPE 8',
  },

  // 3. Bench & Press Variations (Violet)
  {
    name: 'Soft Touch Bench Press',
    group: 'bench_var',
    category: 'bench_var',
    defaultSets: 3,
    defaultReps: '5-8',
    defaultIntensity: 'RPE 6',
  },
  {
    name: 'Tempo 420 Bench Press',
    group: 'bench_var',
    category: 'bench_var',
    defaultSets: 1,
    defaultReps: '4',
    defaultIntensity: 'RPE 6',
  },
  {
    name: '2ct Pause Bench',
    group: 'bench_var',
    category: 'bench_var',
    defaultSets: 3,
    defaultReps: '5',
    defaultIntensity: 'RPE 7',
  },
  {
    name: 'Pause DB Press',
    group: 'bench_var',
    category: 'bench_var',
    defaultSets: 2,
    defaultReps: '8',
    defaultIntensity: 'RPE 8',
  },
  {
    name: 'Dips',
    group: 'bench_var',
    category: 'accessory',
    defaultSets: 2,
    defaultReps: '8-10',
    defaultIntensity: 'RPE 8',
  },

  // 4. Deadlift & Hinge Variations (Gold)
  {
    name: 'Touch and Go Deadlift',
    group: 'deadlift_var',
    category: 'deadlift_var',
    defaultSets: 1,
    defaultReps: '5',
    defaultIntensity: 'RPE 7',
  },
  {
    name: 'Toe Elev RDL',
    group: 'deadlift_var',
    category: 'deadlift_var',
    defaultSets: 2,
    defaultReps: '6-8',
    defaultIntensity: 'RPE 7.5',
  },

  // 5. Back, Delts & Arms (Emerald)
  {
    name: 'Smith Machine Row',
    group: 'upper_acc',
    category: 'accessory',
    defaultSets: 2,
    defaultReps: '5',
    defaultIntensity: 'RPE 7',
  },
  {
    name: 'Medium Grip Row',
    group: 'upper_acc',
    category: 'accessory',
    defaultSets: 3,
    defaultReps: '8-10',
    defaultIntensity: 'RPE 8',
  },
  {
    name: 'Neutral Grip Lat Pull Down',
    group: 'upper_acc',
    category: 'accessory',
    defaultSets: 2,
    defaultReps: '10-12',
    defaultIntensity: 'RPE 8',
  },
  {
    name: 'SA Lat Pull Down',
    group: 'upper_acc',
    category: 'accessory',
    defaultSets: 3,
    defaultReps: '8-10',
    defaultIntensity: 'RPE 8',
  },
  {
    name: 'SA Rear Delt Pec Flye',
    group: 'upper_acc',
    category: 'accessory',
    defaultSets: 2,
    defaultReps: '12-15',
    defaultIntensity: 'RPE 8',
  },
  {
    name: 'Cable Lateral Raise',
    group: 'upper_acc',
    category: 'accessory',
    defaultSets: 2,
    defaultReps: '12-15',
    defaultIntensity: 'RPE 8',
  },
  {
    name: 'DB Lateral Raise',
    group: 'upper_acc',
    category: 'accessory',
    defaultSets: 3,
    defaultReps: '12-15',
    defaultIntensity: 'RPE 8',
  },
  {
    name: 'Preacher Curl',
    group: 'upper_acc',
    category: 'accessory',
    defaultSets: 2,
    defaultReps: '8',
    defaultIntensity: 'RPE 8',
  },
  {
    name: 'Bayesian Curls',
    group: 'upper_acc',
    category: 'accessory',
    defaultSets: 2,
    defaultReps: '10-12',
    defaultIntensity: 'RPE 8',
  },

  // 6. Hip, Legs & Core Prep (Rose)
  {
    name: 'Hamstring Curl',
    group: 'lower_core',
    category: 'accessory',
    defaultSets: 2,
    defaultReps: '8',
    defaultIntensity: 'RPE 8',
  },
  {
    name: 'SL Adductor Hyper',
    group: 'lower_core',
    category: 'accessory',
    defaultSets: 2,
    defaultReps: '10/side',
    defaultIntensity: 'RPE 8',
  },
  {
    name: 'Lying Cable Hip Flexion',
    group: 'lower_core',
    category: 'accessory',
    defaultSets: 2,
    defaultReps: '10-12',
    defaultIntensity: 'RPE 8',
  },
  {
    name: 'Side Bend on Bench',
    group: 'lower_core',
    category: 'accessory',
    defaultSets: 2,
    defaultReps: '10/side',
    defaultIntensity: '',
  },
  {
    name: 'Copenhagen Plank',
    group: 'lower_core',
    category: 'warmup',
    defaultSets: 2,
    defaultReps: '15-30s',
    defaultIntensity: '',
  },
  {
    name: '90/90 Hip Lift',
    group: 'lower_core',
    category: 'warmup',
    defaultSets: 2,
    defaultReps: '5 breaths',
    defaultIntensity: '',
  },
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
