from __future__ import annotations

import math
from typing import Literal, Optional

import numpy as np
from scipy.signal import find_peaks, savgol_filter

from .schemas import FramePose, JointPoint, LiftSummary, LiftType, RepMetric


def calculate_angle(a: tuple[float, float], b: tuple[float, float], c: tuple[float, float]) -> float:
    """Return interior angle ABC in degrees for 2D points a, b, c."""
    ba = (a[0] - b[0], a[1] - b[1])
    bc = (c[0] - b[0], c[1] - b[1])
    norm_ba = math.hypot(*ba)
    norm_bc = math.hypot(*bc)
    if norm_ba < 1e-6 or norm_bc < 1e-6:
        return 180.0
    cos_angle = max(-1.0, min(1.0, (ba[0] * bc[0] + ba[1] * bc[1]) / (norm_ba * norm_bc)))
    return round(math.degrees(math.acos(cos_angle)), 1)


def determine_dominant_side(raw_frames: list[dict]) -> Literal["left", "right"]:
    """Pick the side of the body facing the camera based on cumulative landmark visibility."""
    left_vis = 0.0
    right_vis = 0.0
    keys = ("shoulder", "elbow", "wrist", "hip", "knee", "ankle")
    for rf in raw_frames:
        joints: dict[str, JointPoint] = rf.get("joints", {})
        for k in keys:
            if f"left_{k}" in joints:
                left_vis += joints[f"left_{k}"].visibility
            if f"right_{k}" in joints:
                right_vis += joints[f"right_{k}"].visibility
    return "left" if left_vis >= right_vis else "right"


def classify_lift_type(raw_frames: list[dict], dominant_side: str) -> LiftType:
    """
    Auto-classify Squat vs Bench Press vs Deadlift from pose geometry:
    - Bench: torso (shoulder -> hip) is predominantly horizontal.
    - Squat: torso upright/angled, wrists remain near shoulder height.
    - Deadlift: torso hinged/upright, wrists hang down near hip/knee/shin height.
    """
    torso_angles: list[float] = []
    wrist_below_shoulder_ratios: list[float] = []

    for rf in raw_frames:
        joints: dict[str, JointPoint] = rf.get("joints", {})
        sh = joints.get(f"{dominant_side}_shoulder")
        hip = joints.get(f"{dominant_side}_hip")
        wr = joints.get(f"{dominant_side}_wrist")
        if not (sh and hip and wr):
            continue
        if min(sh.visibility, hip.visibility, wr.visibility) < 0.35:
            continue

        dx = abs(hip.x - sh.x)
        dy = abs(hip.y - sh.y)
        torso_len = math.hypot(dx, dy)
        if torso_len < 0.04:
            continue

        # Angle from vertical (0 deg = upright standing, 90 deg = lying flat on bench)
        angle_from_vertical = math.degrees(math.atan2(dx, max(dy, 1e-5)))
        torso_angles.append(angle_from_vertical)

        # Positive when wrist is lower on screen (larger y) than shoulder
        wrist_rel = (wr.y - sh.y) / torso_len
        wrist_below_shoulder_ratios.append(wrist_rel)

    if not torso_angles:
        return "squat"

    median_torso_angle = float(np.median(torso_angles))
    median_wrist_rel = float(np.median(wrist_below_shoulder_ratios))

    if median_torso_angle > 58.0:
        return "bench"
    if median_wrist_rel > 0.55:
        return "deadlift"
    return "squat"


