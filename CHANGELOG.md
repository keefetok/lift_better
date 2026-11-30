# Changelog

All notable changes to **Lift Better** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-11-30 — POC Release

First complete Proof-of-Concept release of **Lift Better**: a zero-PC, iOS Standalone Home-Screen PWA combining a 12-week powerlifting session tracker with 2-way Google Sheets live sync and 100% on-device video biomechanics & AI RPE analysis.

### Added

#### Workout & Progress Tracker
- **Swipeable 12-Week Program Tracker**: 4-week sliding pill window, collapsible training days, and collapsible individual lift cards styled in a Hevy-inspired OLED Black (`#000000`) & Electric Blue (`#1d9bf0`) theme.
- **27 Color-Coded Exercise Presets**: Distinct movement library across Competition SBD, Squat/Bench/Deadlift variations, accessories, and warm-ups, plus a 4-day Mon/Tue/Thu/Sat split template.
- **Exact RTS Formulas & Targets**: Automated calculation of Volume (`VOL`), Estimated 1RM (`E1RM` rounded via `MROUND(..., 2.5)`), `%1RM Estimated`, and prior-week-anchored `%1RM Target`, paired with `@4`–`@10` RPE dropdown selectors.
- **Spreadsheet Import & Backups**: RTS Google Sheet CSV importer plus local JSON backup/restore in Settings.

#### 2-Way Google Sheets Live Sync
- **Apps Script Web App Bridge (`google_apps_script/Code.gs`)**: Log-only 2-way sync that updates only `ACTUAL LOAD` and `LS RPE` cells while preserving all coach prescriptions and spreadsheet formulas.
- **iOS-Reliable Writeback**: Uses `GET ?action=write` with immediate `onBlur` flush, auto-sync on app resume, Magic Phone Setup Links, and a floating sync confirmation toast.

#### On-Device Video Analysis & Computer Vision
- **100% On-Device MediaPipe Pose CV**: Runs `pose_landmarker_heavy` (with `full` fallback) at `640px` directly on iPhone Safari / Standalone PWA with full-body head, arm, torso, leg, and foot landmarks plus per-joint temporal smoothing.
- **Clip Prep Stage (Trim + 1-Tap Barbell Sleeve Lock + Plate Calibration)**:
  - Quick Start/End trim handles to skip walkout/walk-back and speed up analysis.
  - 1-tap **Barbell Sleeve Optical Tracker** using Zero-Mean Normalized Cross-Correlation (ZNCC) over a fused luminance + Sobel edge map with parabolic sub-pixel refinement.
  - `45cm` (20/25 kg) and `35cm` (10/15 kg) plate diameter calibration for real **Mean Concentric Velocity (`m/s`)** and **Horizontal Bar Drift (`cm`)**.
- **Phase-Colored Bar Path & Form Cues**: Vertical plumb line, Eccentric (Sky Blue) vs Concentric (Emerald) trail coloring, mid-ascent sticking-point diamond markers (`◆`), squat hip-shoot / torso-lean / deadlift wedge / bench J-curve cues, and mobile-native stacked rep telemetry cards.
- **Front / Back L/R Symmetry, Grip & Stance Engine**: Uses MediaPipe 3D `worldLandmarks` to auto-detect `Front / Back`, `3/4 Oblique`, or `Side` camera angles and measure L/R bar tilt, direction-invariant lateral hip shift, shoulder/elbow asymmetry, grip-to-shoulder ratio, forearm verticality angles, and 3D floor-plane toe flare angles with live on-video overlays.
- **9:16 Vertical Story Export**: Renders trimmed `9:16` H.264/MP4 Story videos directly on-device with skeleton, phase-colored bar trail, and synced telemetry chart, opening the native iOS Share Sheet.

#### Hybrid AI RPE Judge & Personal Calibration
- **On-Device Multi-Signal RPE Judge**: Automatically estimates `@5`–`@10` RPE & RIR from lift-specific VBT velocity/tempo curves, intra-set velocity drop-off, sticking-point stalls, form degradation, and final-rep hesitation pauses.
- **Personal Calibration**: Confirming your actual felt RPE saves per-lift calibration samples locally and applies a recency-weighted personal bias to future sets.
- **Optional Gemini AI Coach**: Sends 4 final-rep keyframes plus exact CV telemetry, personal calibration offset, and recent Workout Sheet history to `gemini-2.5-flash` (using your own local Gemini API key) for a visual second opinion and coaching cues.

#### iOS Standalone PWA & Deployment
- **GitHub Pages CI/CD**: Automated Vite build & deployment workflow (`.github/workflows/deploy-pages.yml`) with offline-capable service worker caching (`sw.js`, `v17`).
- **iOS Safari & PWA Fixes**: Native label-bound file picker, DOM-attached offscreen HEVC `.MOV` frame decoding with seek timeouts, monotonic MediaPipe `VIDEO` timestamps across multiple uploads, and synced uncropped `fit-contain` video playback.
