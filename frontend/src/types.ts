export type LiftType = 'squat' | 'bench' | 'deadlift';
export type LiftInputType = 'auto' | LiftType;

export interface JointPoint {
  x: number;
  y: number;
  visibility: number;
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
