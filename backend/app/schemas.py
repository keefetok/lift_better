from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field

LiftType = Literal["squat", "bench", "deadlift"]
LiftInputType = Literal["auto", "squat", "bench", "deadlift"]


class JointPoint(BaseModel):
    x: float
    y: float
    visibility: float = 1.0


class FramePose(BaseModel):
    frame_index: int
    timestamp: float
    detected: bool = False
    bar_x: Optional[float] = None
    bar_y: Optional[float] = None
    bar_height: Optional[float] = None  # Normalized [0..1] chart height after smoothing
    raw_bar_height: Optional[float] = None
    knee_angle: Optional[float] = None
    hip_angle: Optional[float] = None
    hip_below_knee: Optional[bool] = None
    joints: dict[str, JointPoint] = Field(default_factory=dict)


class RepMetric(BaseModel):
    rep_number: int
    start_time: float
    bottom_time: float
    concentric_start_time: float
    end_time: float
    eccentric_duration: float
    concentric_duration: float
    total_duration: float
    rom_normalized: float
    min_knee_angle: Optional[float] = None
    depth_passed: Optional[bool] = None
    is_slowest: bool = False
    is_fastest: bool = False


class VideoMetadata(BaseModel):
    width: int
    height: int
    fps: float
    frame_count: int
    duration: float


class LiftSummary(BaseModel):
    rep_count: int
    avg_concentric_time: float
    fastest_concentric_time: float
    slowest_concentric_time: float
    velocity_dropoff_pct: float
    dominant_side: Literal["left", "right"]


class AnalysisResult(BaseModel):
    session_id: str
    lift_type: LiftType
    detected_lift_type: LiftType
    video_url: str
    export_available: bool = False
    export_url: Optional[str] = None
    metadata: VideoMetadata
    summary: LiftSummary
    reps: list[RepMetric]
    frames: list[FramePose]
