# Lift Better — Powerlifting Video Analyzer POC

A Proof-of-Concept web application for analysing **Squat**, **Bench Press**, and **Deadlift** videos with:
- **MediaPipe Pose CV Tracking**: Tracks ankle, knee, hip, shoulder, elbow, wrist, and barbell collar path from uploaded gym clips.
- **Synced Interactive Player (React + Vite + Canvas)**: 60fps skeleton overlay, barbell path trail, live joint angles / IPF squat depth indicator, and clickable bar-height telemetry graph.
- **Velocity / Rep Segmentation**: Automatically segments eccentric vs. concentric phases, calculates rep speed (`s`), highlights the slowest grind rep, and measures velocity drop-off %.
- **Instagram Story Export (`9:16` H.264 `.mp4`)**: Renders a shareable vertical composite video with the pose skeleton, lift header, concentric rep bands, and moving playhead cursor.

## Quick Start

### 1. Start the FastAPI Backend (Port `8000`)
```powershell
cd c:\Users\Admin\OneDrive\Desktop\Projects\lift_better\backend
..\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. Start the React + Vite Frontend (Port `5173`)
```powershell
cd c:\Users\Admin\OneDrive\Desktop\Projects\lift_better\frontend
& "C:\Program Files\nodejs\npm.cmd" run dev
```

Then open **http://localhost:5173** in your browser.
