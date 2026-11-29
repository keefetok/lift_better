export type LiftType = 'squat' | 'bench' | 'deadlift';
export type LiftInputType = 'auto' | LiftType;
export type BarPhase = 'setup' | 'eccentric' | 'bottom' | 'concentric';
export type CameraViewAngle = 'side' | 'oblique' | 'front_back';

export interface ClipPrepConfig {
  trimStartSec: number;
  trimEndSec: number;
  /** Normalized [0..1] barbell sleeve/endcap center on frame at trimStartSec */
  sleeveAnchor: { x: number; y: number } | null;
  /** Plate diameter as fraction of video height [0..1] when calibrated */
  plateNormHeight: number | null;
  /** Real-world plate diameter in meters (0.45m = standard 20/25kg plate) */
  plateDiameterMeters: number;
}

export interface JointPoint {
  x: number;
  y: number;
  visibility: number;
}

export interface WorldJointPoint {
  x: number;
  y: number;
  z: number;
  visibility: number;
}

export interface RpeJudgeFactor {
  label: string;
  value: string;
  impact: 'primary' | 'up' | 'down' | 'neutral';
}

export interface RpeJudgeEstimate {
  rpe: number;
  rir_label: string;
  confidence: 'high' | 'moderate' | 'low';
  calibrated: boolean;
  calibration_samples: number;
  calibration_offset: number;
  base_vbt_rpe: number;
  factors: RpeJudgeFactor[];
  summary: string;
}

export interface PersonalRpeCalibrationSample {
  id: string;
  timestamp: string;
  lift_type: LiftType;
  actual_rpe: number;
  estimated_raw_rpe: number;
  last_rep_velocity_ms: number | null;
  last_rep_conc_sec: number;
  dropoff_pct: number;
  rep_count: number;
}

export interface GeminiCoachVerdict {
  rpe: number;
  rir_label: string;
  verdict: string;
  cues: string[];
  model: string;
}

export interface SymmetryReport {
  camera_view: CameraViewAngle;
  confidence: 'high' | 'moderate' | 'low_side_view';
  /** Peak/mean wrist-to-wrist bar tilt during concentric drive (deg) */
  max_bar_tilt_deg: number | null;
  avg_bar_tilt_deg: number | null;
  lower_hand_side: 'left' | 'right' | 'even' | null;
  /** Shoulder shelf tilt (deg) - e.g. back of squat or bench setup */
  shoulder_tilt_deg: number | null;
  /** Peak lateral pelvis shift relative to stance midpoint (% of stance width) */
  hip_shift_pct: number | null;
  hip_shift_side: 'left' | 'right' | 'centered' | null;
  /** Grip width relative to biacromial shoulder span */
  grip_shoulder_ratio: number | null;
  grip_width_label: 'Narrow' | 'Medium' | 'Wide' | null;
  /** Forearm angles from vertical at bottom/mid-rep (deg, + = outward flare, - = inward tuck) */
  left_forearm_deg: number | null;
  right_forearm_deg: number | null;
  forearm_diff_deg: number | null;
  /** Back-of-squat / bench L vs R elbow flare asymmetry (deg) */
  elbow_flare_diff_deg: number | null;
  /** Stance width relative to shoulder span & L/R foot toe-out flare angles (deg) */
  stance_shoulder_ratio: number | null;
  stance_width_label: 'Narrow / Conv' | 'Medium' | 'Wide / Sumo' | null;
  left_toe_deg: number | null;
  right_toe_deg: number | null;
  toe_diff_deg: number | null;
  /** Actionable L/R symmetry & setup findings */
  findings: Array<{ text: string; tone: 'good' | 'warn' | 'neutral' }>;
}

