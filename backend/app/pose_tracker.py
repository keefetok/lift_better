from __future__ import annotations

import os
import urllib.request
from pathlib import Path
from typing import Any

# Set writable matplotlib config dir before mediapipe import to avoid Windows temp warnings
os.environ.setdefault("MPLCONFIGDIR", str(Path(__file__).resolve().parent.parent / ".mplcache"))

import cv2
import mediapipe as mp
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision

from .schemas import JointPoint, VideoMetadata

MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/"
    "pose_landmarker_full/float16/latest/pose_landmarker_full.task"
)
MODEL_PATH = Path(__file__).resolve().parent.parent / "models" / "pose_landmarker_full.task"

LANDMARK_MAP: dict[int, str] = {
    11: "left_shoulder",
    12: "right_shoulder",
    13: "left_elbow",
    14: "right_elbow",
    15: "left_wrist",
    16: "right_wrist",
    23: "left_hip",
    24: "right_hip",
    25: "left_knee",
    26: "right_knee",
    27: "left_ankle",
    28: "right_ankle",
}


def ensure_pose_model() -> Path:
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    if not MODEL_PATH.exists() or MODEL_PATH.stat().st_size < 100_000:
        urllib.request.urlretrieve(MODEL_URL, str(MODEL_PATH))
    return MODEL_PATH


def extract_video_poses(
    video_path: Path,
    target_analysis_fps: float = 30.0,
) -> tuple[VideoMetadata, list[dict[str, Any]], float]:
    """
    Read video frames, run MediaPipe PoseLandmarker in VIDEO mode, and return:
    (video_metadata, sampled_raw_frames, effective_fps).
    """
    model_file = ensure_pose_model()

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise ValueError(f"Could not open video file: {video_path}")

    # Ensure OpenCV auto-applies phone portrait rotation metadata if supported
    if hasattr(cv2, "CAP_PROP_ORIENTATION_AUTO"):
        cap.set(cv2.CAP_PROP_ORIENTATION_AUTO, 1)

    src_fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    if src_fps <= 1.0 or src_fps > 240.0:
        src_fps = 30.0

    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    est_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)

    # Subsample high-FPS (60/120fps) clips to ~30fps for fast POC turnaround
    stride = max(1, int(round(src_fps / target_analysis_fps)))
    effective_fps = src_fps / stride

    base_options = mp_python.BaseOptions(model_asset_path=str(model_file))
    options = vision.PoseLandmarkerOptions(
        base_options=base_options,
        running_mode=vision.RunningMode.VIDEO,
        num_poses=1,
        min_pose_detection_confidence=0.45,
        min_pose_presence_confidence=0.45,
        min_tracking_confidence=0.45,
    )

    raw_frames: list[dict[str, Any]] = []
    frame_idx = 0
    last_ts_ms = -1

    with vision.PoseLandmarker.create_from_options(options) as landmarker:
        while True:
            ret, bgr = cap.read()
            if not ret:
                break

            if frame_idx == 0:
                height, width = bgr.shape[:2]

            if frame_idx % stride != 0:
                frame_idx += 1
                continue

            # Timestamp in seconds & strictly increasing integer milliseconds for VIDEO mode
            pos_msec = cap.get(cv2.CAP_PROP_POS_MSEC)
            if pos_msec and pos_msec > 0 and frame_idx > 0:
                timestamp_sec = float(pos_msec) / 1000.0
            else:
                timestamp_sec = frame_idx / src_fps

            ts_ms = int(round(timestamp_sec * 1000.0))
            if ts_ms <= last_ts_ms:
                ts_ms = last_ts_ms + max(1, int(round(1000.0 / src_fps)))
            last_ts_ms = ts_ms

            # Downscale large frames for faster inference; normalized [0..1] coords stay invariant
            h, w = bgr.shape[:2]
            max_dim = max(h, w)
            if max_dim > 640:
                scale = 640.0 / max_dim
                inf_bgr = cv2.resize(
                    bgr,
                    (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
                    interpolation=cv2.INTER_AREA,
                )
            else:
                inf_bgr = bgr

            rgb = cv2.cvtColor(inf_bgr, cv2.COLOR_BGR2RGB)
            mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
            result = landmarker.detect_for_video(mp_image, ts_ms)

            joints: dict[str, JointPoint] = {}
            detected = False
            if result.pose_landmarks and len(result.pose_landmarks) > 0:
                detected = True
                lms = result.pose_landmarks[0]
                for lm_idx, name in LANDMARK_MAP.items():
                    lm = lms[lm_idx]
                    joints[name] = JointPoint(
                        x=round(float(lm.x), 5),
                        y=round(float(lm.y), 5),
                        visibility=round(float(getattr(lm, "visibility", 1.0) or 1.0), 4),
                    )

            raw_frames.append(
                {
                    "frame_index": frame_idx,
                    "timestamp": round(ts_ms / 1000.0, 4),
                    "detected": detected,
                    "joints": joints,
                }
            )
            frame_idx += 1

    cap.release()

    total_frames = frame_idx if frame_idx > 0 else est_frames
    duration = raw_frames[-1]["timestamp"] if raw_frames else (total_frames / src_fps if src_fps else 0.0)

    metadata = VideoMetadata(
        width=width,
        height=height,
        fps=round(src_fps, 3),
        frame_count=total_frames,
        duration=round(float(duration), 3),
    )
    return metadata, raw_frames, effective_fps
