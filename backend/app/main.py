from __future__ import annotations

import json
import shutil
import uuid
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .biomechanics import analyze_pose_sequence
from .demo_sample import generate_demo_squat_session
from .pose_tracker import ensure_pose_model, extract_video_poses
from .schemas import AnalysisResult, LiftInputType, LiftType
from .story_renderer import render_story_video
from .tracker_store import ProgramData, _seed_default_program, load_program, save_program

BASE_DIR = Path(__file__).resolve().parent.parent
STORAGE_DIR = BASE_DIR / "storage"
STORAGE_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="Lift Better POC API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class UpdateLiftTypeRequest(BaseModel):
    lift_type: LiftType


def _session_dir(session_id: str) -> Path:
    safe_id = "".join(c for c in session_id if c.isalnum() or c == "-")
    path = STORAGE_DIR / safe_id
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")
    return path


def _load_analysis(session_dir: Path) -> AnalysisResult:
    analysis_path = session_dir / "analysis.json"
    if not analysis_path.exists():
        raise HTTPException(status_code=404, detail="Analysis result not found.")
    return AnalysisResult.model_validate_json(analysis_path.read_text(encoding="utf-8"))


def _save_analysis(session_dir: Path, result: AnalysisResult) -> None:
    (session_dir / "analysis.json").write_text(
        result.model_dump_json(indent=2),
        encoding="utf-8",
    )


@app.get("/api/health")
def health_check() -> dict[str, Any]:
    return {"status": "ok", "model_cached": (BASE_DIR / "models" / "pose_landmarker_full.task").exists()}


@app.post("/api/demo", response_model=AnalysisResult)
def create_demo_session() -> AnalysisResult:
    return generate_demo_squat_session(STORAGE_DIR)


@app.get("/api/program", response_model=ProgramData)
def get_program_tracker() -> ProgramData:
    return load_program(STORAGE_DIR)


@app.put("/api/program", response_model=ProgramData)
def update_program_tracker(program: ProgramData) -> ProgramData:
    return save_program(STORAGE_DIR, program)


@app.post("/api/program/reset", response_model=ProgramData)
def reset_program_tracker() -> ProgramData:
    seeded = _seed_default_program()
    return save_program(STORAGE_DIR, seeded)


@app.post("/api/analyze", response_model=AnalysisResult)
async def analyze_lift_video(
    video: UploadFile = File(...),
    lift_type: LiftInputType = Form("auto"),
) -> AnalysisResult:
    if not video.filename:
        raise HTTPException(status_code=400, detail="Uploaded video must have a filename.")

    suffix = Path(video.filename).suffix.lower() or ".mp4"
    if suffix not in {".mp4", ".mov", ".webm", ".avi", ".mkv", ".m4v"}:
        raise HTTPException(status_code=400, detail=f"Unsupported video format '{suffix}'.")

    session_id = uuid.uuid4().hex[:12]
    s_dir = STORAGE_DIR / session_id
    s_dir.mkdir(parents=True, exist_ok=True)

    video_path = s_dir / f"source{suffix}"
    with video_path.open("wb") as out_f:
        shutil.copyfileobj(video.file, out_f)

    try:
        ensure_pose_model()
        metadata, raw_frames, effective_fps = extract_video_poses(video_path)
    except Exception as exc:
        shutil.rmtree(s_dir, ignore_errors=True)
        raise HTTPException(status_code=422, detail=f"Failed to process video: {exc}") from exc

    # Persist raw landmarks so switching lift_type re-analyzes instantly without re-running CV!
    raw_payload = {
        "source_file": video_path.name,
        "effective_fps": effective_fps,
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
        fps=effective_fps,
        requested_lift=lift_type,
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
    _save_analysis(s_dir, result)
    return result


@app.patch("/api/sessions/{session_id}/lift-type", response_model=AnalysisResult)
def override_lift_type(session_id: str, body: UpdateLiftTypeRequest) -> AnalysisResult:
    s_dir = _session_dir(session_id)
    raw_path = s_dir / "raw_poses.json"
    if not raw_path.exists():
        raise HTTPException(status_code=404, detail="Raw pose cache missing for session.")

    from .schemas import JointPoint, VideoMetadata

    raw_data = json.loads(raw_path.read_text(encoding="utf-8"))
    raw_frames = [
        {
            "frame_index": rf["frame_index"],
            "timestamp": rf["timestamp"],
            "detected": rf["detected"],
            "joints": {k: JointPoint(**jv) for k, jv in rf["joints"].items()},
        }
        for rf in raw_data["raw_frames"]
    ]
    metadata = VideoMetadata(**raw_data["metadata"])
    effective_fps = float(raw_data["effective_fps"])

    resolved_lift, detected_lift, summary, reps, frames_out = analyze_pose_sequence(
        raw_frames=raw_frames,
        fps=effective_fps,
        requested_lift=body.lift_type,
    )

    # Invalidate previously rendered Story MP4 if lift type changed
    story_path = s_dir / "story_export.mp4"
    if story_path.exists():
        story_path.unlink()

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
    _save_analysis(s_dir, result)
    return result


@app.get("/api/sessions/{session_id}", response_model=AnalysisResult)
def get_session_analysis(session_id: str) -> AnalysisResult:
    s_dir = _session_dir(session_id)
    return _load_analysis(s_dir)


@app.get("/api/sessions/{session_id}/video")
def stream_session_video(session_id: str) -> FileResponse:
    s_dir = _session_dir(session_id)
    raw_path = s_dir / "raw_poses.json"
    if raw_path.exists():
        source_name = json.loads(raw_path.read_text(encoding="utf-8")).get("source_file", "source.mp4")
        video_path = s_dir / source_name
    else:
        matches = list(s_dir.glob("source.*"))
        if not matches:
            raise HTTPException(status_code=404, detail="Source video not found.")
        video_path = matches[0]

    return FileResponse(video_path, filename=video_path.name)


@app.post("/api/sessions/{session_id}/export", response_model=AnalysisResult)
def export_story_mp4(session_id: str) -> AnalysisResult:
    s_dir = _session_dir(session_id)
    analysis = _load_analysis(s_dir)

    raw_data = json.loads((s_dir / "raw_poses.json").read_text(encoding="utf-8"))
    source_path = s_dir / raw_data["source_file"]
    story_path = s_dir / "story_export.mp4"

    if not story_path.exists():
        render_story_video(
            source_video_path=source_path,
            analysis=analysis,
            output_mp4_path=story_path,
        )

    analysis.export_available = True
    analysis.export_url = f"/api/sessions/{session_id}/export/download"
    _save_analysis(s_dir, analysis)
    return analysis


@app.get("/api/sessions/{session_id}/export/download")
def download_story_mp4(session_id: str) -> FileResponse:
    s_dir = _session_dir(session_id)
    story_path = s_dir / "story_export.mp4"
    if not story_path.exists():
        raise HTTPException(status_code=404, detail="Story MP4 has not been generated yet.")
    analysis = _load_analysis(s_dir)
    filename = f"lift_better_{analysis.lift_type}_{analysis.summary.rep_count}reps.mp4"
    return FileResponse(story_path, media_type="video/mp4", filename=filename)


# Serve compiled iOS Standalone PWA directly from FastAPI on a single LAN/Tailscale URL
FRONTEND_DIST = BASE_DIR.parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="pwa")
