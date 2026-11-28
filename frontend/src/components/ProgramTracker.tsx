import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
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
  comp_squat: 'Comp Squat',
  squat_var: 'Squat Var',
  comp_bench: 'Comp Bench',
  bench_var: 'Bench Var',
  comp_deadlift: 'Comp Deadlift',
  deadlift_var: 'Deadlift Var',
  accessory: 'Accessory',
  warmup: 'Warm-up',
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
  const [saveBadge, setSaveBadge] = useState<'device' | 'synced' | 'saving'>('device');
  const [showSummary, setShowSummary] = useState(false);
  const [addingExerciseDayId, setAddingExerciseDayId] = useState<string | null>(null);
  const [presetFilter, setPresetFilter] = useState<'all' | PresetGroupKey>('all');

  // Quick-add exercise draft state
  const [draftName, setDraftName] = useState('');
  const [draftCategory, setDraftCategory] = useState<ExerciseCategory>('accessory');
  const [draftSets, setDraftSets] = useState(3);
  const [draftRepScheme, setDraftRepScheme] = useState('8-10');
  const [draftIntensity, setDraftIntensity] = useState('RPE 8');
  const [draftTargetLoad, setDraftTargetLoad] = useState('');
  const [draftNotes, setDraftNotes] = useState('');

  const carouselRef = useRef<HTMLDivElement | null>(null);
  const isProgrammaticScroll = useRef(false);
  const saveTimerRef = useRef<number | null>(null);

  // Desktop mouse drag fallback (mobile touch uses native iOS CSS scroll-snap physics!)
  const swipeStartRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });

  useEffect(() => {
    fetchProgramTracker().then(({ program: loaded, syncedWithServer }) => {
      setProgram(loaded);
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
    setActiveWeekIdx(clamped);
    const el = carouselRef.current;
    if (el) {
      isProgrammaticScroll.current = true;
      el.scrollTo({
        left: clamped * el.clientWidth,
        behavior: 'smooth',
      });
      window.setTimeout(() => {
        isProgrammaticScroll.current = false;
      }, 420);
    }
  };

  const handleCarouselScroll = () => {
    if (isProgrammaticScroll.current) return;
    const el = carouselRef.current;
    if (!el || el.clientWidth <= 0 || !program) return;
    const idx = Math.round(el.scrollLeft / el.clientWidth);
    if (idx !== activeWeekIdx && idx >= 0 && idx < program.weeks.length) {
      setActiveWeekIdx(idx);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return; // Native scroll-snap handles iOS touch cleanly
    const tag = (e.target as HTMLElement).tagName;
    if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(tag)) return;
    swipeStartRef.current = { x: e.clientX, y: e.clientY, active: true };
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!swipeStartRef.current.active) return;
    swipeStartRef.current.active = false;
    const dx = e.clientX - swipeStartRef.current.x;
    const dy = e.clientY - swipeStartRef.current.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) {
        goToWeek(activeWeekIdx + 1); // Swipe left -> Week X + 1
      } else {
        goToWeek(activeWeekIdx - 1); // Swipe right -> Week X - 1
      }
    }
  };

  if (!program) {
    return <div className="tracker-loading">Loading Training Block...</div>;
  }

  const sbdTotal =
    (program.profile.squat_1rm || 0) +
    (program.profile.bench_1rm || 0) +
    (program.profile.deadlift_1rm || 0);

  const meetCountdown = weeksUntilMeet(program.profile.competition_date);

  const updateWeek = (weekIdx: number, updater: (w: TrainingWeek) => TrainingWeek) => {
    const nextWeeks = program.weeks.map((w, i) => (i === weekIdx ? updater(w) : w));
    persistProgram({ ...program, weeks: nextWeeks });
  };

  const handleDuplicateNextWeek = () => {
    const srcWeek = program.weeks[program.weeks.length - 1];
    const nextNum = srcWeek ? srcWeek.week_number + 1 : 1;
    const newWeek: TrainingWeek = srcWeek
      ? {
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
        }
      : {
          week_number: 1,
          title: 'Week 1',
          general_notes: '',
          days: [],
        };

    const nextProgram = { ...program, weeks: [...program.weeks, newWeek] };
    persistProgram(nextProgram);
    window.setTimeout(() => goToWeek(nextProgram.weeks.length - 1), 60);
  };

  const handleAddDay = (weekIdx: number) => {
    updateWeek(weekIdx, (w) => {
      const nextDayNum = w.days.length + 1;
      const newDay: WorkoutDay = {
        id: makeId(`w${w.week_number}-d${nextDayNum}`),
        day_label: `Day ${nextDayNum}`,
        split_name: 'New Session',
        reflection: '',
        exercises: [
          {
            id: makeId('ex'),
            name: 'Competition Squat',
            category: 'comp_squat',
            coach_notes: '',
            sets: 3,
            rep_scheme: '5',
            intensity: 'RPE 7',
            target_load: null,
            actual_load: null,
            actual_reps: null,
            rpe: null,
          },
        ],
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
    setDraftRepScheme('8-10');
    setDraftIntensity('RPE 8');
    setDraftTargetLoad('');
    setDraftNotes('');
  };

  const applyPresetToDraft = (preset: DistinctExercisePreset) => {
    setDraftName(preset.name);
    setDraftCategory(preset.category);
    setDraftSets(preset.defaultSets);
    setDraftRepScheme(preset.defaultReps);
    setDraftIntensity(preset.defaultIntensity);
    if (preset.defaultNote) {
      setDraftNotes(preset.defaultNote);
    }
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
    const repStr = prevEx.actual_reps !== null ? `×${prevEx.actual_reps}` : `×${prevEx.rep_scheme}`;
    return `W${prevWeek.week_number}: ${prevEx.actual_load}${program.profile.unit} ${repStr}${rpeStr}`;
  };

  return (
    <div className="tracker-root">
      {/* Compact iPhone Athlete 1RM & Meet Strip */}
      <section className="athlete-strip-card">
        <div className="maxes-group">
          <div className="max-pill">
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
          </div>

          <div className="max-pill">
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
          </div>

          <div className="max-pill">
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
          </div>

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
            {program.profile.unit.toUpperCase()}
          </button>

          <div className="total-pill">
            <Trophy size={13} />
            <span>
              <strong>{sbdTotal.toFixed(1)}</strong> {program.profile.unit}
            </span>
          </div>
        </div>

        <div className="meet-group">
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
                : 'On iPhone ✓'}
          </span>
        </div>
      </section>

      {/* Week Navigation & Swipe Bar */}
      <section className="week-nav-bar">
        <div className="week-Arrow-controls">
          <button
            type="button"
            className="week-arrow-btn"
            disabled={activeWeekIdx === 0}
            onClick={() => goToWeek(activeWeekIdx - 1)}
            aria-label="Previous week"
          >
            <ChevronLeft size={18} />
          </button>

          <div className="week-pills-scroll">
            {program.weeks.map((w, idx) => (
              <button
                key={w.week_number}
                type="button"
                className={`week-pill-btn ${idx === activeWeekIdx ? 'active' : ''}`}
                onClick={() => goToWeek(idx)}
              >
                W{w.week_number}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="week-arrow-btn"
            disabled={activeWeekIdx >= program.weeks.length - 1}
            onClick={() => goToWeek(activeWeekIdx + 1)}
            aria-label="Next week"
          >
            <ChevronRight size={18} />
          </button>
        </div>

        <div className="week-nav-right">
          <button
            type="button"
            className="secondary-btn compact-btn"
            onClick={handleDuplicateNextWeek}
          >
            <Copy size={13} /> + Week {program.weeks.length + 1}
          </button>
        </div>
      </section>

      {/* Native iOS Horizontal Scroll-Snap Swipe Viewport */}
      <div
        ref={carouselRef}
        className="week-carousel-viewport"
        onScroll={handleCarouselScroll}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
      >
        {program.weeks.map((week, wIdx) => {
          const summaryRows = computeWeeklySbdSummary(week, program.profile);

          return (
            <div key={week.week_number} className="week-slide">
              {/* Week Header & Collapsible SBD Summary */}
              <div className="week-banner-card">
                <div className="week-banner-top">
                  <input
                    className="week-title-input"
                    value={week.title}
                    onChange={(e) => updateWeek(wIdx, (w) => ({ ...w, title: e.target.value }))}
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
                  placeholder="Weekly block focus, bodyweight, or cues..."
                  value={week.general_notes}
                  onChange={(e) =>
                    updateWeek(wIdx, (w) => ({ ...w, general_notes: e.target.value }))
                  }
                />

                {showSummary && (
                  <div className="sbd-summary-cards-grid">
                    {summaryRows.map((row) => (
                      <div key={row.label} className="sbd-bucket-card">
                        <div className="bucket-top">
                          <span className="bucket-name">{row.label}</span>
                          <span className="bucket-e1rm">
                            {row.topE1rm !== null
                              ? `e1RM ${row.topE1rm.toFixed(1)}`
                              : '—'}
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

              {/* Session Days for this Week */}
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
                              updateWeek(wIdx, (w) => ({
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
                          onClick={() => handleDeleteDay(wIdx, day.id)}
                          title="Delete training day"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>

                      {/* Zero-Horizontal-Scroll Mobile Exercise Cards (keeps Week Swipe clean!) */}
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

                          const prevHint = findPrevWeekHint(wIdx, dIdx, ex.name, occ);

                          const accentClass = getCategoryAccentClass(ex.category);

                          return (
                            <div key={ex.id} className={`ex-mobile-card ${accentClass}`}>
                              <div className="ex-card-top">
                                <input
                                  className="ex-name-input"
                                  value={ex.name}
                                  onChange={(e) =>
                                    updateExerciseField(wIdx, day.id, ex.id, {
                                      name: e.target.value,
                                    })
                                  }
                                />
                                <button
                                  type="button"
                                  className="row-del-btn"
                                  onClick={() => deleteExercise(wIdx, day.id, ex.id)}
                                  aria-label="Remove exercise"
                                >
                                  ×
                                </button>
                              </div>

                              <div className="ex-meta-line">
                                <select
                                  className={`cat-select ${accentClass}`}
                                  value={ex.category}
                                  onChange={(e) =>
                                    updateExerciseField(wIdx, day.id, ex.id, {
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
                                <input
                                  className="ex-note-inline"
                                  placeholder="Add cue / note..."
                                  value={ex.coach_notes}
                                  onChange={(e) =>
                                    updateExerciseField(wIdx, day.id, ex.id, {
                                      coach_notes: e.target.value,
                                    })
                                  }
                                />
                                {prevHint && <span className="prev-wk-pill">{prevHint}</span>}
                              </div>

                              {/* Prescription Row: Sets · Rep Range · Intensity · Target */}
                              <div className="ex-grid-row four-col">
                                <label className="field-cell">
                                  <span>SETS</span>
                                  <input
                                    type="number"
                                    inputMode="numeric"
                                    min={1}
                                    value={ex.sets}
                                    onChange={(e) =>
                                      updateExerciseField(wIdx, day.id, ex.id, {
                                        sets: Math.max(0, parseInt(e.target.value, 10) || 0),
                                      })
                                    }
                                  />
                                </label>

                                <label className="field-cell">
                                  <span>REPS / RANGE</span>
                                  <input
                                    type="text"
                                    placeholder="5-8"
                                    value={ex.rep_scheme}
                                    onChange={(e) =>
                                      updateExerciseField(wIdx, day.id, ex.id, {
                                        rep_scheme: e.target.value,
                                      })
                                    }
                                  />
                                </label>

                                <label className="field-cell">
                                  <span>TARGET RPE/%</span>
                                  <input
                                    type="text"
                                    placeholder="RPE 7"
                                    value={ex.intensity}
                                    onChange={(e) =>
                                      updateExerciseField(wIdx, day.id, ex.id, {
                                        intensity: e.target.value,
                                      })
                                    }
                                  />
                                </label>

                                <label className="field-cell">
                                  <span>TARGET {program.profile.unit.toUpperCase()}</span>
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
                                      updateExerciseField(wIdx, day.id, ex.id, {
                                        target_load:
                                          e.target.value === ''
                                            ? null
                                            : parseFloat(e.target.value),
                                      })
                                    }
                                  />
                                </label>
                              </div>

                              {/* Athlete Logged Row (Hevy Electric Blue inputs + Live RTS stats) */}
                              <div className="ex-grid-row three-col logged-strip">
                                <label className="field-cell blue">
                                  <span>ACTUAL {program.profile.unit.toUpperCase()}</span>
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
                                      updateExerciseField(wIdx, day.id, ex.id, {
                                        actual_load:
                                          e.target.value === ''
                                            ? null
                                            : parseFloat(e.target.value),
                                      })
                                    }
                                  />
                                </label>

                                <label className="field-cell blue">
                                  <span>REPS DONE</span>
                                  <input
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    placeholder={String(metrics.effectiveReps || '')}
                                    value={ex.actual_reps ?? ''}
                                    onChange={(e) =>
                                      updateExerciseField(wIdx, day.id, ex.id, {
                                        actual_reps:
                                          e.target.value === ''
                                            ? null
                                            : parseInt(e.target.value, 10),
                                      })
                                    }
                                  />
                                </label>

                                <label className="field-cell blue">
                                  <span>ACTUAL RPE</span>
                                  <input
                                    type="number"
                                    inputMode="decimal"
                                    step="0.5"
                                    min={4}
                                    max={10}
                                    placeholder="—"
                                    value={ex.rpe ?? ''}
                                    onChange={(e) =>
                                      updateExerciseField(wIdx, day.id, ex.id, {
                                        rpe:
                                          e.target.value === ''
                                            ? null
                                            : parseFloat(e.target.value),
                                      })
                                    }
                                  />
                                </label>
                              </div>

                              {(metrics.e1rm !== null || metrics.volume !== null) && (
                                <div className="ex-metrics-bar">
                                  {metrics.e1rm !== null && (
                                    <span className="metric-chip highlight">
                                      e1RM {metrics.e1rm.toFixed(1)} {program.profile.unit}
                                    </span>
                                  )}
                                  {metrics.pct1rm !== null && (
                                    <span className="metric-chip">
                                      {(metrics.pct1rm * 100).toFixed(1)}% 1RM
                                    </span>
                                  )}
                                  {metrics.volume !== null && (
                                    <span className="metric-chip">
                                      Vol {metrics.volume} {program.profile.unit}
                                    </span>
                                  )}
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
                                  <span className="dp-meta">
                                    {grpMeta?.shortLabel} · {p.defaultSets}×{p.defaultReps}
                                  </span>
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
                              placeholder="Rep range (e.g. 5-8)"
                              value={draftRepScheme}
                              onChange={(e) => setDraftRepScheme(e.target.value)}
                            />
                            <input
                              className="builder-input"
                              placeholder="Intensity (RPE 7 / -10%)"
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
                              placeholder="Coach notes / cue (optional)"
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
                              onClick={() => handleConfirmAddExercise(wIdx, day.id)}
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
                              updateWeek(wIdx, (w) => ({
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

                <button type="button" className="add-day-tile" onClick={() => handleAddDay(wIdx)}>
                  <Plus size={18} /> Add Training Day to Week {week.week_number}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
