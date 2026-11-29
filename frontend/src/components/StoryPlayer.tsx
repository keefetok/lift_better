import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react';
import type { AnalysisResult, FramePose } from '../types';
import { BarHeightChart } from './BarHeightChart';

interface StoryPlayerProps {
  analysis: AnalysisResult;
  localVideoUrl: string | null;
  showSkeleton: boolean;
  showBarTrail: boolean;
  showAngles: boolean;
  showSymmetry?: boolean;
  seekRequest: { time: number; seq: number } | null;
}

function findNearestPose(frames: FramePose[], t: number): FramePose | null {
  if (!frames.length) return null;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].timestamp < t) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(frames[lo - 1].timestamp - t) < Math.abs(frames[lo].timestamp - t)) {
    return frames[lo - 1];
  }
  return frames[lo];
}

export const StoryPlayer: React.FC<StoryPlayerProps> = ({
  analysis,
  localVideoUrl,
  showSkeleton,
  showBarTrail,
  showAngles,
  showSymmetry = false,
  seekRequest,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const lastUiTimeRef = useRef<number>(-1);
  const pendingSeekRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);

  const videoSrc = localVideoUrl || analysis.video_url;
  const trimStart = analysis.summary.trim_start_sec ?? 0;
  const trimEnd = analysis.summary.trim_end_sec ?? analysis.metadata.duration;
  const clipDuration = Math.max(0.1, trimEnd - trimStart);

  // Ensure iOS Safari / Standalone PWA decodes and paints the first video frame immediately
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !videoSrc) return;
    v.muted = isMuted;
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', 'true');
    v.setAttribute('x-webkit-airplay', 'deny');

    const initialTarget = Math.max(0.001, trimStart);
    setCurrentTime(initialTarget);
    lastUiTimeRef.current = initialTarget;

    const onLoadedMeta = () => {
      const target = pendingSeekRef.current ?? initialTarget;
      pendingSeekRef.current = null;
      try {
        v.currentTime = Math.min(target, Math.max(0.001, (v.duration || 0.1) - 0.01));
      } catch {
        // Ignore seek errors on initial load
      }
    };

    v.addEventListener('loadedmetadata', onLoadedMeta, { once: true });
    v.load();
    return () => {
      v.removeEventListener('loadedmetadata', onLoadedMeta);
    };
  }, [videoSrc, trimStart]);

  // Keep DOM muted property synced with state
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = isMuted;
    }
  }, [isMuted]);

  // Handle external seek requests (e.g. clicking a rep row)
  useEffect(() => {
    if (!seekRequest || !videoRef.current) return;
    const v = videoRef.current;
    if (v.readyState >= 1) {
      v.currentTime = seekRequest.time;
    } else {
      pendingSeekRef.current = seekRequest.time;
    }
    lastUiTimeRef.current = seekRequest.time;
    setCurrentTime(seekRequest.time);
  }, [seekRequest]);

  // Draw pose overlay onto canvas aligned pixel-for-pixel with rendered video frame
  useEffect(() => {
    let rafId = 0;

    const renderOverlay = () => {
      const video = videoRef.current;
      const canvas = overlayRef.current;
      if (video && canvas) {
        let t = video.currentTime || trimStart;
        // Loop cleanly inside trimmed window [trimStart, trimEnd]
        if (!video.paused && t >= trimEnd - 0.02) {
          video.currentTime = trimStart;
          t = trimStart;
        }
        // Throttle React state updates to ~30Hz (and skip when paused) to prevent iOS jank
        if (Math.abs(t - lastUiTimeRef.current) >= 0.03) {
          lastUiTimeRef.current = t;
          setCurrentTime(t);
        }

        const dpr = window.devicePixelRatio || 1;
        const cw = canvas.clientWidth;
        const ch = canvas.clientHeight;
        if (cw > 0 && ch > 0) {
          if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
            canvas.width = Math.round(cw * dpr);
            canvas.height = Math.round(ch * dpr);
          }

          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.save();
            ctx.scale(dpr, dpr);
            ctx.clearRect(0, 0, cw, ch);

            const vw = video.videoWidth || analysis.metadata.width || cw;
            const vh = video.videoHeight || analysis.metadata.height || ch;
            const videoAspect = vw / Math.max(1, vh);
            const boxAspect = cw / Math.max(1, ch);

            // Exact object-fit: contain projection so 100% of lifter (head to feet) is visible & aligned
            let drawW = cw;
            let drawH = ch;
            let offX = 0;
            let offY = 0;

            if (videoAspect > boxAspect) {
              drawW = cw;
              drawH = cw / videoAspect;
              offY = (ch - drawH) / 2;
            } else {
              drawH = ch;
              drawW = ch * videoAspect;
              offX = (cw - drawW) / 2;
            }

            const toPx = (nx: number, ny: number): [number, number] => [
              offX + nx * drawW,
              offY + ny * drawH,
            ];

            const pose = findNearestPose(analysis.frames, t);

            // Vertical plumb line + phase-colored barbell path + sticking point diamond
            if (showBarTrail) {
              if (analysis.summary.plumb_x !== null && analysis.summary.plumb_x !== undefined) {
                const [px] = toPx(analysis.summary.plumb_x, 0);
                ctx.save();
                ctx.setLineDash([5, 5]);
                ctx.beginPath();
                ctx.moveTo(px, offY + drawH * 0.12);
                ctx.lineTo(px, offY + drawH * 0.88);
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
                ctx.lineWidth = 1.4;
                ctx.stroke();
                ctx.restore();
              }

              const trailFrames = analysis.frames.filter(
                (f) =>
                  f.timestamp <= t &&
                  f.timestamp >= Math.max(trimStart, t - 2.6) &&
                  f.bar_x !== null &&
                  f.bar_y !== null
              );
              if (trailFrames.length >= 2) {
                ctx.lineWidth = 2.8;
                ctx.lineJoin = 'round';
                ctx.lineCap = 'round';
                for (let i = 1; i < trailFrames.length; i += 1) {
                  const prev = trailFrames[i - 1];
                  const curr = trailFrames[i];
                  const [x0, y0] = toPx(prev.bar_x as number, prev.bar_y as number);
                  const [x1, y1] = toPx(curr.bar_x as number, curr.bar_y as number);
                  ctx.beginPath();
                  ctx.moveTo(x0, y0);
                  ctx.lineTo(x1, y1);
                  ctx.strokeStyle =
                    curr.phase === 'eccentric'
                      ? 'rgba(56, 189, 248, 0.9)'
                      : curr.phase === 'concentric'
                        ? 'rgba(52, 211, 153, 0.94)'
                        : 'rgba(242, 204, 15, 0.72)';
                  ctx.stroke();
                }
              }

              // Sticking-point diamond markers
              for (const rep of analysis.reps) {
                if (
                  rep.sticking_time !== null &&
                  rep.sticking_time !== undefined &&
                  rep.sticking_x !== null &&
                  rep.sticking_x !== undefined &&
                  rep.sticking_y !== null &&
                  rep.sticking_y !== undefined &&
                  rep.sticking_time <= t &&
                  rep.sticking_time >= t - 2.8
                ) {
                  const [sx, sy] = toPx(rep.sticking_x, rep.sticking_y);
                  ctx.save();
                  ctx.translate(sx, sy);
                  ctx.rotate(Math.PI / 4);
                  ctx.fillStyle = '#f97316';
                  ctx.strokeStyle = '#ffffff';
                  ctx.lineWidth = 1.4;
                  ctx.fillRect(-4.5, -4.5, 9, 9);
                  ctx.strokeRect(-4.5, -4.5, 9, 9);
                  ctx.restore();
                }
              }
            }

            if (pose && pose.detected && showSkeleton) {
              const dom = analysis.summary.dominant_side;
              const opp = dom === 'left' ? 'right' : 'left';
              const joints = pose.joints;
              const isFrontBack =
                analysis.summary.symmetry?.camera_view === 'front_back' || showSymmetry;

              const drawSegment = (
                aName: string,
                bName: string,
                color: string,
                width: number,
                minVis = 0.4
              ) => {
                const ja = joints[aName];
                const jb = joints[bName];
                if (ja && jb && ja.visibility >= minVis && jb.visibility >= minVis) {
                  const [ax, ay] = toPx(ja.x, ja.y);
                  const [bx, by] = toPx(jb.x, jb.y);
                  ctx.beginPath();
                  ctx.moveTo(ax, ay);
                  ctx.lineTo(bx, by);
                  ctx.strokeStyle = color;
                  ctx.lineWidth = width;
                  ctx.lineCap = 'round';
                  ctx.stroke();
                }
              };

              // 1. Secondary / Opposite side limbs (full brightness in Front/Back or Symmetry mode!)
              const farColor = isFrontBack
                ? 'rgba(56, 189, 248, 0.92)'
                : 'rgba(56, 189, 248, 0.42)';
              const farSegments: [string, string][] = [
                [`${opp}_shoulder`, `${opp}_elbow`],
                [`${opp}_elbow`, `${opp}_wrist`],
                [`${opp}_hip`, `${opp}_shoulder`],
                [`${opp}_hip`, `${opp}_knee`],
                [`${opp}_knee`, `${opp}_ankle`],
                [`${opp}_ankle`, `${opp}_heel`],
                [`${opp}_heel`, `${opp}_foot_index`],
                [`${opp}_ankle`, `${opp}_foot_index`],
              ];
              farSegments.forEach(([a, b]) =>
                drawSegment(a, b, farColor, isFrontBack ? 2.6 : 2, isFrontBack ? 0.38 : 0.45)
              );

              // 2. Core + near-side (dominant) limbs in crisp Electric Blue
              const nearColor = 'rgba(29, 155, 240, 0.96)';
              const nearSegments: [string, string][] = [
                ['left_shoulder', 'right_shoulder'],
                ['left_hip', 'right_hip'],
                [`${dom}_hip`, `${dom}_shoulder`],
                [`${dom}_shoulder`, `${dom}_elbow`],
                [`${dom}_elbow`, `${dom}_wrist`],
                [`${dom}_hip`, `${dom}_knee`],
                [`${dom}_knee`, `${dom}_ankle`],
                [`${dom}_ankle`, `${dom}_heel`],
                [`${dom}_heel`, `${dom}_foot_index`],
                [`${dom}_ankle`, `${dom}_foot_index`],
              ];
              nearSegments.forEach(([a, b]) => drawSegment(a, b, nearColor, 2.7, 0.35));

              // 3. Head & Neck connector (mid-shoulder -> ear/nose)
              const lSh = joints.left_shoulder;
              const rSh = joints.right_shoulder;
              const domSh = joints[`${dom}_shoulder`];
              const headPt =
                (joints[`${dom}_ear`] && joints[`${dom}_ear`].visibility >= 0.4
                  ? joints[`${dom}_ear`]
                  : joints.nose && joints.nose.visibility >= 0.4
                    ? joints.nose
                    : null);
              if (headPt) {
                const neckBase =
                  lSh && rSh && lSh.visibility >= 0.35 && rSh.visibility >= 0.35
                    ? { x: 0.5 * (lSh.x + rSh.x), y: 0.5 * (lSh.y + rSh.y) }
                    : domSh && domSh.visibility >= 0.35
                      ? { x: domSh.x, y: domSh.y }
                      : null;
                if (neckBase) {
                  const [nx, ny] = toPx(neckBase.x, neckBase.y);
                  const [hx, hy] = toPx(headPt.x, headPt.y);
                  ctx.beginPath();
                  ctx.moveTo(nx, ny);
                  ctx.lineTo(hx, hy);
                  ctx.strokeStyle = nearColor;
                  ctx.lineWidth = 2.4;
                  ctx.stroke();

                  // Subtle head halo ring
                  ctx.beginPath();
                  ctx.arc(hx, hy, 8, 0, Math.PI * 2);
                  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
                  ctx.lineWidth = 1.8;
                  ctx.stroke();
                }
              }

              // 4. Joint nodes (near-side bright white, far-side smaller muted white)
              const drawJoint = (name: string, radius: number, alpha: number, minVis: number) => {
                const j = joints[name];
                if (!j || j.visibility < minVis) return;
                const [jx, jy] = toPx(j.x, j.y);
                ctx.beginPath();
                ctx.arc(jx, jy, radius, 0, Math.PI * 2);
                ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
                ctx.fill();
                ctx.lineWidth = 1;
                ctx.strokeStyle = `rgba(14, 16, 22, ${alpha * 0.75})`;
                ctx.stroke();
              };

              [
                `${opp}_shoulder`,
                `${opp}_elbow`,
                `${opp}_wrist`,
                `${opp}_hip`,
                `${opp}_knee`,
                `${opp}_ankle`,
                `${opp}_heel`,
                `${opp}_foot_index`,
              ].forEach((n) =>
                drawJoint(n, isFrontBack ? 4.0 : 3.1, isFrontBack ? 0.95 : 0.55, isFrontBack ? 0.38 : 0.45)
              );

              [
                `${dom}_shoulder`,
                `${dom}_elbow`,
                `${dom}_wrist`,
                `${dom}_hip`,
                `${dom}_knee`,
                `${dom}_ankle`,
                `${dom}_heel`,
                `${dom}_foot_index`,
              ].forEach((n) => drawJoint(n, 4.2, 1, 0.35));

              // 5. Yellow barbell sleeve marker with translucent dark ring
              if (pose.bar_x !== null && pose.bar_y !== null) {
                const [bx, by] = toPx(pose.bar_x, pose.bar_y);
                ctx.beginPath();
                ctx.arc(bx, by, 12, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(18, 18, 24, 0.58)';
                ctx.fill();
                ctx.lineWidth = 1.2;
                ctx.strokeStyle = 'rgba(245, 209, 66, 0.5)';
                ctx.stroke();

                ctx.beginPath();
                ctx.arc(bx, by, 5, 0, Math.PI * 2);
                ctx.fillStyle = '#f5d142';
                ctx.fill();
              }
            }

            // Live L/R Symmetry, Bar Tilt, Hip Shift, Forearm & Toe Flare Overlay
            if (pose && pose.detected && showSymmetry) {
              const j = pose.joints;
              const drawMiniBadge = (x: number, y: number, text: string, color: string) => {
                ctx.font = '700 10.5px Inter, system-ui, sans-serif';
                const tw = ctx.measureText(text).width;
                ctx.fillStyle = 'rgba(10, 12, 18, 0.82)';
                ctx.beginPath();
                ctx.roundRect(x - tw / 2 - 6, y - 9, tw + 12, 18, 6);
                ctx.fill();
                ctx.fillStyle = color;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(text, x, y);
                ctx.textAlign = 'start';
              };

              // Stance midline plumb + lateral hip shift indicator
              const lAnk = j.left_ankle;
              const rAnk = j.right_ankle;
              const lHip = j.left_hip;
              const rHip = j.right_hip;
              if (
                lAnk &&
                rAnk &&
                Math.min(lAnk.visibility, rAnk.visibility) >= 0.4 &&
                Math.abs(lAnk.x - rAnk.x) >= 0.04
              ) {
                const midAnkX = 0.5 * (lAnk.x + rAnk.x);
                const midAnkY = 0.5 * (lAnk.y + rAnk.y);
                const [mx, my] = toPx(midAnkX, midAnkY);
                ctx.save();
                ctx.setLineDash([4, 4]);
                ctx.beginPath();
                ctx.moveTo(mx, offY + drawH * 0.16);
                ctx.lineTo(mx, my + 8);
                ctx.strokeStyle = 'rgba(167, 139, 250, 0.65)';
                ctx.lineWidth = 1.6;
                ctx.stroke();
                ctx.restore();

                if (lHip && rHip && Math.min(lHip.visibility, rHip.visibility) >= 0.4) {
                  const [hx, hy] = toPx(0.5 * (lHip.x + rHip.x), 0.5 * (lHip.y + rHip.y));
                  ctx.beginPath();
                  ctx.moveTo(mx, hy);
                  ctx.lineTo(hx, hy);
                  ctx.strokeStyle =
                    Math.abs(pose.hip_shift_pct ?? 0) >= 5 ? '#f97316' : '#34d399';
                  ctx.lineWidth = 2.4;
                  ctx.stroke();

                  if (pose.hip_shift_pct !== null && pose.hip_shift_pct !== undefined) {
                    const absShift = Math.abs(pose.hip_shift_pct);
                    if (absShift >= 3.5) {
                      drawMiniBadge(
                        0.5 * (mx + hx),
                        hy - 13,
                        `Shift ${absShift.toFixed(0)}%`,
                        absShift >= 5 ? '#fdba74' : '#6ee7b7'
                      );
                    }
                  }
                }
              }

              // Wrist-to-wrist bar level line + tilt angle
              const lWr = j.left_wrist;
              const rWr = j.right_wrist;
              if (
                lWr &&
                rWr &&
                Math.min(lWr.visibility, rWr.visibility) >= 0.42 &&
                Math.abs(lWr.x - rWr.x) >= 0.05
              ) {
                const [lx, ly] = toPx(lWr.x, lWr.y);
                const [rx, ry] = toPx(rWr.x, rWr.y);
                const absTilt = Math.abs(pose.bar_tilt_deg ?? 0);
                ctx.save();
                ctx.setLineDash([5, 4]);
                ctx.beginPath();
                ctx.moveTo(lx, ly);
                ctx.lineTo(rx, ry);
                ctx.strokeStyle = absTilt >= 3 ? 'rgba(242, 204, 15, 0.92)' : 'rgba(52, 211, 153, 0.9)';
                ctx.lineWidth = 2.1;
                ctx.stroke();
                ctx.restore();

                if (pose.bar_tilt_deg !== null && pose.bar_tilt_deg !== undefined) {
                  drawMiniBadge(
                    0.5 * (lx + rx),
                    0.5 * (ly + ry) - 14,
                    `Tilt ${absTilt.toFixed(1)}°`,
                    absTilt >= 3 ? '#f2cc0f' : '#6ee7b7'
                  );
                }
              }

              // Left & Right Forearm angle callouts
              if (
                j.left_elbow &&
                j.left_elbow.visibility >= 0.45 &&
                pose.left_forearm_deg !== null &&
                pose.left_forearm_deg !== undefined
              ) {
                const [ex, ey] = toPx(j.left_elbow.x, j.left_elbow.y);
                drawMiniBadge(ex - 18, ey, `L ${Math.round(pose.left_forearm_deg)}°`, '#38bdf8');
              }
              if (
                j.right_elbow &&
                j.right_elbow.visibility >= 0.45 &&
                pose.right_forearm_deg !== null &&
                pose.right_forearm_deg !== undefined
              ) {
                const [ex, ey] = toPx(j.right_elbow.x, j.right_elbow.y);
                drawMiniBadge(ex + 18, ey, `R ${Math.round(pose.right_forearm_deg)}°`, '#38bdf8');
              }

              // Left & Right Toe flare callouts
              if (
                j.left_foot_index &&
                j.left_foot_index.visibility >= 0.45 &&
                pose.left_toe_deg !== null &&
                pose.left_toe_deg !== undefined
              ) {
                const [tx, ty] = toPx(j.left_foot_index.x, j.left_foot_index.y);
                drawMiniBadge(tx, ty + 14, `L ${Math.round(pose.left_toe_deg)}°`, '#e2e8f0');
              }
              if (
                j.right_foot_index &&
                j.right_foot_index.visibility >= 0.45 &&
                pose.right_toe_deg !== null &&
                pose.right_toe_deg !== undefined
              ) {
                const [tx, ty] = toPx(j.right_foot_index.x, j.right_foot_index.y);
                drawMiniBadge(tx, ty + 14, `R ${Math.round(pose.right_toe_deg)}°`, '#e2e8f0');
              }
            }

            // Optional powerlifting angle, torso lean & depth HUD pill
            if (pose && showAngles && (pose.knee_angle !== null || pose.hip_angle !== null)) {
              const parts: string[] = [];
              if (pose.knee_angle !== null) parts.push(`Knee ${pose.knee_angle.toFixed(0)}°`);
              if (pose.torso_lean_deg !== null && pose.torso_lean_deg !== undefined) {
                parts.push(`Lean ${pose.torso_lean_deg.toFixed(0)}°`);
              } else if (pose.hip_angle !== null) {
                parts.push(`Hip ${pose.hip_angle.toFixed(0)}°`);
              }
              if (analysis.lift_type === 'squat' && pose.hip_below_knee) {
                parts.push('DEPTH ✓');
              }
              const label = parts.join('  ·  ');
              ctx.font = '600 12px Inter, system-ui, sans-serif';
              const textW = ctx.measureText(label).width;
              const pillW = textW + 20;
              const pillH = 26;
              ctx.fillStyle = 'rgba(12, 12, 16, 0.78)';
              ctx.beginPath();
              ctx.roundRect(12, 12, pillW, pillH, 8);
              ctx.fill();

              ctx.fillStyle = pose.hip_below_knee ? '#68d391' : '#f4f4f6';
              ctx.textBaseline = 'middle';
              ctx.fillText(label, 22, 12 + pillH / 2);
            }

            ctx.restore();
          }
        }
      }
      rafId = requestAnimationFrame(renderOverlay);
    };

    rafId = requestAnimationFrame(renderOverlay);
    return () => cancelAnimationFrame(rafId);
  }, [analysis, showSkeleton, showBarTrail, showAngles, showSymmetry, trimStart, trimEnd]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.muted = isMuted;
      const playPromise = v.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // iOS Safari fallback: force muted if unmuted autoplay/play was rejected
          v.muted = true;
          setIsMuted(true);
          v.play().catch(() => {});
        });
      }
    } else {
      v.pause();
    }
  };

  const handleSeek = (t: number) => {
    const v = videoRef.current;
    if (!v) return;
    const clamped = Math.max(trimStart, Math.min(trimEnd, t));
    if (v.readyState >= 1) {
      v.currentTime = clamped;
    } else {
      pendingSeekRef.current = clamped;
    }
    lastUiTimeRef.current = clamped;
    setCurrentTime(clamped);
  };

  const stepFrame = (dir: -1 | 1) => {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    const dt = 1 / (analysis.metadata.fps || 30);
    handleSeek(v.currentTime + dir * dt);
  };

  const cycleSpeed = () => {
    const speeds = [1, 0.5, 0.25];
    const next = speeds[(speeds.indexOf(playbackRate) + 1) % speeds.length];
    setPlaybackRate(next);
    if (videoRef.current) {
      videoRef.current.playbackRate = next;
    }
  };

  const liftHeading = {
    squat: 'SQUAT',
    bench: 'BENCH PRESS',
    deadlift: 'DEADLIFT',
  }[analysis.lift_type];

  const repCount = analysis.summary.rep_count;

  return (
    <div className="story-card">
      <div className="video-viewport" onClick={togglePlay}>
        <video
          ref={videoRef}
          src={videoSrc}
          className="lift-video fit-contain"
          preload="auto"
          playsInline
          muted={isMuted}
          loop
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
        />
        <canvas ref={overlayRef} className="pose-overlay-canvas" />
        {!isPlaying && (
          <div className="video-play-overlay" aria-hidden="true">
            <div className="video-play-badge">
              <Play size={24} fill="#ffffff" />
            </div>
          </div>
        )}
      </div>

      <div className="transport-bar">
        <div className="transport-left">
          <button type="button" className="icon-btn" onClick={togglePlay} title="Play / Pause">
            {isPlaying ? <Pause size={16} /> : <Play size={16} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => stepFrame(-1)}
            title="Previous frame"
          >
            <SkipBack size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => stepFrame(1)}
            title="Next frame"
          >
            <SkipForward size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => handleSeek(trimStart)}
            title="Restart clip"
          >
            <RotateCcw size={14} />
          </button>
          <span className="timecode">
            {Math.max(0, currentTime - trimStart).toFixed(2)}s / {clipDuration.toFixed(2)}s
          </span>
        </div>

        <div className="transport-right">
          <button type="button" className="speed-pill" onClick={cycleSpeed}>
            {playbackRate}x
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setIsMuted((m) => !m)}
            title="Mute / Unmute"
          >
            {isMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>
        </div>
      </div>

      {showBarTrail && (
        <div className="path-legend-row">
          <span className="legend-item">
            <i className="legend-dot ecc" /> Eccentric
          </span>
          <span className="legend-item">
            <i className="legend-dot conc" /> Concentric
          </span>
          <span className="legend-item">
            <i className="legend-diamond" /> Sticking Pt
          </span>
          <span className="legend-item">
            <i className="legend-plumb" /> Plumb
          </span>
        </div>
      )}

      <div className="story-headline-row">
        <h2 className="story-lift-title">{liftHeading}</h2>
        <span className="story-rep-count">
          {repCount} {repCount === 1 ? 'REP' : 'REPS'}
        </span>
      </div>

      <BarHeightChart
        frames={analysis.frames}
        reps={analysis.reps}
        startTime={trimStart}
        duration={clipDuration}
        currentTime={currentTime}
        onSeek={handleSeek}
      />
    </div>
  );
};