def compute_bar_anchor(
    joints: dict[str, JointPoint],
    lift_type: LiftType,
    dominant_side: Literal["left", "right"],
    aspect_ratio: float = 1.0,
) -> Optional[tuple[float, float]]:
    """
    Estimate normalized (x, y) barbell sleeve/shaft position from pose landmarks:
    - Squat: bar rests across upper traps/rear delts near wrist/shoulder complex.
      Using weighted shoulder + wrist anchor tracks the bar cleanly from side/3-4 angles.
    - Bench: bar is directly in the hands (wrists).
    - Deadlift: bar hangs directly in the hands (wrists).
    """
    sh = joints.get(f"{dominant_side}_shoulder")
    wr = joints.get(f"{dominant_side}_wrist")
    opp = "right" if dominant_side == "left" else "left"
    opp_sh = joints.get(f"{opp}_shoulder")
    opp_wr = joints.get(f"{opp}_wrist")

    if lift_type in ("bench", "deadlift"):
        if wr and wr.visibility >= 0.3:
            if opp_wr and opp_wr.visibility >= 0.65:
                return (0.75 * wr.x + 0.25 * opp_wr.x, 0.75 * wr.y + 0.25 * opp_wr.y)
            return (wr.x, wr.y)
        if sh and sh.visibility >= 0.3:
            return (sh.x, sh.y)
        return None

    # Squat: blend dominant wrist (on the bar) and shoulder (upper back shelf)
    # In your reference concept, the yellow barbell marker sits right at the wrist/bar collar!
    if wr and sh and wr.visibility >= 0.35 and sh.visibility >= 0.35:
        return (0.65 * wr.x + 0.35 * sh.x, 0.55 * wr.y + 0.45 * sh.y)
    if sh and sh.visibility >= 0.3:
        if opp_sh and opp_sh.visibility >= 0.5:
            return (0.7 * sh.x + 0.3 * opp_sh.x, 0.7 * sh.y + 0.3 * opp_sh.y)
        return (sh.x, sh.y)
    if wr and wr.visibility >= 0.3:
        return (wr.x, wr.y)
    return None


def _interpolate_missing(values: list[Optional[float]]) -> np.ndarray:
    arr = np.array([np.nan if v is None else float(v) for v in values], dtype=np.float64)
    n = len(arr)
    if n == 0:
        return arr
    valid = ~np.isnan(arr)
    if not np.any(valid):
        return np.zeros(n, dtype=np.float64)
    indices = np.arange(n)
    arr[~valid] = np.interp(indices[~valid], indices[valid], arr[valid])
    return arr


def smooth_signal(signal: np.ndarray, fps: float) -> np.ndarray:
    n = len(signal)
    if n < 5:
        return signal.copy()
    # Window ~ 0.25s, odd integer >= 5
    win = max(5, int(round(fps * 0.25)))
    if win % 2 == 0:
        win += 1
    if win >= n:
        win = n if n % 2 == 1 else n - 1
    if win < 5:
        return signal.copy()
    return savgol_filter(signal, window_length=win, polyorder=2, mode="interp")


