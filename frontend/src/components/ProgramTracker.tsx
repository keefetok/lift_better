import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Plus,
  Smartphone,
  Trash2,
  Trophy,
} from 'lucide-react';
import { fetchProgramTracker, saveProgramTracker } from '../api';
import type {
  ExerciseCategory,
  ExerciseEntry,
  ProgramData,
  TrainingWeek,
  WorkoutDay,
} from '../types';
import {
  DISTINCT_EXERCISE_PRESETS,
  PRESET_GROUPS,
  getCategoryAccentClass,
  type DistinctExercisePreset,
  type PresetGroupKey,
} from '../utils/exercisePresets';
import {
  computeExerciseMetrics,
  computeWeeklySbdSummary,
  weeksUntilMeet,
} from '../utils/rpeMath';

const CATEGORY_LABELS: Record<ExerciseCategory, string> = {
  comp_squat: 'Competition Squat',
  squat_var: 'Squat Variation',
  comp_bench: 'Competition Bench',
  bench_var: 'Bench Variation',
  comp_deadlift: 'Competition Deadlift',
  deadlift_var: 'Deadlift Variation',
  accessory: 'Accessory',
  warmup: 'Warm-up / Prep',
};

function makeId(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

interface ProgramTrackerProps {
  reloadKey?: number;
}

export const ProgramTracker: React.FC<ProgramTrackerProps> = ({ reloadKey = 0 }) => {
  const [program, setProgram] = useState<ProgramData | null>(null);
  const [activeWeekIdx, setActiveWeekIdx] = useState(0);
  const [slideDir, setSlideDir] = useState<'left' | 'right' | null>(null);
  const [saveBadge, setSaveBadge] = useState<'device' | 'synced' | 'saving'>('device');
  const [showSummary, setShowSummary] = useState(false);
  const [expandedMetricsMap, setExpandedMetricsMap] = useState<Record<string, boolean>>({});
  const [addingExerciseDayId, setAddingExerciseDayId] = useState<string | null>(null);
  const [presetFilter, setPresetFilter] = useState<'all' | PresetGroupKey>('all');

  // Quick-add exercise draft state
  const [draftName, setDraftName] = useState('');
  const [draftCategory, setDraftCategory] = useState<ExerciseCategory>('accessory');
  const [draftSets, setDraftSets] = useState(3);
  const [draftRepScheme, setDraftRepScheme] = useState('');
  const [draftIntensity, setDraftIntensity] = useState('');
  const [draftTargetLoad, setDraftTargetLoad] = useState('');
  const [draftNotes, setDraftNotes] = useState('');

  const saveTimerRef = useRef<number | null>(null);
  const gestureRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });

  useEffect(() => {
    fetchProgramTracker().then(({ program: loaded, syncedWithServer }) => {
      setProgram(loaded);
      setActiveWeekIdx(0);
      setSaveBadge(syncedWithServer ? 'synced' : 'device');
    });
  }, [reloadKey]);

  const persistProgram = (next: ProgramData) => {
    setProgram(next);
    setSaveBadge('saving');
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveProgramTracker(next).then(({ syncedWithServer }) => {
        setSaveBadge(syncedWithServer ? 'synced' : 'device');
      });
    }, 300);
  };

  const goToWeek = (idx: number) => {
    if (!program) return;
    const clamped = Math.max(0, Math.min(program.weeks.length - 1, idx));
    if (clamped === activeWeekIdx) return;
    setSlideDir(clamped > activeWeekIdx ? 'left' : 'right');
    setActiveWeekIdx(clamped);
  };

  // Touch & Pointer swipe left/right anywhere on the week view:
  // Swipe Left (dx < -55) -> Week X + 1 | Swipe Right (dx > +55) -> Week X - 1
  const onTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const t = e.touches[0];
    if (!t) return;
    gestureRef.current = { x: t.clientX, y: t.clientY, active: true };
  };

  const onTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!gestureRef.current.active) return;
    gestureRef.current.active = false;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - gestureRef.current.x;
    const dy = t.clientY - gestureRef.current.y;
    if (Math.abs(dx) > 58 && Math.abs(dx) > Math.abs(dy) * 1.45) {
      if (dx < 0) goToWeek(activeWeekIdx + 1);
      else goToWeek(activeWeekIdx - 1);
    }
  };

  const onMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement).tagName;
    if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(tag)) return;
    gestureRef.current = { x: e.clientX, y: e.clientY, active: true };
  };

  const onMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!gestureRef.current.active) return;
    gestureRef.current.active = false;
    const dx = e.clientX - gestureRef.current.x;
    const dy = e.clientY - gestureRef.current.y;
    if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.45) {
      if (dx < 0) goToWeek(activeWeekIdx + 1);
      else goToWeek(activeWeekIdx - 1);
    }
  };

  if (!program || !program.weeks.length) {
    return <div className="tracker-loading">Loading Training Block...</div>;
  }

  const totalWeeks = program.weeks.length;
  const safeWeekIdx = Math.min(activeWeekIdx, totalWeeks - 1);
  const week = program.weeks[safeWeekIdx];

  // Strict 4-Week Sliding Window:
  // If on W1 -> W1,W2,W3,W4; if on W2 -> W2,W3,W4,W5; if on W6 -> W6,W7,W8,W9 (max 4 pills!)
  const windowSize = Math.min(4, totalWeeks);
  const maxWindowStart = Math.max(0, totalWeeks - windowSize);
  const windowStart = Math.min(safeWeekIdx, maxWindowStart);
  const visibleWeekSlice = program.weeks.slice(windowStart, windowStart + windowSize);

  const sbdTotal =
    (program.profile.squat_1rm || 0) +
    (program.profile.bench_1rm || 0) +
    (program.profile.deadlift_1rm || 0);

  const meetCountdown = weeksUntilMeet(program.profile.competition_date);
  const summaryRows = computeWeeklySbdSummary(week, program.profile);

  const updateWeek = (weekIdx: number, updater: (w: TrainingWeek) => TrainingWeek) => {
    const nextWeeks = program.weeks.map((w, i) => (i === weekIdx ? updater(w) : w));
    persistProgram({ ...program, weeks: nextWeeks });
  };

  const handleDuplicateNextWeek = () => {
    const srcWeek = program.weeks[program.weeks.length - 1];
    const nextNum = srcWeek ? srcWeek.week_number + 1 : 1;
    const newWeek: TrainingWeek = {
      week_number: nextNum,
      title: `Week ${nextNum} — Progression`,
      general_notes: '',
      days: srcWeek.days.map((d, dIdx) => ({
        id: makeId(`w${nextNum}-d${dIdx + 1}`),
        day_label: d.day_label,
        split_name: d.split_name,
        reflection: '',
        exercises: d.exercises.map((ex, eIdx) => ({
          ...ex,
          id: makeId(`w${nextNum}-d${dIdx + 1}-e${eIdx + 1}`),
          target_load: ex.actual_load ?? ex.target_load,
          actual_load: null,
          actual_reps: null,
          rpe: null,
        })),
      })),
    };

    const nextProgram = { ...program, weeks: [...program.weeks, newWeek] };
    persistProgram(nextProgram);
    setSlideDir('left');
    setActiveWeekIdx(nextProgram.weeks.length - 1);
  };

  const handleAddDay = (weekIdx: number) => {
    updateWeek(weekIdx, (w) => {
      const nextDayNum = w.days.length + 1;
      const newDay: WorkoutDay = {
        id: makeId(`w${w.week_number}-d${nextDayNum}`),
        day_label: `Day ${nextDayNum}`,
        split_name: 'New Session',
        reflection: '',
        exercises: [],
      };
      return { ...w, days: [...w.days, newDay] };
    });
  };

  const handleDeleteDay = (weekIdx: number, dayId: string) => {
    updateWeek(weekIdx, (w) => ({
      ...w,
      days: w.days.filter((d) => d.id !== dayId),
    }));
  };

  const openAddExerciseDrawer = (dayId: string) => {
    setAddingExerciseDayId(dayId);
    setPresetFilter('all');
    setDraftName('');
    setDraftCategory('accessory');
    setDraftSets(3);
    setDraftRepScheme('');
    setDraftIntensity('');
    setDraftTargetLoad('');
    setDraftNotes('');
  };

  const applyPresetToDraft = (preset: DistinctExercisePreset) => {
    setDraftName(preset.name);
    setDraftCategory(preset.category);
  };

  const handleConfirmAddExercise = (weekIdx: number, dayId: string) => {
    if (!draftName.trim()) return;
    const parsedTarget = draftTargetLoad.trim() ? parseFloat(draftTargetLoad) : null;
    const newEntry: ExerciseEntry = {
      id: makeId('ex'),
      name: draftName.trim(),
      category: draftCategory,
      coach_notes: draftNotes.trim(),
      sets: Math.max(1, draftSets || 1),
      rep_scheme: draftRepScheme.trim() || '5',
      intensity: draftIntensity.trim(),
      target_load: parsedTarget !== null && !Number.isNaN(parsedTarget) ? parsedTarget : null,
      actual_load: null,
      actual_reps: null,
      rpe: null,
    };

    updateWeek(weekIdx, (w) => ({
      ...w,
      days: w.days.map((d) =>
        d.id === dayId ? { ...d, exercises: [...d.exercises, newEntry] } : d
      ),
    }));
    setAddingExerciseDayId(null);
  };

  const updateExerciseField = (
    weekIdx: number,
    dayId: string,
    exId: string,
    patch: Partial<ExerciseEntry>
  ) => {
    updateWeek(weekIdx, (w) => ({
      ...w,
      days: w.days.map((d) =>
        d.id === dayId
          ? {
              ...d,
              exercises: d.exercises.map((ex) => (ex.id === exId ? { ...ex, ...patch } : ex)),
            }
          : d
      ),
    }));
  };

  const deleteExercise = (weekIdx: number, dayId: string, exId: string) => {
    updateWeek(weekIdx, (w) => ({
      ...w,
      days: w.days.map((d) =>
        d.id === dayId ? { ...d, exercises: d.exercises.filter((ex) => ex.id !== exId) } : d
      ),
    }));
  };

  const toggleMetrics = (exId: string) => {
    setExpandedMetricsMap((prev) => ({ ...prev, [exId]: !prev[exId] }));
  };

  const findPrevWeekHint = (
    weekIdx: number,
    dayIndex: number,
    exerciseName: string,
    occIndex: number
  ): string | null => {
    if (weekIdx <= 0) return null;
    const prevWeek = program.weeks[weekIdx - 1];
    const prevDay = prevWeek?.days[dayIndex];
    if (!prevDay) return null;
    const matches = prevDay.exercises.filter((e) => e.name === exerciseName);
    const prevEx = matches[occIndex];
    if (!prevEx || prevEx.actual_load === null) return null;
    const rpeStr = prevEx.rpe !== null ? ` @${prevEx.rpe}` : '';
    return `W${prevWeek.week_number}: ${prevEx.actual_load}${program.profile.unit} ×${prevEx.rep_scheme}${rpeStr}`;
  };

  const unitUpper = program.profile.unit.toUpperCase();

  return (
    <div
      className="tracker-root"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onMouseDown={onMouseDown}
      onMouseUp={onMouseUp}
    >
      {/* Top Athlete 1RM & Meet Strip */}
      <section className="athlete-strip-card">
        <div className="maxes-row-grid">
          <label className="max-pill">
            <span className="max-tag">S</span>
            <input
              type="number"
              inputMode="decimal"
              step="2.5"
              value={program.profile.squat_1rm}
              onChange={(e) =>
                persistProgram({
                  ...program,
                  profile: { ...program.profile, squat_1rm: parseFloat(e.target.value) || 0 },
                })
              }
            />
          </label>

          <label className="max-pill">
            <span className="max-tag">B</span>
            <input
              type="number"
              inputMode="decimal"
              step="2.5"
              value={program.profile.bench_1rm}
              onChange={(e) =>
                persistProgram({
                  ...program,
                  profile: { ...program.profile, bench_1rm: parseFloat(e.target.value) || 0 },
                })
              }
            />
          </label>

          <label className="max-pill">
            <span className="max-tag">D</span>
            <input
              type="number"
              inputMode="decimal"
              step="2.5"
              value={program.profile.deadlift_1rm}
              onChange={(e) =>
                persistProgram({
                  ...program,
                  profile: { ...program.profile, deadlift_1rm: parseFloat(e.target.value) || 0 },
                })
              }
            />
          </label>

          <button
            type="button"
            className="unit-toggle-pill"
            onClick={() =>
              persistProgram({
                ...program,
                profile: {
                  ...program.profile,
                  unit: program.profile.unit === 'kg' ? 'lb' : 'kg',
                },
              })
            }
          >
            {unitUpper}
          </button>
        </div>

        <div className="meet-strip-footer">
          <div className="total-pill">
            <Trophy size={13} />
            <span>
              Total <strong>{sbdTotal.toFixed(1)}</strong> {program.profile.unit}
            </span>
          </div>

          <div className="meet-date-box">
            <Calendar size={13} />
            <input
              type="date"
              value={program.profile.competition_date || ''}
              onChange={(e) =>
                persistProgram({
                  ...program,
                  profile: { ...program.profile, competition_date: e.target.value || null },
                })
              }
            />
          </div>

          {meetCountdown && <span className="countdown-badge">{meetCountdown}</span>}

          <span className="save-indicator saved">
            <Smartphone size={12} />{' '}
            {saveBadge === 'saving'
              ? 'Saving...'
              : saveBadge === 'synced'
                ? 'Synced ✓'
                : 'Saved'}
          </span>
        </div>
      </section>

      {/* Fixed-Width 4-Week Sliding Window Bar (Never expands screen horizontally!) */}
      <section className="week-window-bar">
        <button
          type="button"
          className="week-step-btn"
          disabled={safeWeekIdx === 0}
          onClick={() => goToWeek(safeWeekIdx - 1)}
          aria-label="Previous week"
        >
          <ChevronLeft size={18} />
        </button>

        <div
          className="week-four-slots"
          style={{ gridTemplateColumns: `repeat(${windowSize}, minmax(0, 1fr))` }}
        >
          {visibleWeekSlice.map((w, i) => {
            const realIdx = windowStart + i;
            const isActive = realIdx === safeWeekIdx;
            return (
              <button
                key={w.week_number}
                type="button"
                className={`week-slot-pill ${isActive ? 'active' : ''}`}
                onClick={() => goToWeek(realIdx)}
              >
                W{w.week_number}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="week-step-btn"
          disabled={safeWeekIdx >= totalWeeks - 1}
          onClick={() => goToWeek(safeWeekIdx + 1)}
          aria-label="Next week"
        >
          <ChevronRight size={18} />
        </button>

        <button
          type="button"
          className="week-add-circle-btn"
          onClick={handleDuplicateNextWeek}
          title={`Clone split into Week ${totalWeeks + 1}`}
          aria-label="Add next week"
        >
          <Plus size={18} />
        </button>
      </section>

      {/* Single Active Week Container (100% locked inside viewport width) */}
      <div
        key={week.week_number}
        className={`active-week-stage ${
          slideDir === 'left' ? 'anim-slide-left' : slideDir === 'right' ? 'anim-slide-right' : ''
        }`}
      >
        {/* Week Title Banner & Collapsible SBD Summary */}
        <div className="week-banner-card">
          <div className="week-banner-top">
            <input
              className="week-title-input"
              value={week.title}
              onChange={(e) => updateWeek(safeWeekIdx, (w) => ({ ...w, title: e.target.value }))}
            />
            <button
              type="button"
              className="summary-toggle-btn"
              onClick={() => setShowSummary((s) => !s)}
            >
              SBD Summary
              {showSummary ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>
          </div>

          <input
            className="week-notes-input"
            placeholder="Weekly block focus, bodyweight, or recovery notes..."
            value={week.general_notes}
            onChange={(e) =>
              updateWeek(safeWeekIdx, (w) => ({ ...w, general_notes: e.target.value }))
            }
          />

          {showSummary && (
            <div className="sbd-summary-cards-grid">
              {summaryRows.map((row) => (
                <div key={row.label} className="sbd-bucket-card">
                  <div className="bucket-top">
                    <span className="bucket-name">{row.label}</span>
                    <span className="bucket-e1rm">
                      {row.topE1rm !== null ? `e1RM ${row.topE1rm.toFixed(1)}` : '—'}
                    </span>
                  </div>
                  <div className="bucket-stats">
                    <span>{row.totalSets} sets</span>
                    <span>·</span>
                    <span>{row.totalReps} reps</span>
                    <span>·</span>
                    <span>
                      {row.totalVolume > 0
                        ? `${row.totalVolume.toLocaleString()} ${program.profile.unit}`
                        : '0 vol'}
                    </span>
                    {row.avgRpe !== null && (
                      <>
                        <span>·</span>
                        <span>@{row.avgRpe.toFixed(1)}</span>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Session Days Stack */}
        <div className="days-stack">
          {week.days.map((day, dIdx) => {
            let prevLiftName = '';
            let prevLiftLoad: number | null = null;
            const nameOccurrence: Record<string, number> = {};

            return (
              <div key={day.id} className="day-session-card">
                <div className="day-card-header">
                  <div className="day-title-group">
                    <span className="day-pill">{day.day_label}</span>
                    <input
                      className="split-name-input"
                      value={day.split_name}
                      onChange={(e) =>
                        updateWeek(safeWeekIdx, (w) => ({
                          ...w,
                          days: w.days.map((d) =>
                            d.id === day.id ? { ...d, split_name: e.target.value } : d
                          ),
                        }))
                      }
                    />
                  </div>
                  <button
                    type="button"
                    className="icon-danger-btn"
                    onClick={() => handleDeleteDay(safeWeekIdx, day.id)}
                    title="Delete training day"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>

                {/* Spacious Custom Exercise Cards */}
                <div className="exercise-cards-list">
                  {day.exercises.map((ex) => {
                    const occ = nameOccurrence[ex.name] || 0;
                    nameOccurrence[ex.name] = occ + 1;

                    const refLoad = ex.name === prevLiftName ? prevLiftLoad : null;
                    const metrics = computeExerciseMetrics(ex, refLoad, program.profile);

                    if (ex.actual_load !== null || metrics.suggestedLoad !== null) {
                      prevLiftName = ex.name;
                      prevLiftLoad = ex.actual_load ?? metrics.suggestedLoad;
                    }

                    const prevHint = findPrevWeekHint(safeWeekIdx, dIdx, ex.name, occ);
                    const accentClass = getCategoryAccentClass(ex.category);
                    const isMetricsOpen = Boolean(expandedMetricsMap[ex.id]);

                    return (
                      <div key={ex.id} className={`ex-spacious-card ${accentClass}`}>
                        {/* Row 1: [Name of lift] */}
                        <div className="ex-row-title">
                          <input
                            className="ex-title-field"
                            value={ex.name}
                            placeholder="Exercise name"
                            onChange={(e) =>
                              updateExerciseField(safeWeekIdx, day.id, ex.id, {
                                name: e.target.value,
                              })
                            }
                          />
                          <button
                            type="button"
                            className="row-del-btn"
                            onClick={() => deleteExercise(safeWeekIdx, day.id, ex.id)}
                            aria-label="Remove exercise"
                          >
                            ×
                          </button>
                        </div>

                        {/* Row 2: [Type of lift (warm up etc...)] + Last Week badge */}
                        <div className="ex-row-type">
                          <select
                            className={`cat-badge-select ${accentClass}`}
                            value={ex.category}
                            onChange={(e) =>
                              updateExerciseField(safeWeekIdx, day.id, ex.id, {
                                category: e.target.value as ExerciseCategory,
                              })
                            }
                          >
                            {Object.entries(CATEGORY_LABELS).map(([val, lbl]) => (
                              <option key={val} value={val}>
                                {lbl}
                              </option>
                            ))}
                          </select>
                          {prevHint && <span className="prev-wk-pill">{prevHint}</span>}
                        </div>

                        {/* Row 3: [Cue / description additional field] */}
                        <input
                          className="ex-cue-field"
                          placeholder="Cue / notes (e.g. hold tension in the hole, 2ct pause)..."
                          value={ex.coach_notes}
                          onChange={(e) =>
                            updateExerciseField(safeWeekIdx, day.id, ex.id, {
                              coach_notes: e.target.value,
                            })
                          }
                        />

                        {/* Row 4: [Sets] [Reps] [RPE %] */}
                        <div className="spacious-grid cols-3">
                          <label className="spacious-box">
                            <span className="box-lbl">SETS</span>
                            <input
                              type="number"
                              inputMode="numeric"
                              min={1}
                              value={ex.sets}
                              onChange={(e) =>
                                updateExerciseField(safeWeekIdx, day.id, ex.id, {
                                  sets: Math.max(0, parseInt(e.target.value, 10) || 0),
                                })
                              }
                            />
                          </label>

                          <label className="spacious-box">
                            <span className="box-lbl">REPS</span>
                            <input
                              type="text"
                              placeholder="5-8"
                              value={ex.rep_scheme}
                              onChange={(e) =>
                                updateExerciseField(safeWeekIdx, day.id, ex.id, {
                                  rep_scheme: e.target.value,
                                })
                              }
                            />
                          </label>

                          <label className="spacious-box">
                            <span className="box-lbl">RPE / %</span>
                            <input
                              type="text"
                              placeholder="RPE 7"
                              value={ex.intensity}
                              onChange={(e) =>
                                updateExerciseField(safeWeekIdx, day.id, ex.id, {
                                  intensity: e.target.value,
                                })
                              }
                            />
                          </label>
                        </div>

                        {/* Row 5: [Target Load] [Actual Load] */}
                        <div className="spacious-grid cols-2">
                          <label className="spacious-box">
                            <span className="box-lbl">TARGET LOAD ({unitUpper})</span>
                            <input
                              type="number"
                              inputMode="decimal"
                              step="2.5"
                              placeholder={
                                metrics.suggestedLoad !== null
                                  ? String(metrics.suggestedLoad)
                                  : '—'
                              }
                              value={ex.target_load ?? ''}
                              onChange={(e) =>
                                updateExerciseField(safeWeekIdx, day.id, ex.id, {
                                  target_load:
                                    e.target.value === '' ? null : parseFloat(e.target.value),
                                })
                              }
                            />
                          </label>

                          <label className="spacious-box logged-blue">
                            <span className="box-lbl">ACTUAL LOAD ({unitUpper})</span>
                            <input
                              type="number"
                              inputMode="decimal"
                              step="2.5"
                              placeholder={
                                metrics.suggestedLoad !== null
                                  ? String(metrics.suggestedLoad)
                                  : '—'
                              }
                              value={ex.actual_load ?? ''}
                              onChange={(e) =>
                                updateExerciseField(safeWeekIdx, day.id, ex.id, {
                                  actual_load:
                                    e.target.value === '' ? null : parseFloat(e.target.value),
                                })
                              }
                            />
                          </label>
                        </div>

                        {/* Row 6: [LS RPE] + Hidable Stats Toggle */}
                        <div className="spacious-ls-row">
                          <label className="spacious-box logged-blue ls-rpe-box">
                            <span className="box-lbl">LS RPE</span>
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.5"
                              min={4}
                              max={10}
                              placeholder="Last set RPE"
                              value={ex.rpe ?? ''}
                              onChange={(e) =>
                                updateExerciseField(safeWeekIdx, day.id, ex.id, {
                                  rpe:
                                    e.target.value === '' ? null : parseFloat(e.target.value),
                                })
                              }
                            />
                          </label>

                          <button
                            type="button"
                            className={`metrics-drawer-toggle ${isMetricsOpen ? 'open' : ''}`}
                            onClick={() => toggleMetrics(ex.id)}
                          >
                            <span>{isMetricsOpen ? 'Hide Stats' : 'Stats'}</span>
                            {isMetricsOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                          </button>
                        </div>

                        {/* Hidable Portion: [VOLUME] [E1RM] / [%1RM estimated] [%1RM] */}
                        {isMetricsOpen && (
                          <div className="hidable-metrics-grid">
                            <div className="metric-stat-box">
                              <span className="stat-lbl">VOLUME</span>
                              <strong className="stat-val">
                                {metrics.volume !== null
                                  ? `${metrics.volume.toLocaleString()} ${program.profile.unit}`
                                  : '—'}
                              </strong>
                            </div>

                            <div className="metric-stat-box">
                              <span className="stat-lbl">E1RM</span>
                              <strong className="stat-val text-blue">
                                {metrics.e1rm !== null
                                  ? `${metrics.e1rm.toFixed(1)} ${program.profile.unit}`
                                  : '—'}
                              </strong>
                            </div>

                            <div className="metric-stat-box">
                              <span className="stat-lbl">%1RM ESTIMATED</span>
                              <strong className="stat-val">
                                {metrics.pct1rmEstimated !== null
                                  ? `${(metrics.pct1rmEstimated * 100).toFixed(1)}%`
                                  : '—'}
                              </strong>
                            </div>

                            <div className="metric-stat-box">
                              <span className="stat-lbl">%1RM</span>
                              <strong className="stat-val">
                                {metrics.pct1rm !== null
                                  ? `${(metrics.pct1rm * 100).toFixed(1)}%`
                                  : '—'}
                              </strong>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Quick-Add Exercise Sheet or Trigger */}
                {addingExerciseDayId === day.id ? (
                  <div className="add-ex-builder">
                    <div className="preset-filter-tabs">
                      <button
                        type="button"
                        className={`preset-group-tab ${presetFilter === 'all' ? 'active' : ''}`}
                        onClick={() => setPresetFilter('all')}
                      >
                        All ({DISTINCT_EXERCISE_PRESETS.length})
                      </button>
                      {PRESET_GROUPS.map((grp) => (
                        <button
                          key={grp.key}
                          type="button"
                          className={`preset-group-tab ${presetFilter === grp.key ? 'active' : ''}`}
                          onClick={() => setPresetFilter(grp.key)}
                        >
                          <span className={`group-dot ${grp.accent}`} />
                          {grp.shortLabel}
                        </button>
                      ))}
                    </div>

                    <div className="distinct-presets-grid">
                      {DISTINCT_EXERCISE_PRESETS.filter(
                        (p) => presetFilter === 'all' || p.group === presetFilter
                      ).map((p) => {
                        const grpMeta = PRESET_GROUPS.find((g) => g.key === p.group);
                        const tone = grpMeta?.accent || 'blue';
                        const isSelected = draftName === p.name;
                        return (
                          <button
                            key={p.name}
                            type="button"
                            className={`distinct-preset-btn tone-${tone} ${isSelected ? 'selected' : ''}`}
                            onClick={() => applyPresetToDraft(p)}
                          >
                            <span className="dp-name">{p.name}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="builder-fields-grid">
                      <input
                        className="builder-input wide"
                        placeholder="Exercise name"
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                      />
                      <select
                        className="builder-input"
                        value={draftCategory}
                        onChange={(e) =>
                          setDraftCategory(e.target.value as ExerciseCategory)
                        }
                      >
                        {Object.entries(CATEGORY_LABELS).map(([val, lbl]) => (
                          <option key={val} value={val}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        className="builder-input"
                        placeholder="Sets"
                        value={draftSets}
                        onChange={(e) => setDraftSets(parseInt(e.target.value, 10) || 1)}
                      />
                      <input
                        className="builder-input"
                        placeholder="Reps / range (e.g. 5-8)"
                        value={draftRepScheme}
                        onChange={(e) => setDraftRepScheme(e.target.value)}
                      />
                      <input
                        className="builder-input"
                        placeholder="RPE / % (e.g. RPE 7, -10%)"
                        value={draftIntensity}
                        onChange={(e) => setDraftIntensity(e.target.value)}
                      />
                      <input
                        type="number"
                        inputMode="decimal"
                        step="2.5"
                        className="builder-input"
                        placeholder="Target load (optional)"
                        value={draftTargetLoad}
                        onChange={(e) => setDraftTargetLoad(e.target.value)}
                      />
                      <input
                        className="builder-input wide"
                        placeholder="Cue / description (optional)"
                        value={draftNotes}
                        onChange={(e) => setDraftNotes(e.target.value)}
                      />
                    </div>

                    <div className="builder-actions">
                      <button
                        type="button"
                        className="secondary-btn compact-btn"
                        onClick={() => setAddingExerciseDayId(null)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="primary-btn compact-btn"
                        onClick={() => handleConfirmAddExercise(safeWeekIdx, day.id)}
                      >
                        <Check size={15} /> Add Exercise
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="day-card-footer">
                    <button
                      type="button"
                      className="add-ex-btn"
                      onClick={() => openAddExerciseDrawer(day.id)}
                    >
                      <Plus size={15} /> Add Exercise
                    </button>

                    <input
                      className="day-reflection-input"
                      placeholder="Session reflection / cues..."
                      value={day.reflection}
                      onChange={(e) =>
                        updateWeek(safeWeekIdx, (w) => ({
                          ...w,
                          days: w.days.map((d) =>
                            d.id === day.id ? { ...d, reflection: e.target.value } : d
                          ),
                        }))
                      }
                    />
                  </div>
                )}
              </div>
            );
          })}

          <button
            type="button"
            className="add-day-tile"
            onClick={() => handleAddDay(safeWeekIdx)}
          >
            <Plus size={18} /> Add Training Day to Week {week.week_number}
          </button>
        </div>
      </div>
    </div>
  );
};
