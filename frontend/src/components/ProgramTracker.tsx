import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Cloud,
  CloudDownload,
  CloudUpload,
  Loader2,
  Plus,
  Search,
  Smartphone,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { fetchProgramTracker, saveProgramTracker, writeLocalProgram } from '../api';
import type {
  ExerciseCategory,
  ExerciseEntry,
  ProgramData,
  SheetSyncConfig,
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
  enqueueSheetCellUpdate,
  flushPendingSheetUpdates,
  getPendingSheetUpdates,
  getSheetSyncConfig,
  pullProgramFromGoogleSheet,
  pushAllLoggedRowsToGoogleSheet,
  saveSheetSyncConfig,
} from '../utils/googleSheetsSync';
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

// RPE 4.0 to 10.0 in 0.5 increments
const RPE_VALUES: number[] = [
  4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10,
];

const TARGET_RPE_OPTIONS: { value: string; label: string }[] = RPE_VALUES.map((v) => ({
  value: `RPE ${v}`,
  label: `@${v}`,
}));

const ALL_STANDARD_INTENSITIES = new Set([
  '',
  ...TARGET_RPE_OPTIONS.map((o) => o.value),
]);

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
  const [dragOffsetX, setDragOffsetX] = useState(0);

  const [saveBadge, setSaveBadge] = useState<'device' | 'synced' | 'saving'>('device');
  const [showSummary, setShowSummary] = useState(false);
  const [expandedMetricsMap, setExpandedMetricsMap] = useState<Record<string, boolean>>({});
  const [collapsedDaysMap, setCollapsedDaysMap] = useState<Record<string, boolean>>({});
  const [collapsedLiftsMap, setCollapsedLiftsMap] = useState<Record<string, boolean>>({});

  // Google Sheets 2-Way Sync state
  const [sheetCfg, setSheetCfg] = useState<SheetSyncConfig>(() => getSheetSyncConfig());
  const [pendingCount, setPendingCount] = useState<number>(() => getPendingSheetUpdates().length);
  const [sheetSyncBusy, setSheetSyncBusy] = useState<'idle' | 'pulling' | 'pushing'>('idle');
  const [sheetStatusMsg, setSheetStatusMsg] = useState<{ text: string; isError?: boolean } | null>(
    null
  );
  const [floatingToast, setFloatingToast] = useState<{ text: string; isError?: boolean } | null>(
    null
  );
  const sheetFlushTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showFloatingToast = (text: string, isError = false) => {
    setFloatingToast({ text, isError });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setFloatingToast(null), 3200);
  };

  // Add-Exercise iOS Bottom Sheet state
  const [addingExerciseDayId, setAddingExerciseDayId] = useState<string | null>(null);
  const [presetFilter, setPresetFilter] = useState<'all' | PresetGroupKey>('all');
  const [draftName, setDraftName] = useState('');
  const [draftCategory, setDraftCategory] = useState<ExerciseCategory>('accessory');
  const [draftSets, setDraftSets] = useState(3);
  const [draftRepScheme, setDraftRepScheme] = useState('');
  const [draftIntensity, setDraftIntensity] = useState('');
  const [draftTargetLoad, setDraftTargetLoad] = useState('');
  const [draftNotes, setDraftNotes] = useState('');

  const weekSliderRef = useRef<HTMLDivElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const gestureRef = useRef<{
    startX: number;
    startY: number;
    lockedAxis: 'none' | 'x' | 'y';
    active: boolean;
  }>({
    startX: 0,
    startY: 0,
    lockedAxis: 'none',
    active: false,
  });

  useEffect(() => {
    fetchProgramTracker().then(({ program: loaded, syncedWithServer }) => {
      setProgram(loaded);
      setActiveWeekIdx(0);
      setSaveBadge(syncedWithServer ? 'synced' : 'device');
    });

    const cfg = getSheetSyncConfig();
    const pending = getPendingSheetUpdates();
    setSheetCfg(cfg);
    setPendingCount(pending.length);

    // Auto-pull latest sheet on app open when Auto-Sync is ON and no local edits are queued
    if (cfg.webAppUrl && cfg.autoSyncEnabled && pending.length === 0) {
      setSheetSyncBusy('pulling');
      pullProgramFromGoogleSheet(cfg)
        .then(({ program: pulled }) => {
          writeLocalProgram(pulled);
          setProgram(pulled);
          setSheetCfg(getSheetSyncConfig());
          setSheetStatusMsg({ text: `Synced from Sheet ✓` });
        })
        .catch(() => {
          // Stay silently on offline local data if no signal in the gym
        })
        .finally(() => setSheetSyncBusy('idle'));
    } else if (cfg.webAppUrl && cfg.autoSyncEnabled && pending.length > 0) {
      // Flush any offline edits queued from previous session
      flushPendingSheetUpdates()
        .then(({ writtenCells }) => {
          setPendingCount(0);
          if (writtenCells > 0) {
            setSheetStatusMsg({ text: `Pushed ${writtenCells} queued cells ✓` });
          }
        })
        .catch(() => {
          // Keep queued for next online window
        });
    }
  }, [reloadKey]);

  // Also auto-pull when returning to the iOS app from background (if no pending local edits)
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const cfg = getSheetSyncConfig();
      if (!cfg.webAppUrl || !cfg.autoSyncEnabled) return;
      if (getPendingSheetUpdates().length > 0) {
        flushPendingSheetUpdates()
          .then(({ writtenCells }) => {
            setPendingCount(0);
            if (writtenCells > 0) {
              setSheetStatusMsg({ text: `Synced ${writtenCells} queued cells ✓` });
            }
          })
          .catch(() => {});
        return;
      }
      pullProgramFromGoogleSheet(cfg)
        .then(({ program: pulled }) => {
          writeLocalProgram(pulled);
          setProgram(pulled);
          setSheetCfg(getSheetSyncConfig());
        })
        .catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // Auto-slide the 4-pill week strip so activeWeekIdx starts the 4-slot window (e.g. W6 -> W6,W7,W8,W9)
  useEffect(() => {
    const strip = weekSliderRef.current;
    if (!strip || !program) return;
    const total = program.weeks.length;
    if (total <= 4) {
      strip.scrollTo({ left: 0, behavior: 'smooth' });
      return;
    }
    const maxStart = Math.max(0, total - 4);
    const startIdx = Math.min(activeWeekIdx, maxStart);
    const pillEl = strip.children[startIdx] as HTMLElement | undefined;
    if (pillEl) {
      strip.scrollTo({ left: pillEl.offsetLeft, behavior: 'smooth' });
    }
  }, [activeWeekIdx, program?.weeks.length]);

  // Lock body scroll when Add Exercise bottom sheet is open
  useEffect(() => {
    if (addingExerciseDayId) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [addingExerciseDayId]);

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
    setDragOffsetX(0);
    if (clamped === activeWeekIdx) return;
    setSlideDir(clamped > activeWeekIdx ? 'left' : 'right');
    setActiveWeekIdx(clamped);
  };

  // Interactive finger-following horizontal swipe on the week stage
  const onStageTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (addingExerciseDayId) return;
    const tag = (e.target as HTMLElement).tagName;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;
    const t = e.touches[0];
    if (!t) return;
    gestureRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      lockedAxis: 'none',
      active: true,
    };
  };

  const onStageTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g.active || !program) return;
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - g.startX;
    const dy = t.clientY - g.startY;

    if (g.lockedAxis === 'none') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      g.lockedAxis = Math.abs(dx) > Math.abs(dy) * 1.25 ? 'x' : 'y';
    }

    if (g.lockedAxis === 'x') {
      const atStart = activeWeekIdx === 0 && dx > 0;
      const atEnd = activeWeekIdx >= program.weeks.length - 1 && dx < 0;
      const damped = atStart || atEnd ? dx * 0.18 : dx * 0.55;
      setDragOffsetX(Math.max(-140, Math.min(140, damped)));
    }
  };

  const onStageTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g.active) return;
    g.active = false;
    const t = e.changedTouches[0];
    setDragOffsetX(0);
    if (!t || g.lockedAxis !== 'x') return;

    const dx = t.clientX - g.startX;
    if (dx < -52) {
      goToWeek(activeWeekIdx + 1); // Slide left -> Week X + 1
    } else if (dx > 52) {
      goToWeek(activeWeekIdx - 1); // Slide right -> Week X - 1
    }
  };

  if (!program || !program.weeks.length) {
    return <div className="tracker-loading">Loading Training Block...</div>;
  }

  const totalWeeks = program.weeks.length;
  const safeWeekIdx = Math.min(activeWeekIdx, totalWeeks - 1);
  const week = program.weeks[safeWeekIdx];
  const sbdTotal =
    (program.profile.squat_1rm || 0) +
    (program.profile.bench_1rm || 0) +
    (program.profile.deadlift_1rm || 0);

  const meetCountdown = weeksUntilMeet(program.profile.competition_date);
  const summaryRows = computeWeeklySbdSummary(week, program.profile);

  const allDaysCollapsed =
    week.days.length > 0 && week.days.every((d) => Boolean(collapsedDaysMap[d.id]));

  const toggleAllDaysInWeek = () => {
    const nextCollapsed = !allDaysCollapsed;
    setCollapsedDaysMap((prev) => {
      const copy = { ...prev };
      week.days.forEach((d) => {
        copy[d.id] = nextCollapsed;
      });
      return copy;
    });
  };

  const toggleDayCollapsed = (dayId: string) => {
    setCollapsedDaysMap((prev) => ({ ...prev, [dayId]: !prev[dayId] }));
  };

  const toggleLiftCollapsed = (exId: string) => {
    setCollapsedLiftsMap((prev) => ({ ...prev, [exId]: !prev[exId] }));
  };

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

  const openAddExerciseSheet = (dayId: string) => {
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

  const quickAddPresetImmediately = (
    weekIdx: number,
    dayId: string,
    preset: DistinctExercisePreset
  ) => {
    const newEntry: ExerciseEntry = {
      id: makeId('ex'),
      name: preset.name,
      category: preset.category,
      coach_notes: '',
      sets: 3,
      rep_scheme: '5',
      intensity: '',
      target_load: null,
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

  const runSheetFlush = async () => {
    const cfg = getSheetSyncConfig();
    if (!cfg.webAppUrl) return;
    if (getPendingSheetUpdates().length === 0) return;
    setSheetSyncBusy('pushing');
    setSheetStatusMsg(null);
    try {
      const { writtenCells } = await flushPendingSheetUpdates();
      setPendingCount(0);
      setSheetCfg(getSheetSyncConfig());
      if (writtenCells > 0) {
        const msg = `Synced ${writtenCells} cell${writtenCells === 1 ? '' : 's'} to Sheet ✓`;
        setSheetStatusMsg({ text: msg });
        showFloatingToast(msg, false);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Offline — queued for Sheet sync';
      setSheetStatusMsg({ text: msg, isError: true });
      showFloatingToast(msg, true);
    } finally {
      setSheetSyncBusy('idle');
    }
  };

  const flushImmediatelyIfAutoSync = () => {
    const cfg = getSheetSyncConfig();
    if (!cfg.webAppUrl || !cfg.autoSyncEnabled) return;
    if (sheetFlushTimerRef.current) {
      window.clearTimeout(sheetFlushTimerRef.current);
      sheetFlushTimerRef.current = null;
    }
    if (getPendingSheetUpdates().length > 0) {
      runSheetFlush();
    }
  };

  const handleToggleAutoSync = () => {
    const next = saveSheetSyncConfig({
      ...sheetCfg,
      autoSyncEnabled: !sheetCfg.autoSyncEnabled,
    });
    setSheetCfg(next);
    if (next.autoSyncEnabled && next.webAppUrl && getPendingSheetUpdates().length > 0) {
      runSheetFlush();
    }
  };

  const handleManualPullSheet = async () => {
    if (!sheetCfg.webAppUrl) return;
    setSheetSyncBusy('pulling');
    setSheetStatusMsg(null);
    try {
      const { program: pulled } = await pullProgramFromGoogleSheet(sheetCfg);
      writeLocalProgram(pulled);
      setProgram(pulled);
      setSheetCfg(getSheetSyncConfig());
      setSheetStatusMsg({ text: `Pulled ${pulled.weeks.length} weeks from Sheet ✓` });
    } catch (err) {
      setSheetStatusMsg({
        text: err instanceof Error ? err.message : 'Pull failed',
        isError: true,
      });
    } finally {
      setSheetSyncBusy('idle');
    }
  };

  const handleManualPushSheet = async () => {
    if (!sheetCfg.webAppUrl || !program) return;
    setSheetSyncBusy('pushing');
    setSheetStatusMsg(null);
    try {
      const pending = getPendingSheetUpdates();
      const { writtenCells } = pending.length
        ? await flushPendingSheetUpdates()
        : await pushAllLoggedRowsToGoogleSheet(program);
      setPendingCount(0);
      setSheetCfg(getSheetSyncConfig());
      setSheetStatusMsg({
        text:
          writtenCells > 0
            ? `Pushed ${writtenCells} cell${writtenCells === 1 ? '' : 's'} to Sheet ✓`
            : 'No Sheet-linked cells to push (Pull first)',
      });
    } catch (err) {
      setSheetStatusMsg({
        text: err instanceof Error ? err.message : 'Push failed',
        isError: true,
      });
    } finally {
      setSheetSyncBusy('idle');
    }
  };

  const updateExerciseField = (
    weekIdx: number,
    dayId: string,
    exId: string,
    patch: Partial<ExerciseEntry>
  ) => {
    const isLogField = 'actual_load' in patch || 'rpe' in patch;
    let updatedRefEntry: ExerciseEntry | null = null;

    updateWeek(weekIdx, (w) => ({
      ...w,
      days: w.days.map((d) =>
        d.id === dayId
          ? {
              ...d,
              exercises: d.exercises.map((ex) => {
                if (ex.id !== exId) return ex;
                const merged = { ...ex, ...patch };
                if (isLogField && merged.sheet_ref) {
                  updatedRefEntry = merged;
                }
                return merged;
              }),
            }
          : d
      ),
    }));

    // Log-Only Writeback: enqueue ONLY ACTUAL LOAD & LS RPE for Google Sheets
    if (isLogField && sheetCfg.webAppUrl && !updatedRefEntry) {
      const msg = 'Row not linked — tap Pull ↓ once to link with Sheet';
      setSheetStatusMsg({ text: msg, isError: true });
      showFloatingToast(msg, true);
    } else if (updatedRefEntry && (updatedRefEntry as ExerciseEntry).sheet_ref) {
      const entry = updatedRefEntry as ExerciseEntry;
      const q = enqueueSheetCellUpdate(entry.sheet_ref!, entry.actual_load, entry.rpe);
      setPendingCount(q.length);

      const cfg = getSheetSyncConfig();
      if (cfg.webAppUrl && cfg.autoSyncEnabled) {
        if (sheetFlushTimerRef.current) {
          window.clearTimeout(sheetFlushTimerRef.current);
        }
        sheetFlushTimerRef.current = window.setTimeout(() => {
          runSheetFlush();
        }, 650);
      }
    }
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

  const findPrevWeekData = (
    weekIdx: number,
    dayIndex: number,
    exerciseName: string,
    occIndex: number
  ): { hint: string | null; e1rm: number | null } => {
    if (weekIdx <= 0) return { hint: null, e1rm: null };
    const prevWeek = program.weeks[weekIdx - 1];
    const prevDay = prevWeek?.days[dayIndex];
    if (!prevDay) return { hint: null, e1rm: null };
    const matches = prevDay.exercises.filter((e) => e.name === exerciseName);
    const prevEx = matches[occIndex];
    if (!prevEx || prevEx.actual_load === null) return { hint: null, e1rm: null };

    const prevMetrics = computeExerciseMetrics(prevEx, null, program.profile);
    const rpeStr = prevEx.rpe !== null ? ` @${prevEx.rpe}` : '';
    return {
      hint: `W${prevWeek.week_number}: ${prevEx.actual_load}${program.profile.unit} ×${prevEx.rep_scheme}${rpeStr}`,
      e1rm: prevMetrics.e1rm,
    };
  };

  const unitUpper = program.profile.unit.toUpperCase();
  const targetSheetDay = addingExerciseDayId
    ? week.days.find((d) => d.id === addingExerciseDayId) || null
    : null;

  const filteredPresets = DISTINCT_EXERCISE_PRESETS.filter((p) => {
    const groupOk = presetFilter === 'all' || p.group === presetFilter;
    const query = draftName.trim().toLowerCase();
    // If draftName exactly matches a selected preset, keep full list visible so user can still browse
    const exactPresetMatch = DISTINCT_EXERCISE_PRESETS.some(
      (item) => item.name.toLowerCase() === query
    );
    const searchOk = !query || exactPresetMatch || p.name.toLowerCase().includes(query);
    return groupOk && searchOk;
  });

  return (
    <div className="tracker-root">
      {/* Google Sheet 2-Way Live Sync Bar (visible once linked in iOS App tab) */}
      {sheetCfg.webAppUrl && (
        <section className="sheet-sync-bar">
          <div className="sheet-sync-left">
            <button
              type="button"
              role="switch"
              aria-checked={sheetCfg.autoSyncEnabled}
              className={`ios-toggle ${sheetCfg.autoSyncEnabled ? 'on' : ''}`}
              onClick={handleToggleAutoSync}
              title="Toggle automatic Google Sheet sync"
            >
              <span className="ios-toggle-knob" />
            </button>

            <div className="sheet-sync-label-col">
              <span className="sheet-sync-title">
                <Cloud size={14} /> Sheet Auto-Sync {sheetCfg.autoSyncEnabled ? 'ON' : 'OFF'}
              </span>
              <span
                className={`sheet-sync-sub ${
                  sheetStatusMsg?.isError ? 'err' : sheetStatusMsg ? 'ok' : ''
                }`}
              >
                {sheetSyncBusy === 'pulling'
                  ? 'Pulling latest sheet...'
                  : sheetSyncBusy === 'pushing'
                    ? 'Writing ACTUAL LOAD & LS RPE...'
                    : sheetStatusMsg
                      ? sheetStatusMsg.text
                      : pendingCount > 0
                        ? `${pendingCount} lift${pendingCount === 1 ? '' : 's'} queued to push`
                        : 'Log-only sync (formulas protected)'}
              </span>
            </div>
          </div>

          <div className="sheet-sync-actions">
            <button
              type="button"
              className="sync-mini-btn"
              onClick={handleManualPullSheet}
              disabled={sheetSyncBusy !== 'idle'}
              title="Pull latest programming from Google Sheet"
            >
              {sheetSyncBusy === 'pulling' ? (
                <Loader2 size={14} className="spin" />
              ) : (
                <CloudDownload size={14} />
              )}
              Pull
            </button>

            <button
              type="button"
              className={`sync-mini-btn ${pendingCount > 0 ? 'accent' : ''}`}
              onClick={handleManualPushSheet}
              disabled={sheetSyncBusy !== 'idle'}
              title="Push logged ACTUAL LOAD & LS RPE to Google Sheet"
            >
              {sheetSyncBusy === 'pushing' ? (
                <Loader2 size={14} className="spin" />
              ) : (
                <CloudUpload size={14} />
              )}
              Push{pendingCount > 0 ? ` (${pendingCount})` : ''}
            </button>
          </div>
        </section>
      )}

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

      {/* Slidable 4-Week Viewport Bar (Touch-slidable strip capped strictly at 4 visible slots!) */}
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
          ref={weekSliderRef}
          className={`week-slider-track ${totalWeeks < 4 ? 'few-weeks' : ''}`}
        >
          {program.weeks.map((w, idx) => {
            const isActive = idx === safeWeekIdx;
            return (
              <button
                key={w.week_number}
                type="button"
                className={`week-slot-pill slidable-pill ${isActive ? 'active' : ''}`}
                onClick={() => goToWeek(idx)}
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

      {/* Touch-Slidable Single Active Week Stage */}
      <div
        key={week.week_number}
        className={`active-week-stage ${
          dragOffsetX === 0
            ? slideDir === 'left'
              ? 'anim-slide-left'
              : slideDir === 'right'
                ? 'anim-slide-right'
                : ''
            : ''
        }`}
        style={
          dragOffsetX !== 0
            ? { transform: `translate3d(${dragOffsetX}px, 0, 0)` }
            : undefined
        }
        onTouchStart={onStageTouchStart}
        onTouchMove={onStageTouchMove}
        onTouchEnd={onStageTouchEnd}
      >
        {/* Week Title Banner, Collapse-All Days Toggle & SBD Summary */}
        <div className="week-banner-card">
          <div className="week-banner-top">
            <input
              className="week-title-input"
              value={week.title}
              onChange={(e) => updateWeek(safeWeekIdx, (w) => ({ ...w, title: e.target.value }))}
            />
            <div className="week-banner-actions">
              {week.days.length > 0 && (
                <button
                  type="button"
                  className="summary-toggle-btn subtle"
                  onClick={toggleAllDaysInWeek}
                >
                  {allDaysCollapsed ? (
                    <>
                      <ChevronsUpDown size={14} /> Expand Days
                    </>
                  ) : (
                    <>
                      <ChevronsDownUp size={14} /> Collapse Days
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                className="summary-toggle-btn"
                onClick={() => setShowSummary((s) => !s)}
              >
                SBD Summary
                {showSummary ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>
            </div>
          </div>

          <input
            className="week-notes-input"
            placeholder="Weekly focus or bodyweight..."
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

        {/* Collapsible Session Days Stack */}
        <div className="days-stack">
          {week.days.map((day, dIdx) => {
            let prevLiftName = '';
            let prevLiftLoad: number | null = null;
            const nameOccurrence: Record<string, number> = {};
            const isDayCollapsed = Boolean(collapsedDaysMap[day.id]);
            const loggedCount = day.exercises.filter((e) => e.actual_load !== null).length;

            return (
              <div
                key={day.id}
                className={`day-session-card ${isDayCollapsed ? 'is-collapsed' : ''}`}
              >
                <div className="day-card-header">
                  <button
                    type="button"
                    className="day-collapse-trigger"
                    onClick={() => toggleDayCollapsed(day.id)}
                    aria-expanded={!isDayCollapsed}
                    title={isDayCollapsed ? 'Expand day' : 'Collapse day'}
                  >
                    <span className="day-pill">{day.day_label}</span>
                    {isDayCollapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                  </button>

                  {isDayCollapsed ? (
                    <button
                      type="button"
                      className="collapsed-day-summary-btn"
                      onClick={() => toggleDayCollapsed(day.id)}
                    >
                      <span className="collapsed-split-title">{day.split_name}</span>
                      <span className="collapsed-lifts-count">
                        {loggedCount}/{day.exercises.length} lifts
                      </span>
                    </button>
                  ) : (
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
                  )}

                  <button
                    type="button"
                    className="icon-danger-btn"
                    onClick={() => handleDeleteDay(safeWeekIdx, day.id)}
                    title="Delete training day"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>

                {!isDayCollapsed && (
                  <>
                    <div className="exercise-cards-list">
                      {day.exercises.map((ex) => {
                        const occ = nameOccurrence[ex.name] || 0;
                        nameOccurrence[ex.name] = occ + 1;

                        const { hint: prevHint, e1rm: prevE1rm } = findPrevWeekData(
                          safeWeekIdx,
                          dIdx,
                          ex.name,
                          occ
                        );
                        const refLoad = ex.name === prevLiftName ? prevLiftLoad : null;
                        const metrics = computeExerciseMetrics(
                          ex,
                          refLoad,
                          program.profile,
                          prevE1rm
                        );

                        if (ex.actual_load !== null || metrics.suggestedLoad !== null) {
                          prevLiftName = ex.name;
                          prevLiftLoad = ex.actual_load ?? metrics.suggestedLoad;
                        }

                        const accentClass = getCategoryAccentClass(ex.category);
                        const isMetricsOpen = Boolean(expandedMetricsMap[ex.id]);
                        const isLiftCollapsed = Boolean(collapsedLiftsMap[ex.id]);
                        const hasCustomIntensity =
                          ex.intensity && !ALL_STANDARD_INTENSITIES.has(ex.intensity);

                        const summaryParts: string[] = [`${ex.sets}×${ex.rep_scheme}`];
                        if (ex.actual_load !== null) {
                          summaryParts.push(`${ex.actual_load}${program.profile.unit}`);
                        } else if (ex.target_load !== null) {
                          summaryParts.push(`${ex.target_load}${program.profile.unit}`);
                        }
                        if (ex.rpe !== null) {
                          summaryParts.push(`@${ex.rpe}`);
                        }

                        return (
                          <div
                            key={ex.id}
                            className={`ex-spacious-card ${accentClass} ${
                              isLiftCollapsed ? 'is-collapsed' : ''
                            }`}
                          >
                            {/* Row 1: Collapse Toggle + [Name of lift] + Remove */}
                            <div className="ex-row-title">
                              <button
                                type="button"
                                className="lift-collapse-btn"
                                onClick={() => toggleLiftCollapsed(ex.id)}
                                aria-expanded={!isLiftCollapsed}
                                title={isLiftCollapsed ? 'Expand lift' : 'Collapse lift'}
                              >
                                {isLiftCollapsed ? (
                                  <ChevronRight size={16} />
                                ) : (
                                  <ChevronDown size={16} />
                                )}
                              </button>

                              {isLiftCollapsed ? (
                                <button
                                  type="button"
                                  className="collapsed-lift-summary-btn"
                                  onClick={() => toggleLiftCollapsed(ex.id)}
                                >
                                  <span className="collapsed-lift-name">
                                    {ex.name || 'Untitled Lift'}
                                  </span>
                                  <span className="collapsed-lift-meta">
                                    {summaryParts.join(' · ')}
                                  </span>
                                </button>
                              ) : (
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
                              )}

                              <button
                                type="button"
                                className="row-del-btn"
                                onClick={() => deleteExercise(safeWeekIdx, day.id, ex.id)}
                                aria-label="Remove exercise"
                              >
                                ×
                              </button>
                            </div>

                            {!isLiftCollapsed && (
                              <>
                            {/* Row 2: [Type of lift] + Last Week badge */}
                            <div className="ex-row-type">
                              <div className="select-pill-wrap">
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
                                <ChevronDown size={13} className="pill-chevron" />
                              </div>
                              {prevHint && <span className="prev-wk-pill">{prevHint}</span>}
                            </div>

                            {/* Row 3: [Cue / description additional field] */}
                            <input
                              className="ex-cue-field"
                              placeholder="Add cue or note..."
                              value={ex.coach_notes}
                              onChange={(e) =>
                                updateExerciseField(safeWeekIdx, day.id, ex.id, {
                                  coach_notes: e.target.value,
                                })
                              }
                            />

                            {/* Row 4: [Sets] [Reps] [RPE %] (Dropdown 4-10 + % drops!) */}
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

                              <label className="spacious-box select-box">
                                <span className="box-lbl">RPE</span>
                                <div className="custom-select-row">
                                  <select
                                    className="box-select"
                                    value={ex.intensity}
                                    onChange={(e) =>
                                      updateExerciseField(safeWeekIdx, day.id, ex.id, {
                                        intensity: e.target.value,
                                      })
                                    }
                                  >
                                    <option value="">—</option>
                                    {hasCustomIntensity && (
                                      <option value={ex.intensity}>{ex.intensity}</option>
                                    )}
                                    {TARGET_RPE_OPTIONS.map((opt) => (
                                      <option key={opt.value} value={opt.value}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </select>
                                  <ChevronDown size={14} className="select-chevron" />
                                </div>
                              </label>
                            </div>

                            {/* Row 5: [Target Load] [Actual Load] */}
                            <div className="spacious-grid cols-2">
                              <label className="spacious-box">
                                <span className="box-lbl">TARGET ({unitUpper})</span>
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
                                        e.target.value === ''
                                          ? null
                                          : parseFloat(e.target.value),
                                    })
                                  }
                                />
                              </label>

                              <label className="spacious-box logged-blue">
                                <span className="box-lbl">ACTUAL ({unitUpper})</span>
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
                                  onBlur={flushImmediatelyIfAutoSync}
                                  onChange={(e) =>
                                    updateExerciseField(safeWeekIdx, day.id, ex.id, {
                                      actual_load:
                                        e.target.value === ''
                                          ? null
                                          : parseFloat(e.target.value),
                                    })
                                  }
                                />
                              </label>
                            </div>

                            {/* Row 6: Full-width [LS RPE] Dropdown (4 – 10) */}
                            <label className="spacious-box logged-blue select-box">
                              <span className="box-lbl">LAST SET RPE (4 – 10)</span>
                              <div className="custom-select-row">
                                <select
                                  className="box-select"
                                  value={ex.rpe !== null ? String(ex.rpe) : ''}
                                  onChange={(e) =>
                                    updateExerciseField(safeWeekIdx, day.id, ex.id, {
                                      rpe:
                                        e.target.value === ''
                                          ? null
                                          : parseFloat(e.target.value),
                                    })
                                  }
                                >
                                  <option value="">—</option>
                                  {RPE_VALUES.map((val) => (
                                    <option key={val} value={String(val)}>
                                      RPE {val}
                                    </option>
                                  ))}
                                </select>
                                <ChevronDown size={15} className="select-chevron" />
                              </div>
                            </label>

                            {/* Full-Width Footer Bar for Hidable Stats (below LS RPE!) */}
                            <button
                              type="button"
                              className={`stats-footer-bar ${isMetricsOpen ? 'open' : ''}`}
                              onClick={() => toggleMetrics(ex.id)}
                            >
                              <span>
                                {isMetricsOpen
                                  ? 'Hide Lift Stats'
                                  : 'Show Lift Stats (Vol · e1RM · %1RM)'}
                              </span>
                              {isMetricsOpen ? (
                                <ChevronUp size={15} />
                              ) : (
                                <ChevronDown size={15} />
                              )}
                            </button>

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
                                      ? `${metrics.e1rm} ${program.profile.unit}`
                                      : '—'}
                                  </strong>
                                </div>

                                <div className="metric-stat-box">
                                  <span className="stat-lbl">%1RM ESTIMATED</span>
                                  <strong className="stat-val">
                                    {metrics.pct1rmEstimated !== null
                                      ? `${metrics.pct1rmEstimated.toFixed(3)} (${(metrics.pct1rmEstimated * 100).toFixed(1)}%)`
                                      : '—'}
                                  </strong>
                                </div>

                                <div className="metric-stat-box">
                                  <span className="stat-lbl">%1RM (TARGET)</span>
                                  <strong className="stat-val">
                                    {metrics.pct1rm !== null
                                      ? `${metrics.pct1rm.toFixed(3)} (${(metrics.pct1rm * 100).toFixed(1)}%)`
                                      : '—'}
                                  </strong>
                                </div>
                              </div>
                            )}
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="day-card-footer-stack">
                      <button
                        type="button"
                        className="add-ex-full-btn"
                        onClick={() => openAddExerciseSheet(day.id)}
                      >
                        <Plus size={16} /> Add Exercise
                      </button>

                      <input
                        className="day-reflection-input"
                        placeholder="Session reflection..."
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
                  </>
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

      {/* Floating Sync Toast above Bottom Dock so iPhone users see live writeback feedback */}
      {floatingToast && (
        <div
          className={`floating-sync-toast ${floatingToast.isError ? 'err' : 'ok'}`}
          role="status"
        >
          {floatingToast.text}
        </div>
      )}

      {/* Revised iOS Bottom Sheet Modal for Adding Exercises (Zero Overflow, Clean Labels) */}
      {targetSheetDay && (
        <div
          className="ios-sheet-backdrop"
          onClick={() => setAddingExerciseDayId(null)}
        >
          <div
            className="ios-sheet-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-grab-handle" />

            <div className="sheet-header">
              <div>
                <h3>Add Exercise</h3>
                <p>
                  {targetSheetDay.day_label} · {targetSheetDay.split_name}
                </p>
              </div>
              <button
                type="button"
                className="sheet-close-btn"
                onClick={() => setAddingExerciseDayId(null)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="sheet-scroll-body">
              {/* Search / Custom Exercise Name Box */}
              <div className="sheet-search-box">
                <Search size={16} className="search-ic" />
                <input
                  type="text"
                  placeholder="Search presets or type custom exercise..."
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                />
                {draftName && (
                  <button
                    type="button"
                    className="clear-search-btn"
                    onClick={() => setDraftName('')}
                  >
                    ×
                  </button>
                )}
              </div>

              {/* Slidable Category Filter Strip */}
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

              {/* Clean Distinct Presets List (Tap to select, or + for 1-tap add) */}
              <div className="sheet-presets-list">
                {filteredPresets.map((p) => {
                  const grpMeta = PRESET_GROUPS.find((g) => g.key === p.group);
                  const tone = grpMeta?.accent || 'blue';
                  const isSelected = draftName === p.name;
                  return (
                    <div
                      key={p.name}
                      className={`sheet-preset-row tone-${tone} ${isSelected ? 'selected' : ''}`}
                      onClick={() => applyPresetToDraft(p)}
                    >
                      <span className="dp-name">{p.name}</span>
                      <button
                        type="button"
                        className="instant-add-pill"
                        onClick={(e) => {
                          e.stopPropagation();
                          quickAddPresetImmediately(safeWeekIdx, targetSheetDay.id, p);
                        }}
                        title="Instant 1-tap add"
                      >
                        + Add
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Optional Prescription Details (Properly labelled & zero horizontal overflow) */}
              <div className="sheet-section-divider">Optional Prescription</div>

              <div className="sheet-form-stack">
                <label className="spacious-box select-box">
                  <span className="box-lbl">TYPE OF LIFT</span>
                  <div className="custom-select-row">
                    <select
                      className="box-select"
                      value={draftCategory}
                      onChange={(e) => setDraftCategory(e.target.value as ExerciseCategory)}
                    >
                      {Object.entries(CATEGORY_LABELS).map(([val, lbl]) => (
                        <option key={val} value={val}>
                          {lbl}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={15} className="select-chevron" />
                  </div>
                </label>

                <div className="spacious-grid cols-3">
                  <label className="spacious-box">
                    <span className="box-lbl">SETS</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      value={draftSets}
                      onChange={(e) => setDraftSets(parseInt(e.target.value, 10) || 1)}
                    />
                  </label>

                  <label className="spacious-box">
                    <span className="box-lbl">REPS</span>
                    <input
                      type="text"
                      placeholder="5-8"
                      value={draftRepScheme}
                      onChange={(e) => setDraftRepScheme(e.target.value)}
                    />
                  </label>

                  <label className="spacious-box select-box">
                    <span className="box-lbl">RPE</span>
                    <div className="custom-select-row">
                      <select
                        className="box-select"
                        value={draftIntensity}
                        onChange={(e) => setDraftIntensity(e.target.value)}
                      >
                        <option value="">—</option>
                        {TARGET_RPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={14} className="select-chevron" />
                    </div>
                  </label>
                </div>

                <div className="spacious-grid cols-2">
                  <label className="spacious-box">
                    <span className="box-lbl">TARGET LOAD ({unitUpper})</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="2.5"
                      placeholder="Optional"
                      value={draftTargetLoad}
                      onChange={(e) => setDraftTargetLoad(e.target.value)}
                    />
                  </label>

                  <label className="spacious-box">
                    <span className="box-lbl">CUE / NOTE</span>
                    <input
                      type="text"
                      placeholder="Optional"
                      value={draftNotes}
                      onChange={(e) => setDraftNotes(e.target.value)}
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="sheet-footer">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setAddingExerciseDayId(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-btn sheet-submit-btn"
                disabled={!draftName.trim()}
                onClick={() => handleConfirmAddExercise(safeWeekIdx, targetSheetDay.id)}
              >
                <Check size={16} /> Add to {targetSheetDay.day_label}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