export interface FramePose {
  frame_index: number;
  timestamp: number;
  detected: boolean;
  bar_x: number | null;
  bar_y: number | null;
  bar_height: number | null;
  raw_bar_height: number | null;
  knee_angle: number | null;
  hip_angle: number | null;
  hip_below_knee: boolean | null;
  torso_lean_deg?: number | null;
  bar_tilt_deg?: number | null;
  hip_shift_pct?: number | null;
  left_forearm_deg?: number | null;
  right_forearm_deg?: number | null;
  left_toe_deg?: number | null;
  right_toe_deg?: number | null;
  phase?: BarPhase;
  bar_source?: 'sleeve' | 'pose';
  joints: Record<string, JointPoint>;
}

export interface RepMetric {
  rep_number: number;
  start_time: number;
  bottom_time: number;
  concentric_start_time: number;
  end_time: number;
  eccentric_duration: number;
  concentric_duration: number;
  total_duration: number;
  rom_normalized: number;
  min_knee_angle: number | null;
  depth_passed: boolean | null;
  is_slowest: boolean;
  is_fastest: boolean;
  mean_velocity_ms?: number | null;
  peak_velocity_ms?: number | null;
  bar_drift_cm?: number | null;
  sticking_time?: number | null;
  sticking_x?: number | null;
  sticking_y?: number | null;
  sticking_height_pct?: number | null;
  max_torso_lean_deg?: number | null;
  hip_shoot_deg?: number | null;
  form_cue?: string | null;
  form_cue_tone?: 'good' | 'warn' | 'neutral';
}

export interface VideoMetadata {
  width: number;
  height: number;
  fps: number;
  frame_count: number;
  duration: number;
}

export interface LiftSummary {
  rep_count: number;
  avg_concentric_time: number;
  fastest_concentric_time: number;
  slowest_concentric_time: number;
  velocity_dropoff_pct: number;
  dominant_side: 'left' | 'right';
  tracking_mode?: 'sleeve_locked' | 'pose_estimated';
  calibrated_plate_cm?: number | null;
  meters_per_norm_y?: number | null;
  plumb_x?: number | null;
  trim_start_sec?: number;
  trim_end_sec?: number;
  avg_velocity_ms?: number | null;
  fastest_velocity_ms?: number | null;
  slowest_velocity_ms?: number | null;
  max_drift_cm?: number | null;
  symmetry?: SymmetryReport;
  rpe_judge?: RpeJudgeEstimate;
}

export interface AnalysisResult {
  session_id: string;
  lift_type: LiftType;
  detected_lift_type: LiftType;
  video_url: string;
  export_available: boolean;
  export_url: string | null;
  metadata: VideoMetadata;
  summary: LiftSummary;
  reps: RepMetric[];
  frames: FramePose[];
}

/* --- Session & Progress Tracker Types --- */

export type ExerciseCategory =
  | 'comp_squat'
  | 'squat_var'
  | 'comp_bench'
  | 'bench_var'
  | 'comp_deadlift'
  | 'deadlift_var'
  | 'accessory'
  | 'warmup';

export interface AthleteProfile {
  squat_1rm: number;
  bench_1rm: number;
  deadlift_1rm: number;
  competition_date: string | null;
  unit: 'kg' | 'lb';
}

export interface SheetCellRef {
  row: number;
  actual_load_col: number;
  ls_rpe_col: number;
}

export interface SheetSyncConfig {
  webAppUrl: string;
  secret: string;
  sheetName: string;
  autoSyncEnabled: boolean;
  lastSyncedAt: string | null;
}

export interface ExerciseEntry {
  id: string;
  name: string;
  category: ExerciseCategory;
  coach_notes: string;
  sets: number;
  rep_scheme: string;
  intensity: string;
  target_load: number | null;
  actual_load: number | null;
  actual_reps: number | null;
  rpe: number | null;
  sheet_ref?: SheetCellRef;
}

export interface WorkoutDay {
  id: string;
  day_label: string;
  split_name: string;
  reflection: string;
  exercises: ExerciseEntry[];
}

export interface TrainingWeek {
  week_number: number;
  title: string;
  general_notes: string;
  days: WorkoutDay[];
}

export interface ProgramData {
  program_name: string;
  profile: AthleteProfile;
  weeks: TrainingWeek[];
}
