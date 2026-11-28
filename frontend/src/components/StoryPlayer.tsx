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
  seekRequest,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);

  const videoSrc = localVideoUrl || analysis.video_url;

  // Handle external seek requests (e.g. clicking a rep row)
  useEffect(() => {
    if (!seekRequest || !videoRef.current) return;
    videoRef.current.currentTime = seekRequest.time;
    setCurrentTime(seekRequest.time);
  }, [seekRequest]);

  // Draw pose overlay onto canvas aligned with rendered video box
  useEffect(() => {
    let rafId = 0;

    const renderOverlay = () => {
      const video = videoRef.current;
      const canvas = overlayRef.current;
      if (video && canvas) {
        const t = video.currentTime || 0;
        setCurrentTime(t);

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

            // Compute actual rendered sub-rectangle for object-fit: cover / contain
            const useContain = videoAspect > 1.35;
            let drawW = cw;
            let drawH = ch;
            let offX = 0;
            let offY = 0;

            if (useContain) {
              if (videoAspect > boxAspect) {
                drawW = cw;
                drawH = cw / videoAspect;
                offY = (ch - drawH) / 2;
              } else {
                drawH = ch;
                drawW = ch * videoAspect;
                offX = (cw - drawW) / 2;
              }
            } else {
              // object-fit: cover for vertical / 3:4 gym clips
              if (videoAspect > boxAspect) {
                drawH = ch;
                drawW = ch * videoAspect;
                offX = (cw - drawW) / 2;
              } else {
                drawW = cw;
                drawH = cw / videoAspect;
                offY = (ch - drawH) / 2;
              }
            }

            const toPx = (nx: number, ny: number): [number, number] => [
              offX + nx * drawW,
              offY + ny * drawH,
            ];

            const pose = findNearestPose(analysis.frames, t);

            // Trailing barbell path up to current timestamp
            if (showBarTrail) {
              const trailFrames = analysis.frames.filter(
                (f) =>
                  f.timestamp <= t &&
                  f.timestamp >= Math.max(0, t - 2.2) &&
                  f.bar_x !== null &&
                  f.bar_y !== null
              );
              if (trailFrames.length >= 2) {
                ctx.beginPath();
                trailFrames.forEach((tf, i) => {
                  const [bx, by] = toPx(tf.bar_x as number, tf.bar_y as number);
                  if (i === 0) ctx.moveTo(bx, by);
                  else ctx.lineTo(bx, by);
                });
                ctx.strokeStyle = 'rgba(242, 204, 15, 0.62)';
                ctx.lineWidth = 2.5;
                ctx.lineJoin = 'round';
                ctx.stroke();
              }
            }

            if (pose && pose.detected && showSkeleton) {
              const dom = analysis.summary.dominant_side;
              const joints = pose.joints;
              const segments: [string, string][] = [
                ['left_ankle', 'left_knee'],
                ['left_knee', 'left_hip'],
                ['right_ankle', 'right_knee'],
                ['right_knee', 'right_hip'],
                ['left_hip', 'right_hip'],
                [`${dom}_hip`, `${dom}_shoulder`],
                [`${dom}_shoulder`, `${dom}_elbow`],
                [`${dom}_elbow`, `${dom}_wrist`],
              ];

              // Electric Blue skeleton lines matching Hevy palette
              ctx.strokeStyle = 'rgba(29, 155, 240, 0.95)';
              ctx.lineWidth = 2.5;
              ctx.lineCap = 'round';

              segments.forEach(([aName, bName]) => {
                const ja = joints[aName];
                const jb = joints[bName];
                if (ja && jb && ja.visibility >= 0.3 && jb.visibility >= 0.3) {
                  const [ax, ay] = toPx(ja.x, ja.y);
                  const [bx, by] = toPx(jb.x, jb.y);
                  ctx.beginPath();
                  ctx.moveTo(ax, ay);
                  ctx.lineTo(bx, by);
                  ctx.stroke();
                }
              });

              // White joint nodes
              const nodeNames = [
                'left_ankle',
                'left_knee',
                'left_hip',
                'right_ankle',
                'right_knee',
                'right_hip',
                `${dom}_shoulder`,
                `${dom}_elbow`,
                `${dom}_wrist`,
              ];
              nodeNames.forEach((name) => {
                const j = joints[name];
                if (j && j.visibility >= 0.3) {
                  const [jx, jy] = toPx(j.x, j.y);
                  ctx.beginPath();
                  ctx.arc(jx, jy, 4.2, 0, Math.PI * 2);
                  ctx.fillStyle = '#ffffff';
                  ctx.fill();
                  ctx.lineWidth = 1;
                  ctx.strokeStyle = 'rgba(20, 20, 26, 0.7)';
                  ctx.stroke();
                }
              });

              // Yellow barbell sleeve marker with translucent dark ring
              if (pose.bar_x !== null && pose.bar_y !== null) {
                const [bx, by] = toPx(pose.bar_x, pose.bar_y);
                ctx.beginPath();
                ctx.arc(bx, by, 12, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(18, 18, 24, 0.58)';
                ctx.fill();
                ctx.lineWidth = 1;
                ctx.strokeStyle = 'rgba(245, 209, 66, 0.45)';
                ctx.stroke();

                ctx.beginPath();
                ctx.arc(bx, by, 5, 0, Math.PI * 2);
                ctx.fillStyle = '#f5d142';
                ctx.fill();
              }
            }

            // Optional powerlifting angle & depth HUD pill
            if (pose && showAngles && (pose.knee_angle !== null || pose.hip_angle !== null)) {
              const parts: string[] = [];
              if (pose.knee_angle !== null) parts.push(`Knee ${pose.knee_angle.toFixed(0)}°`);
              if (pose.hip_angle !== null) parts.push(`Hip ${pose.hip_angle.toFixed(0)}°`);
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
  }, [analysis, showSkeleton, showBarTrail, showAngles]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play();
    } else {
      v.pause();
    }
  };

  const handleSeek = (t: number) => {
    const v = videoRef.current;
    if (!v) return;
    const clamped = Math.max(0, Math.min(analysis.metadata.duration || v.duration || 0, t));
    v.currentTime = clamped;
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

  const isWideVideo =
    analysis.metadata.width / Math.max(1, analysis.metadata.height) > 1.35;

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
          className={`lift-video ${isWideVideo ? 'fit-contain' : 'fit-cover'}`}
          playsInline
          muted={isMuted}
          loop
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
        />
        <canvas ref={overlayRef} className="pose-overlay-canvas" />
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
            onClick={() => handleSeek(0)}
            title="Restart clip"
          >
            <RotateCcw size={14} />
          </button>
          <span className="timecode">
            {currentTime.toFixed(2)}s / {analysis.metadata.duration.toFixed(2)}s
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

      <div className="story-headline-row">
        <h2 className="story-lift-title">{liftHeading}</h2>
        <span className="story-rep-count">
          {repCount} {repCount === 1 ? 'REP' : 'REPS'}
        </span>
      </div>

      <BarHeightChart
        frames={analysis.frames}
        reps={analysis.reps}
        duration={analysis.metadata.duration}
        currentTime={currentTime}
        onSeek={handleSeek}
      />
    </div>
  );
};