def detect_reps(
    timestamps: np.ndarray,
    raw_height: np.ndarray,
    norm_height: np.ndarray,
    fps: float,
    lift_type: LiftType,
    knee_angles: list[Optional[float]],
    hip_below_knee_flags: list[Optional[bool]],
) -> list[RepMetric]:
    """
    Segment reps and measure eccentric + concentric timing.
    - Squat & Bench (top-down): rep descends from lockout plateau -> bottom valley -> ascends to lockout.
      Concentric phase = [concentric_start_time (upward break from bottom), lockout_time].
    - Deadlift (bottom-up): rep pulls from floor -> lockout peak -> lowers to floor.
      Concentric phase = [floor_break_time, lockout_peak_time].
    """
    n = len(norm_height)
    if n < max(10, int(fps * 0.8)):
        return []

    total_rom = float(np.percentile(raw_height, 96) - np.percentile(raw_height, 4))
    if total_rom < 0.035:
        # Essentially no vertical bar movement
        return []

    min_rep_frames = max(6, int(fps * 0.75))
    reps: list[RepMetric] = []

    if lift_type in ("squat", "bench"):
        # Valleys in norm_height correspond to bottom of squat / chest touch on bench
        inverted = 1.0 - norm_height
        valleys, _ = find_peaks(
            inverted,
            prominence=0.26,
            distance=min_rep_frames,
        )

        velocity = np.gradient(norm_height, timestamps) if len(timestamps) > 1 else np.zeros_like(norm_height)

        for idx_num, v_idx in enumerate(valleys):
            # Search window bounds bounded by neighboring valleys
            left_bound = valleys[idx_num - 1] if idx_num > 0 else 0
            right_bound = valleys[idx_num + 1] if idx_num + 1 < len(valleys) else n - 1

            if v_idx <= left_bound + 1 or right_bound <= v_idx + 1:
                continue

            # Find pre-rep lockout peak on the left and post-rep lockout peak on the right
            pre_segment = norm_height[left_bound : v_idx + 1]
            post_segment = norm_height[v_idx : right_bound + 1]

            pre_peak_rel = int(np.argmax(pre_segment))
            pre_peak_idx = left_bound + pre_peak_rel
            pre_peak_val = norm_height[pre_peak_idx]

            post_peak_rel = int(np.argmax(post_segment))
            post_peak_idx = v_idx + post_peak_rel
            post_peak_val = norm_height[post_peak_idx]

            bottom_val = norm_height[v_idx]
            drop = pre_peak_val - bottom_val
            rise = post_peak_val - bottom_val
            if drop < 0.24 or rise < 0.24:
                continue

            # Eccentric start: last point before bottom where height leaves the top 97% of drop
            ecc_threshold = bottom_val + 0.97 * drop
            ecc_start_idx = pre_peak_idx
            for i in range(int(v_idx), pre_peak_idx - 1, -1):
                if norm_height[i] >= ecc_threshold:
                    ecc_start_idx = i
                    break

            # Concentric start: starts at bottom reversal, or end of bottom pause if held flat >= 0.35s
            dwell_ceiling = bottom_val + 0.008 * rise
            dwell_end_idx = int(v_idx)
            for i in range(int(v_idx), post_peak_idx + 1):
                if norm_height[i] <= dwell_ceiling:
                    dwell_end_idx = i
                else:
                    break

            if timestamps[dwell_end_idx] - timestamps[int(v_idx)] >= 0.35:
                conc_start_idx = dwell_end_idx
            else:
                conc_start_idx = int(v_idx)

            # Concentric lockout: first point after bottom reaching 97.5% of post_peak recovery
            lockout_threshold = bottom_val + 0.975 * rise
            lockout_idx = post_peak_idx
            for i in range(conc_start_idx + 1, post_peak_idx + 1):
                if norm_height[i] >= lockout_threshold:
                    lockout_idx = i
                    break

            t_start = float(timestamps[ecc_start_idx])
            t_bottom = float(timestamps[int(v_idx)])
            t_conc_start = float(timestamps[conc_start_idx])
            t_end = float(timestamps[lockout_idx])

            conc_dur = max(0.15, round(t_end - t_conc_start, 2))
            ecc_dur = max(0.15, round(t_bottom - t_start, 2))
            tot_dur = round(t_end - t_start, 2)
            rep_rom = round(float(raw_height[lockout_idx] - raw_height[int(v_idx)]), 4)

            rep_knees = [
                knee_angles[k]
                for k in range(ecc_start_idx, lockout_idx + 1)
                if knee_angles[k] is not None
            ]
            min_knee = round(min(rep_knees), 1) if rep_knees else None
            depth_ok: Optional[bool] = None
            if lift_type == "squat":
                depth_flags = [
                    hip_below_knee_flags[k]
                    for k in range(max(0, int(v_idx) - 3), min(n, int(v_idx) + 4))
                    if hip_below_knee_flags[k] is not None
                ]
                if depth_flags:
                    depth_ok = any(depth_flags)

            reps.append(
                RepMetric(
                    rep_number=len(reps) + 1,
                    start_time=round(t_start, 3),
                    bottom_time=round(t_bottom, 3),
                    concentric_start_time=round(t_conc_start, 3),
                    end_time=round(t_end, 3),
                    eccentric_duration=ecc_dur,
                    concentric_duration=conc_dur,
                    total_duration=tot_dur,
                    rom_normalized=max(0.01, rep_rom),
                    min_knee_angle=min_knee,
                    depth_passed=depth_ok,
                )
            )
    else:
        # Deadlift: peaks in norm_height correspond to standing lockout
        peaks, _ = find_peaks(
            norm_height,
            prominence=0.28,
            distance=min_rep_frames,
        )
        for idx_num, p_idx in enumerate(peaks):
            left_bound = peaks[idx_num - 1] if idx_num > 0 else 0
            right_bound = peaks[idx_num + 1] if idx_num + 1 < len(peaks) else n - 1

            pre_segment = norm_height[left_bound : p_idx + 1]
            post_segment = norm_height[p_idx : right_bound + 1]

            floor_start_idx = left_bound + int(np.argmin(pre_segment))
            floor_end_idx = p_idx + int(np.argmin(post_segment))

            peak_val = norm_height[p_idx]
            start_val = norm_height[floor_start_idx]
            rise = peak_val - start_val
            if rise < 0.25:
                continue

            # Floor break: last frame before pull leaves bottom 8% of rise
            break_threshold = start_val + 0.08 * rise
            conc_start_idx = floor_start_idx
            for i in range(int(p_idx), floor_start_idx - 1, -1):
                if norm_height[i] <= break_threshold:
                    conc_start_idx = i
                    break

            # Lockout reached: first frame reaching 94% of peak height
            lockout_threshold = start_val + 0.94 * rise
            lockout_idx = int(p_idx)
            for i in range(conc_start_idx + 1, int(p_idx) + 1):
                if norm_height[i] >= lockout_threshold:
                    lockout_idx = i
                    break

            # Return to floor
            end_val = norm_height[floor_end_idx]
            drop = peak_val - end_val
            rep_end_idx = floor_end_idx
            if drop > 0.15:
                floor_return_thresh = end_val + 0.10 * drop
                for i in range(int(p_idx), floor_end_idx + 1):
                    if norm_height[i] <= floor_return_thresh:
                        rep_end_idx = i
                        break

            t_conc_start = float(timestamps[conc_start_idx])
            t_lockout = float(timestamps[lockout_idx])
            t_rep_end = float(timestamps[rep_end_idx])

            conc_dur = max(0.15, round(t_lockout - t_conc_start, 2))
            ecc_dur = max(0.10, round(t_rep_end - t_lockout, 2))
            tot_dur = round(max(conc_dur, t_rep_end - t_conc_start), 2)
            rep_rom = round(float(raw_height[lockout_idx] - raw_height[conc_start_idx]), 4)

            reps.append(
                RepMetric(
                    rep_number=len(reps) + 1,
                    start_time=round(t_conc_start, 3),
                    bottom_time=round(t_conc_start, 3),
                    concentric_start_time=round(t_conc_start, 3),
                    end_time=round(t_lockout, 3),
                    eccentric_duration=ecc_dur,
                    concentric_duration=conc_dur,
                    total_duration=tot_dur,
                    rom_normalized=max(0.01, rep_rom),
                )
            )

    if reps:
        conc_times = [r.concentric_duration for r in reps]
        max_t = max(conc_times)
        min_t = min(conc_times)
        # Mark slowest rep (and fastest if >1 rep)
        slowest_idx = max(range(len(reps)), key=lambda i: reps[i].concentric_duration)
        fastest_idx = min(range(len(reps)), key=lambda i: reps[i].concentric_duration)
        if len(reps) == 1 or max_t > min_t:
            reps[slowest_idx].is_slowest = True
        if len(reps) > 1 and max_t > min_t:
            reps[fastest_idx].is_fastest = True

    return reps


