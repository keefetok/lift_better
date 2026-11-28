import type { ExerciseCategory, ExerciseEntry, ProgramData, TrainingWeek, WorkoutDay } from '../types';

function ex(
  id: string,
  name: string,
  category: ExerciseCategory,
  sets: number,
  rep_scheme: string,
  intensity = '',
  target_load: number | null = null,
  actual_load: number | null = null,
  rpe: number | null = null,
  coach_notes = ''
): ExerciseEntry {
  return {
    id,
    name,
    category,
    coach_notes,
    sets,
    rep_scheme,
    intensity,
    target_load,
    actual_load,
    actual_reps: null,
    rpe,
  };
}

/**
 * Build the athlete's 12-week, 4-day/week (Monday, Tuesday, Thursday, Saturday) block
 * populated with all legible loads, sets, reps, Target Loads, Actual Loads, and LS RPEs
 * from the uploaded block screenshots.
 */
function build12WeekProgram(): ProgramData {
  const weeks: TrainingWeek[] = [];

  for (let w = 1; w <= 12; w += 1) {
    // --- DAY 1: MONDAY ---
    const d1: WorkoutDay = {
      id: `w${w}-d1`,
      day_label: 'Day 1',
      split_name: 'Monday · Squat & Soft Touch Bench',
      reflection: '',
      exercises:
        w === 1
          ? [
              ex(`w1-d1-1`, '90/90 Hip Lift', 'warmup', 2, '5 breaths'),
              ex(`w1-d1-2`, 'Front Foot Elevated Split Squat', 'squat_var', 2, '5', '', null, 10, null),
              ex(`w1-d1-3`, 'Competition Squat', 'comp_squat', 1, '3', 'RPE 5', 142.5, 120, 5),
              ex(`w1-d1-4`, 'Competition Squat', 'comp_squat', 3, '3', '-10%', 107.5, 107.5, 4),
              ex(`w1-d1-5`, 'Soft Touch Bench Press', 'bench_var', 3, '5-8', '4-5', 85, 85, 5),
              ex(`w1-d1-6`, 'Smith Machine Row', 'accessory', 2, '5', 'RPE 7', null, 80, 6),
              ex(`w1-d1-7`, 'Neutral Grip Lat Pull Down', 'accessory', 2, '10-12', 'RPE 8', null, 86, 8),
              ex(`w1-d1-8`, 'Cable Lateral Raise', 'accessory', 2, '12-15', 'RPE 8', null, 25, 8),
              ex(`w1-d1-9`, 'Side Bend on Bench', 'accessory', 2, '10/side', '', null, 10, null),
              ex(`w1-d1-10`, 'Lying Cable Hip Flexion', 'accessory', 2, '10-12', 'RPE 7', null, 27, 8),
            ]
          : w === 2
            ? [
                ex(`w2-d1-1`, '90/90 Hip Lift', 'warmup', 2, '5 breaths'),
                ex(`w2-d1-2`, 'Front Foot Elevated Split Squat', 'squat_var', 2, '5', '', null, 15, null),
                ex(`w2-d1-3`, 'Competition Squat', 'comp_squat', 1, '3', 'RPE 6', 147.5, 120, 5),
                ex(`w2-d1-4`, 'Competition Squat', 'comp_squat', 3, '3', '-10%', 107.5, 107.5, 5),
                ex(`w2-d1-5`, 'Soft Touch Bench Press', 'bench_var', 3, '5-8', 'RPE 6', null, 85, 5),
                ex(`w2-d1-6`, 'Smith Machine Row', 'accessory', 2, '5', 'RPE 8', null, 90, 7),
                ex(`w2-d1-7`, 'Neutral Grip Lat Pull Down', 'accessory', 2, '10-12', 'RPE 8', null, 91, 7),
                ex(`w2-d1-8`, 'Cable Lateral Raise', 'accessory', 2, '12-15', 'RPE 8', null, 25, 9),
                ex(`w2-d1-9`, 'Side Bend on Bench', 'accessory', 2, '10/side', '', null, 12.5, 6),
                ex(`w2-d1-10`, 'Lying Cable Hip Flexion', 'accessory', 2, '10-12', 'RPE 7', null, 31, 7),
              ]
            : w === 3
              ? [
                  ex(`w3-d1-1`, '90/90 Hip Lift', 'warmup', 2, '5 breaths'),
                  ex(`w3-d1-2`, 'Front Foot Elevated Split Squat', 'squat_var', 2, '5', '', null, 17.5, null),
                  ex(`w3-d1-3`, 'Competition Squat', 'comp_squat', 1, '3', 'RPE 6', 155, 125, 6),
                  ex(`w3-d1-4`, 'Competition Squat', 'comp_squat', 3, '3', '-10%', 112.5, 115, 6),
                  ex(`w3-d1-5`, 'Soft Touch Bench Press', 'bench_var', 3, '5-8', 'RPE 6', null, 87.5, 6),
                  ex(`w3-d1-6`, 'Smith Machine Row', 'accessory', 2, '5', 'RPE 8', null, 100, 9),
                  ex(`w3-d1-7`, 'Neutral Grip Lat Pull Down', 'accessory', 2, '10-12', 'RPE 8', null, 93, 8),
                  ex(`w3-d1-8`, 'Cable Lateral Raise', 'accessory', 2, '12-15', 'RPE 8', null, 35, 8),
                  ex(`w3-d1-9`, 'Side Bend on Bench', 'accessory', 2, '10/side', '', null, null, 7),
                  ex(`w3-d1-10`, 'Lying Cable Hip Flexion', 'accessory', 2, '10-12', 'RPE 7', null, 34, 8),
                ]
              : [
                  ex(`w${w}-d1-1`, '90/90 Hip Lift', 'warmup', 2, '5 breaths'),
                  ex(`w${w}-d1-2`, 'Front Foot Elevated Split Squat', 'squat_var', 2, '5'),
                  ex(`w${w}-d1-3`, 'Competition Squat', 'comp_squat', 1, '3', 'RPE 7'),
                  ex(`w${w}-d1-4`, 'Competition Squat', 'comp_squat', 3, '3', '-10%'),
                  ex(`w${w}-d1-5`, 'Soft Touch Bench Press', 'bench_var', 3, '5-8', 'RPE 7'),
                  ex(`w${w}-d1-6`, 'Smith Machine Row', 'accessory', 2, '5', 'RPE 8'),
                  ex(`w${w}-d1-7`, 'Neutral Grip Lat Pull Down', 'accessory', 2, '10-12', 'RPE 8'),
                  ex(`w${w}-d1-8`, 'Cable Lateral Raise', 'accessory', 2, '12-15', 'RPE 8'),
                  ex(`w${w}-d1-9`, 'Side Bend on Bench', 'accessory', 2, '10/side'),
                  ex(`w${w}-d1-10`, 'Lying Cable Hip Flexion', 'accessory', 2, '10-12', 'RPE 8'),
                ],
    };

    // --- DAY 2: TUESDAY (Exact values from Week 5, 6, 7, 8 close-ups!) ---
    const d2: WorkoutDay = {
      id: `w${w}-d2`,
      day_label: 'Day 2',
      split_name: 'Tuesday · Comp Bench & Comp Deadlift',
      reflection: '',
      exercises:
        w === 5
          ? [
              ex(`w5-d2-1`, 'Competition Bench', 'comp_bench', 1, '4', 'RPE 5', null, 95, 5),
              ex(`w5-d2-2`, 'Competition Bench', 'comp_bench', 3, '6', 'RPE 5', 85, 85, 4),
              ex(`w5-d2-3`, 'Competition Deadlift', 'comp_deadlift', 1, '1', 'RPE 5', 180, 172.5, 5, 'Primary'),
              ex(`w5-d2-4`, 'Competition Deadlift', 'comp_deadlift', 2, '3', 'RPE 5', 157.5, null, null),
              ex(`w5-d2-5`, 'Pause DB Press', 'bench_var', 3, '12', 'RPE 6'),
              ex(`w5-d2-6`, 'Hack Squat', 'squat_var', 3, '8', 'RPE 8'),
              ex(`w5-d2-7`, 'Hamstring Curl', 'accessory', 2, '8', 'RPE 8'),
              ex(`w5-d2-8`, 'Preacher Curl', 'accessory', 2, '8', 'RPE 8'),
              ex(`w5-d2-9`, 'Copenhagen Plank', 'warmup', 2, '15-30s'),
            ]
          : w === 6
            ? [
                ex(`w6-d2-1`, 'Competition Bench', 'comp_bench', 1, '4', 'RPE 6', null, 100, 5),
                ex(`w6-d2-2`, 'Competition Bench', 'comp_bench', 3, '6', 'RPE 6', 92.5, 92.5, 5),
                ex(`w6-d2-3`, 'Competition Deadlift', 'comp_deadlift', 1, '1', 'RPE 6', 185, 177.5, 6, 'Primary'),
                ex(`w6-d2-4`, 'Competition Deadlift', 'comp_deadlift', 2, '3', 'RPE 6', 167.5, 170, 6),
                ex(`w6-d2-5`, 'Pause DB Press', 'bench_var', 3, '12', 'RPE 6', null, 37.5, 8),
                ex(`w6-d2-6`, 'Hack Squat', 'squat_var', 3, '8', 'RPE 8', null, 105, 8),
                ex(`w6-d2-7`, 'Hamstring Curl', 'accessory', 2, '8', 'RPE 8', null, 70, 7),
                ex(`w6-d2-8`, 'Preacher Curl', 'accessory', 2, '8', 'RPE 8', null, 15, 8),
                ex(`w6-d2-9`, 'Copenhagen Plank', 'warmup', 2, '15-30s', '', null, 15, 8),
              ]
            : w === 7
              ? [
                  ex(`w7-d2-1`, 'Competition Bench', 'comp_bench', 1, '4', 'RPE 7', 102.5, 102.5, 6),
                  ex(`w7-d2-2`, 'Competition Bench', 'comp_bench', 3, '6', 'RPE 6', 92.5, 92.5, 5),
                  ex(`w7-d2-3`, 'Competition Deadlift', 'comp_deadlift', 1, '1', 'RPE 7.5', 195, 187.5, 7, 'Primary'),
                  ex(`w7-d2-4`, 'Competition Deadlift', 'comp_deadlift', 2, '3', 'RPE 7', 172.5, 172.5, 7),
                  ex(`w7-d2-5`, 'Pause DB Press', 'bench_var', 3, '12', 'RPE 6', null, 32.5, 6),
                  ex(`w7-d2-6`, 'Hack Squat', 'squat_var', 3, '8', 'RPE 8', null, 110, 7),
                  ex(`w7-d2-7`, 'Hamstring Curl', 'accessory', 2, '8', 'RPE 8'),
                  ex(`w7-d2-8`, 'Preacher Curl', 'accessory', 2, '8', 'RPE 8'),
                  ex(`w7-d2-9`, 'Copenhagen Plank', 'warmup', 2, '15-30s', 'RPE 9'),
                ]
              : w === 8
                ? [
                    ex(`w8-d2-1`, 'Competition Bench', 'comp_bench', 1, '4', '7-8', 110, 110, 8.5),
                    ex(`w8-d2-2`, 'Competition Bench', 'comp_bench', 3, '6', 'RPE 6', 92.5, 92.5, 5),
                    ex(`w8-d2-3`, 'Competition Deadlift', 'comp_deadlift', 1, '1', 'RPE 8', null, null, null, 'Primary'),
                    ex(`w8-d2-4`, 'Competition Deadlift', 'comp_deadlift', 2, '3', 'RPE 7'),
                    ex(`w8-d2-5`, 'Pause DB Press', 'bench_var', 3, '12', 'RPE 6', null, 40, 7),
                    ex(`w8-d2-6`, 'Hack Squat', 'squat_var', 3, '8', 'RPE 8', null, 115, 9),
                    ex(`w8-d2-7`, 'Hamstring Curl', 'accessory', 2, '8', 'RPE 8'),
                    ex(`w8-d2-8`, 'Preacher Curl', 'accessory', 2, '8', 'RPE 8'),
                    ex(`w8-d2-9`, 'Copenhagen Plank', 'warmup', 2, '15-30s'),
                  ]
                : [
                    ex(`w${w}-d2-1`, 'Competition Bench', 'comp_bench', 1, '4', 'RPE 6'),
                    ex(`w${w}-d2-2`, 'Competition Bench', 'comp_bench', 3, '6', 'RPE 6'),
                    ex(`w${w}-d2-3`, 'Competition Deadlift', 'comp_deadlift', 1, '1', 'RPE 6', null, null, null, 'Primary'),
                    ex(`w${w}-d2-4`, 'Competition Deadlift', 'comp_deadlift', 2, '3', 'RPE 6'),
                    ex(`w${w}-d2-5`, 'Pause DB Press', 'bench_var', 2, '8', 'RPE 8'),
                    ex(`w${w}-d2-6`, 'Hack Squat', 'squat_var', 3, '8', 'RPE 8'),
                    ex(`w${w}-d2-7`, 'Hamstring Curl', 'accessory', 2, '8', 'RPE 8'),
                    ex(`w${w}-d2-8`, 'Preacher Curl', 'accessory', 2, '8', 'RPE 8'),
                    ex(`w${w}-d2-9`, 'Copenhagen Plank', 'warmup', 2, '15-30s'),
                  ],
    };

    // --- DAY 3: THURSDAY ---
    const d3: WorkoutDay = {
      id: `w${w}-d3`,
      day_label: 'Day 3',
      split_name: 'Thursday · Squat & Tempo/Pause Bench',
      reflection: '',
      exercises: [
        ex(`w${w}-d3-1`, 'Competition Squat', 'comp_squat', 1, '3', 'RPE 6', null, null, null, 'dont sit, hold tension in'),
        ex(`w${w}-d3-2`, 'Competition Squat', 'comp_squat', 3, '3', '-10%'),
        ex(`w${w}-d3-3`, 'Tempo 420 Bench Press', 'bench_var', 1, '4', 'RPE 6'),
        ex(`w${w}-d3-4`, '2ct Pause Bench', 'bench_var', 3, '5', 'RPE 7'),
        ex(`w${w}-d3-5`, 'SA Lat Pull Down', 'accessory', 3, '8-10', 'RPE 8'),
        ex(`w${w}-d3-6`, 'Preacher Curl', 'accessory', 2, '8', 'RPE 8'),
        ex(`w${w}-d3-7`, 'SA Rear Delt Pec Flye', 'accessory', 2, '12-15', 'RPE 8'),
        ex(`w${w}-d3-8`, 'Medium Grip Row', 'accessory', 3, '8-10', 'RPE 8'),
        ex(`w${w}-d3-9`, 'DB Lateral Raise', 'accessory', 3, '12-15', 'RPE 8'),
      ],
    };

    // --- DAY 4: SATURDAY ---
    const d4: WorkoutDay = {
      id: `w${w}-d4`,
      day_label: 'Day 4',
      split_name: 'Saturday · Bench & TnG Deadlift',
      reflection: '',
      exercises: [
        ex(`w${w}-d4-1`, 'Competition Bench', 'comp_bench', 1, '3', 'RPE 6'),
        ex(`w${w}-d4-2`, 'Competition Bench', 'comp_bench', 4, '5', 'RPE 6'),
        ex(`w${w}-d4-3`, 'Touch and Go Deadlift', 'deadlift_var', 1, '4', 'RPE 6'),
        ex(`w${w}-d4-4`, 'Touch and Go Deadlift', 'deadlift_var', 1, '4', 'RPE 7'),
        ex(`w${w}-d4-5`, 'Touch and Go Deadlift', 'deadlift_var', 1, '4', 'RPE 7'),
        ex(`w${w}-d4-6`, 'Toe Elev RDL', 'deadlift_var', 2, '6-8', 'RPE 7'),
        ex(`w${w}-d4-7`, 'Hack Squat', 'squat_var', 3, '8', 'RPE 8'),
        ex(`w${w}-d4-8`, 'Bayesian Curls', 'accessory', 2, '10-12', 'RPE 8'),
        ex(`w${w}-d4-9`, 'SL Adductor Hyper', 'accessory', 2, '10/side', 'RPE 8'),
        ex(`w${w}-d4-10`, 'Dips', 'accessory', 2, '8-10', 'RPE 8'),
      ],
    };

    weeks.push({
      week_number: w,
      title: `Week ${w}`,
      general_notes: '',
      days: [d1, d2, d3, d4],
    });
  }

  return {
    program_name: '12-Week SBD Block',
    profile: {
      squat_1rm: 190.0,
      bench_1rm: 120.0,
      deadlift_1rm: 207.5,
      competition_date: '2027-02-20',
      unit: 'kg',
    },
    weeks,
  };
}

export const DEFAULT_PROGRAM: ProgramData = build12WeekProgram();
