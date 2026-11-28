import type {
  AthleteProfile,
  ExerciseCategory,
  ExerciseEntry,
  ProgramData,
  TrainingWeek,
  WorkoutDay,
} from '../types';

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let curRow: string[] = [];
  let curCell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          curCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        curCell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      curRow.push(curCell.trim());
      curCell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && csvText[i + 1] === '\n') i += 1;
      curRow.push(curCell.trim());
      rows.push(curRow);
      curRow = [];
      curCell = '';
    } else {
      curCell += ch;
    }
  }
  if (curCell || curRow.length > 0) {
    curRow.push(curCell.trim());
    rows.push(curRow);
  }
  return rows;
}

function inferCategory(name: string): ExerciseCategory {
  const u = name.toUpperCase();
  if (/90\/90|PLANK|BREATH/.test(u)) return 'warmup';
  if (/COMP.*SQUAT/.test(u)) return 'comp_squat';
  if (/COMP.*BENCH/.test(u)) return 'comp_bench';
  if (/COMP.*DEADLIFT/.test(u)) return 'comp_deadlift';
  if (/SQUAT|SPLIT/.test(u)) return 'squat_var';
  if (/BENCH|DB PRESS/.test(u)) return 'bench_var';
  if (/DEADLIFT|RDL/.test(u)) return 'deadlift_var';
  return 'accessory';
}

function cleanExerciseTitle(raw: string): string {
  const fixed = raw
    .replace(/COMPETITINON/gi, 'COMPETITION')
    .replace(/BAYSEIAN/gi, 'BAYESIAN')
    .trim();
  return fixed
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\bDb\b/g, 'DB')
    .replace(/\bSa\b/g, 'SA')
    .replace(/\bSl\b/g, 'SL')
    .replace(/\bRdl\b/g, 'RDL')
    .replace(/\b2ct\b/gi, '2ct');
}