def analyze_pose_sequence(
    raw_frames: list[dict],
    fps: float,
    requested_lift: str = "auto",
) -> tuple[LiftType, LiftType, LiftSummary, list[RepMetric], list[FramePose]]:
    dominant_side = determine_dominant_side(raw_frames)
    detected_lift = classify_lift_type(raw_frames, dominant_side)
    lift_type: LiftType = (
        detected_lift if requested_lift == "auto" else requested_lift  # type: ignore[assignment]
    )

    raw_bar_x: list[Optional[float]] = []
    raw_bar_y: list[Optional[float]] = []
    knee_angles: list[Optional[float]] = []
    hip_angles: list[Optional[float]] = []
    hip_below_knee_flags: list[Optional[bool]] = []

    for rf in raw_frames:
        joints: dict[str, JointPoint] = rf.get("joints", {})
        anchor = compute_bar_anchor(joints, lift_type, dominant_side)
        if anchor is not None:
            raw_bar_x.append(anchor[0])
            raw_bar_y.append(anchor[1])
        else:
            raw_bar_x.append(None)
            raw_bar_y.append(None)

        sh = joints.get(f"{dominant_side}_shoulder")
        hip = joints.get(f"{dominant_side}_hip")
        knee = joints.get(f"{dominant_side}_knee")
        ankle = joints.get(f"{dominant_side}_ankle")

        k_ang: Optional[float] = None
        h_ang: Optional[float] = None
        below_parallel: Optional[bool] = None

        if hip and knee and ankle and min(hip.visibility, knee.visibility, ankle.visibility) >= 0.3:
            k_ang = calculate_angle((hip.x, hip.y), (knee.x, knee.y), (ankle.x, ankle.y))
            # In image space y increases downward -> hip.y > knee.y means hip crease is below top of knee
            below_parallel = hip.y >= (knee.y - 0.008)

        if sh and hip and knee and min(sh.visibility, hip.visibility, knee.visibility) >= 0.3:
            h_ang = calculate_angle((sh.x, sh.y), (hip.x, hip.y), (knee.x, knee.y))

        knee_angles.append(k_ang)
        hip_angles.append(h_ang)
        hip_below_knee_flags.append(below_parallel)

    interp_x = _interpolate_missing(raw_bar_x)
    interp_y = _interpolate_missing(raw_bar_y)

    smooth_x = smooth_signal(interp_x, fps)
    smooth_y = smooth_signal(interp_y, fps)

    # Image y=0 is top, y=1 is bottom -> physical bar height increases as y decreases
    raw_height = 1.0 - smooth_y
    h_min = float(np.percentile(raw_height, 2)) if len(raw_height) else 0.0
    h_max = float(np.percentile(raw_height, 98)) if len(raw_height) else 1.0
    span = h_max - h_min
    if span > 0.025:
        norm_height = np.clip((raw_height - h_min) / span, 0.0, 1.0)
    else:
        norm_height = np.full_like(raw_height, 0.5)

    timestamps = np.array([float(rf["timestamp"]) for rf in raw_frames], dtype=np.float64)

    reps = detect_reps(
        timestamps=timestamps,
        raw_height=raw_height,
        norm_height=norm_height,
        fps=fps,
        lift_type=lift_type,
        knee_angles=knee_angles,
        hip_below_knee_flags=hip_below_knee_flags,
    )

    frames_out: list[FramePose] = []
    for i, rf in enumerate(raw_frames):
        detected = bool(rf.get("detected", False))
        frames_out.append(
            FramePose(
                frame_index=int(rf["frame_index"]),
                timestamp=round(float(rf["timestamp"]), 4),
                detected=detected,
                bar_x=round(float(smooth_x[i]), 5) if len(smooth_x) else None,
                bar_y=round(float(smooth_y[i]), 5) if len(smooth_y) else None,
                bar_height=round(float(norm_height[i]), 5) if len(norm_height) else None,
                raw_bar_height=round(float(raw_height[i]), 5) if len(raw_height) else None,
                knee_angle=knee_angles[i],
                hip_angle=hip_angles[i],
                hip_below_knee=hip_below_knee_flags[i],
                joints=rf.get("joints", {}),
            )
        )

    if reps:
        conc_times = [r.concentric_duration for r in reps]
        avg_conc = round(float(np.mean(conc_times)), 2)
        fastest = round(min(conc_times), 2)
        slowest = round(max(conc_times), 2)
        # Velocity drop-off % from fastest rep to slowest rep: (1 - v_slow / v_fast) * 100 ~= (1 - fast_t / slow_t) * 100
        dropoff = round((1.0 - (fastest / slowest)) * 100.0, 1) if slowest > 0 else 0.0
    else:
        avg_conc = 0.0
        fastest = 0.0
        slowest = 0.0
        dropoff = 0.0

    summary = LiftSummary(
        rep_count=len(reps),
        avg_concentric_time=avg_conc,
        fastest_concentric_time=fastest,
        slowest_concentric_time=slowest,
        velocity_dropoff_pct=dropoff,
        dominant_side=dominant_side,
    )

    return lift_type, detected_lift, summary, reps, frames_out
