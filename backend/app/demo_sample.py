from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import imageio.v2 as imageio
import numpy as np
from PIL import Image, ImageDraw

from .biomechanics import analyze_pose_sequence
from .schemas import AnalysisResult, JointPoint, VideoMetadata


def generate_demo_squat_session(storage_dir: Path) -> AnalysisResult:
    """
    Create a self-contained 5-rep Squat demo clip + biomechanics session so users can
    test interactive scrubbing, rep velocity drop-off, and Story MP4 export in one click.
    """
    session_id = "demo-squat-5reps"
    s_dir = storage_dir / session_id
    analysis_file = s_dir / "analysis.json"
    source_mp4 = s_dir / "source.mp4"

    if analysis_file.exists() and source_mp4.exists():
        return AnalysisResult.model_validate_json(analysis_file.read_text(encoding="utf-8"))

    s_dir.mkdir(parents=True, exist_ok=True)

    w, h = 640, 784
    fps = 30.0

    # 5 squat reps modeled after the reference concept: concentric times ~ 1.1s, 1.1s, 1.2s, 0.6s, 1.3s
    rep_specs = [
        # (start_t, ecc_dur, conc_dur)
        (0.9, 1.20, 1.20),
        (4.1, 1.20, 1.20),
        (7.3, 1.25, 1.32),
        (10.6, 1.10, 0.68),
        (13.3, 1.30, 1.48),
    ]
    total_duration = 17.2
    total_frames = int(round(total_duration * fps))

    def depth_at_time(t: float) -> float:
        """Return 0.0 at standing lockout, 1.0 at bottom of squat hole."""
        for t0, ecc, conc in rep_specs:
            t_bot = t0 + ecc
            t_end = t_bot + conc
            if t0 <= t <= t_bot:
                u = (t - t0) / ecc
                return 0.5 * (1.0 - math.cos(math.pi * u))
            if t_bot < t <= t_end:
                u = (t - t_bot) / conc
                # Subtle mid-range sticking point on the final grind rep
                u_shaped = (u ** 1.18) if conc >= 1.40 else u
                return 0.5 * (1.0 + math.cos(math.pi * max(0.0, min(1.0, u_shaped))))
        return 0.0

    raw_frames: list[dict[str, Any]] = []
    writer = imageio.get_writer(
        str(source_mp4),
        fps=fps,
        codec="libx264",
        quality=8,
        pixelformat="yuv420p",
        macro_block_size=16,
    )

    try:
        for idx in range(total_frames):
            t = idx / fps
            d = depth_at_time(t)  # 0 = standing, 1 = below parallel

            # Normalized biomechanics coordinates (3/4 rear-side view in squat rack)
            l_ankle = (0.635, 0.855)
            r_ankle = (0.735, 0.795)

            l_knee = (0.635 - 0.065 * d, 0.675 + 0.025 * d)
            r_knee = (0.735 - 0.055 * d, 0.635 + 0.020 * d)

            # Hip descends from standing (y=0.50) to below knee crease (y=0.705)
            l_hip = (0.680 + 0.045 * d, 0.495 + 0.210 * d)
            r_hip = (0.750 + 0.040 * d, 0.485 + 0.200 * d)

            # Upper back / bar stays roughly over mid-foot with slight forward lean
            l_shoulder = (0.615 - 0.012 * d, 0.275 + 0.225 * d)
            r_shoulder = (0.690 - 0.010 * d, 0.270 + 0.220 * d)

            l_elbow = (0.665 + 0.010 * d, 0.340 + 0.220 * d)
            r_elbow = (0.740 + 0.010 * d, 0.330 + 0.215 * d)

            l_wrist = (0.590 - 0.010 * d, 0.268 + 0.225 * d)
            r_wrist = (0.715 - 0.008 * d, 0.264 + 0.220 * d)

            joints = {
                "left_ankle": JointPoint(x=l_ankle[0], y=l_ankle[1], visibility=0.98),
                "right_ankle": JointPoint(x=r_ankle[0], y=r_ankle[1], visibility=0.92),
                "left_knee": JointPoint(x=l_knee[0], y=l_knee[1], visibility=0.98),
                "right_knee": JointPoint(x=r_knee[0], y=r_knee[1], visibility=0.92),
                "left_hip": JointPoint(x=l_hip[0], y=l_hip[1], visibility=0.98),
                "right_hip": JointPoint(x=r_hip[0], y=r_hip[1], visibility=0.93),
                "left_shoulder": JointPoint(x=l_shoulder[0], y=l_shoulder[1], visibility=0.99),
                "right_shoulder": JointPoint(x=r_shoulder[0], y=r_shoulder[1], visibility=0.88),
                "left_elbow": JointPoint(x=l_elbow[0], y=l_elbow[1], visibility=0.97),
                "right_elbow": JointPoint(x=r_elbow[0], y=r_elbow[1], visibility=0.82),
                "left_wrist": JointPoint(x=l_wrist[0], y=l_wrist[1], visibility=0.98),
                "right_wrist": JointPoint(x=r_wrist[0], y=r_wrist[1], visibility=0.84),
            }

            raw_frames.append(
                {
                    "frame_index": idx,
                    "timestamp": round(t, 4),
                    "detected": True,
                    "joints": joints,
                }
            )

            # Render clean gym rack visual frame
            img = Image.new("RGB", (w, h), (24, 25, 30))
            draw = ImageDraw.Draw(img, "RGBA")

            # Gym ceiling LED strip & rubber platform floor
            draw.line([(40, 68), (w - 40, 108)], fill=(210, 220, 235, 110), width=4)
            draw.polygon([(0, 610), (w, 575), (w, h), (0, h)], fill=(36, 37, 43, 255))
            draw.line([(0, 610), (w, 575)], fill=(65, 67, 78, 255), width=2)

            # Power rack uprights
            for rx in (175, 295):
                draw.rectangle([rx, 40, rx + 20, 690], fill=(74, 72, 66, 255), outline=(45, 44, 40, 255))
                for hole_y in range(80, 660, 26):
                    draw.ellipse([rx + 7, hole_y, rx + 13, hole_y + 6], fill=(28, 28, 30, 255))

            def px(pt: tuple[float, float]) -> tuple[float, float]:
                return (pt[0] * w, pt[1] * h)

            # Lifter silhouette limbs (subtle dark athletic shading behind CV skeleton)
            limb_color = (96, 102, 116, 255)
            far_limb_color = (68, 72, 84, 255)
            # Far leg
            draw.line([px(r_ankle), px(r_knee), px(r_hip)], fill=far_limb_color, width=22)
            # Torso
            mid_hip = (0.5 * (l_hip[0] + r_hip[0]), 0.5 * (l_hip[1] + r_hip[1]))
            mid_sh = (0.5 * (l_shoulder[0] + r_shoulder[0]), 0.5 * (l_shoulder[1] + r_shoulder[1]))
            draw.line([px(mid_hip), px(mid_sh)], fill=(52, 56, 66, 255), width=42)
            # Head
            head_c = px((mid_sh[0] - 0.01, mid_sh[1] - 0.065))
            draw.ellipse([head_c[0] - 20, head_c[1] - 22, head_c[0] + 20, head_c[1] + 22], fill=(88, 92, 104, 255))
            # Near leg + shoes
            draw.line([px(l_ankle), px(l_knee), px(l_hip)], fill=limb_color, width=26)
            for ank in (r_ankle, l_ankle):
                ax, ay = px(ank)
                draw.rounded_rectangle([ax - 28, ay - 6, ax + 16, ay + 16], radius=7, fill=(228, 228, 222, 255))
            # Near arm
            draw.line([px(l_shoulder), px(l_elbow), px(l_wrist)], fill=limb_color, width=18)

            # Barbell shaft & calibrated plates
            bar_left = px((l_wrist[0] - 0.14, l_wrist[1] - 0.015))
            bar_right = px((r_wrist[0] + 0.11, r_wrist[1] - 0.010))
            draw.line([bar_left, bar_right], fill=(195, 200, 210, 255), width=7)

            # Far plates
            fx, fy = bar_right
            draw.ellipse([fx - 34, fy - 52, fx + 34, fy + 52], fill=(38, 40, 46, 255), outline=(90, 94, 105, 255), width=3)
            # Near plates (perspective)
            nx, ny = px((l_wrist[0] - 0.08, l_wrist[1] - 0.01))
            for offset in (-14, -6, 2):
                draw.ellipse(
                    [nx + offset - 48, ny - 76, nx + offset + 48, ny + 76],
                    fill=(34, 35, 40, 255),
                    outline=(78, 80, 90, 255),
                    width=2,
                )
            draw.ellipse([nx - 12, ny - 16, nx + 12, ny + 16], fill=(190, 195, 205, 255))

            writer.append_data(np.asarray(img))
    finally:
        writer.close()

    metadata = VideoMetadata(
        width=w,
        height=h,
        fps=fps,
        frame_count=total_frames,
        duration=round(total_frames / fps, 3),
    )

    raw_payload = {
        "source_file": source_mp4.name,
        "effective_fps": fps,
        "metadata": metadata.model_dump(),
        "raw_frames": [
            {
                "frame_index": rf["frame_index"],
                "timestamp": rf["timestamp"],
                "detected": rf["detected"],
                "joints": {k: v.model_dump() for k, v in rf["joints"].items()},
            }
            for rf in raw_frames
        ],
    }
    (s_dir / "raw_poses.json").write_text(json.dumps(raw_payload), encoding="utf-8")

    resolved_lift, detected_lift, summary, reps, frames_out = analyze_pose_sequence(
        raw_frames=raw_frames,
        fps=fps,
        requested_lift="squat",
    )

    result = AnalysisResult(
        session_id=session_id,
        lift_type=resolved_lift,
        detected_lift_type=detected_lift,
        video_url=f"/api/sessions/{session_id}/video",
        export_available=False,
        export_url=None,
        metadata=metadata,
        summary=summary,
        reps=reps,
        frames=frames_out,
    )
    analysis_file.write_text(result.model_dump_json(indent=2), encoding="utf-8")
    return result