function parseOptionalNum(val: string | undefined): number | null {
  if (!val) return null;
  const cleaned = val.replace(/[^0-9.-]/g, '');
  if (!cleaned || cleaned === '-') return null;
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parses an exported RTS / NTS horizontal multi-week Google Sheet CSV
 * directly into Lift Better's ProgramData structure (all weeks, splits, loads, RPEs).
 */
export function importRtsSpreadsheetCsv(csvText: string): ProgramData {
  const rows = parseCsvRows(csvText);
  const profile: AthleteProfile = {
    squat_1rm: 190,
    bench_1rm: 120,
    deadlift_1rm: 207.5,
    competition_date: '2027-02-20',
    unit: 'kg',
  };

  // Detect S / B / D maxes in top-left rows
  for (let r = 0; r < Math.min(15, rows.length); r += 1) {
    const lbl = (rows[r][0] || '').toUpperCase();
    const num = parseOptionalNum(rows[r][1]);
    if (num !== null) {
      if (lbl === 'S' || lbl === 'SQUAT') profile.squat_1rm = num;
      if (lbl === 'B' || lbl === 'BENCH') profile.bench_1rm = num;
      if (lbl === 'D' || lbl === 'DEADLIFT') profile.deadlift_1rm = num;
    }
  }

  // Locate horizontal Week columns via "Week X" headers followed by a "Sets" row
  let weekCols: { weekNum: number; setsCol: number }[] = [];
  for (let r = 0; r < rows.length - 1; r += 1) {
    const row = rows[r];
    const nextRow = rows[r + 1] || [];
    const found: { weekNum: number; setsCol: number }[] = [];
    for (let c = 2; c < row.length; c += 1) {
      const m = (row[c] || '').match(/^Week\s*(\d+)/i);
      if (m && /^sets$/i.test(nextRow[c] || '')) {
        found.push({ weekNum: parseInt(m[1], 10), setsCol: c });
      }
    }
    if (found.length >= 2) {
      weekCols = found.sort((a, b) => a.weekNum - b.weekNum);
      break;
    }
  }

  if (!weekCols.length) {
    throw new Error('Could not find horizontal "Week 1 / Sets / Reps" columns in CSV.');
  }

  const weeksMap = new Map<number, TrainingWeek>();
  for (const wc of weekCols) {
    weeksMap.set(wc.weekNum, {
      week_number: wc.weekNum,
      title: `Week ${wc.weekNum}`,
      general_notes: '',
      days: [],
    });
  }

  // Walk rows to extract SPLIT sections and exercises across every week column
  let currentSplitName = '';
  let currentDayLabel = '';
  let dayCounter = 0;

  for (let r = 0; r < rows.length; r += 1) {
    const col0 = (rows[r][0] || '').trim();
    const col1 = (rows[r][1] || '').trim();

    const splitMatch = col0.match(/^SPLIT:\s*(.+)$/i);
    if (splitMatch) {
      dayCounter += 1;
      const rawSplit = splitMatch[1].trim();
      currentSplitName = rawSplit.charAt(0).toUpperCase() + rawSplit.slice(1).toLowerCase();
      const nextDayCell = (rows[r + 1]?.[0] || '').trim();
      currentDayLabel = /^Day\s*\d+/i.test(nextDayCell) ? nextDayCell : `Day ${dayCounter}`;

      for (const wc of weekCols) {
        const wk = weeksMap.get(wc.weekNum)!;
        wk.days.push({
          id: `w${wc.weekNum}-d${dayCounter}`,
          day_label: currentDayLabel,
          split_name: currentSplitName,
          reflection: '',
          exercises: [],
        });
      }
      if (/^Day\s*\d+/i.test(nextDayCell)) {
        r += 1; // Skip header row ("Day 1 | Coach Notes | Sets | Reps...")
      }
      continue;
    }

    if (!currentSplitName || !col0) continue;
    if (/^(Week\s*\d+|Day\s*\d+|WEEKS TO|ENTER COMP)/i.test(col0)) continue;

    const cleanName = cleanExerciseTitle(col0);
    const category = inferCategory(col0);
    const noteText = /^https?:\/\//i.test(col1) ? '' : col1;

    for (const wc of weekCols) {
      const c = wc.setsCol;
      const setsVal = parseOptionalNum(rows[r][c]);
      const repsVal = (rows[r][c + 1] || '').trim();
      const intVal = (rows[r][c + 2] || '').trim();
      const tLoad1 = parseOptionalNum(rows[r][c + 3]);
      const tLoad2 = parseOptionalNum(rows[r][c + 4]);
      const actualLoad = parseOptionalNum(rows[r][c + 5]);
      const lsRpe = parseOptionalNum(rows[r][c + 10]);

      // Skip completely blank spacer rows
      if (setsVal === null && !repsVal && actualLoad === null && tLoad1 === null && tLoad2 === null) {
        continue;
      }

      const formattedIntensity =
        intVal && /^\d+(\.\d+)?$/.test(intVal) && parseFloat(intVal) <= 10
          ? `RPE ${intVal}`
          : intVal;

      const wk = weeksMap.get(wc.weekNum)!;
      const dayObj: WorkoutDay | undefined = wk.days[wk.days.length - 1];
      if (!dayObj) continue;

      const entry: ExerciseEntry = {
        id: `w${wc.weekNum}-d${dayCounter}-r${r}`,
        name: cleanName,
        category,
        coach_notes: noteText,
        sets: setsVal !== null ? Math.max(1, Math.round(setsVal)) : 3,
        rep_scheme: repsVal || '5',
        intensity: formattedIntensity,
        target_load: tLoad2 ?? tLoad1,
        actual_load: actualLoad,
        actual_reps: null,
        rpe: lsRpe,
      };
      dayObj.exercises.push(entry);
    }
  }

  return {
    program_name: 'Imported Powerlifting Block',
    profile,
    weeks: Array.from(weeksMap.values()),
  };
}
