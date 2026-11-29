import React, { useCallback, useEffect, useRef } from 'react';
import type { FramePose, RepMetric } from '../types';

interface BarHeightChartProps {
  frames: FramePose[];
  reps: RepMetric[];
  startTime?: number;
  duration: number;
  currentTime: number;
  onSeek: (timeSec: number) => void;
}

export const BarHeightChart: React.FC<BarHeightChartProps> = ({
  frames,
  reps,
  startTime = 0,
  duration,
  currentTime,
  onSeek,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDraggingRef = useRef(false);
  const hasVelocity = reps.some(
    (r) => r.mean_velocity_ms !== null && r.mean_velocity_ms !== undefined
  );

  const getPlotRect = (width: number, height: number) => {
    const x0 = 18;
    const x1 = width - 18;
    const y0 = 28;
    const y1 = height - 28;
    return { x0, y0, x1, y1, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  };

  const clientXToTime = useCallback(
    (clientX: number) => {
      const canvas = canvasRef.current;
      if (!canvas || duration <= 0) return startTime;
      const rect = canvas.getBoundingClientRect();
      const { x0, w } = getPlotRect(rect.width, rect.height);
      const relX = clientX - rect.left - x0;
      const ratio = Math.max(0, Math.min(1, relX / w));
      return startTime + ratio * duration;
    },
    [duration, startTime]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const cssWidth = canvas.clientWidth || 380;
    const cssHeight = canvas.clientHeight || 168;

    if (canvas.width !== Math.round(cssWidth * dpr) || canvas.height !== Math.round(cssHeight * dpr)) {
      canvas.width = Math.round(cssWidth * dpr);
      canvas.height = Math.round(cssHeight * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const { x0, y0, x1, y1, w, h } = getPlotRect(cssWidth, cssHeight);
    const safeDur = Math.max(0.01, duration);

    const timeToX = (t: number) => x0 + Math.max(0, Math.min(1, (t - startTime) / safeDur)) * w;
    const heightToY = (val: number) => y1 - Math.max(0, Math.min(1, val)) * h;

    // Subtle horizontal reference lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1;
    [0, 0.5, 1].forEach((frac) => {
      const gy = y0 + frac * h;
      ctx.beginPath();
      ctx.moveTo(x0, gy);
      ctx.lineTo(x1, gy);
      ctx.stroke();
    });

    // Concentric phase shaded vertical zones + rep numbers + m/s or concentric duration
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    reps.forEach((rep) => {
      const rx0 = timeToX(rep.concentric_start_time);
      const rx1 = Math.max(rx0 + 4, timeToX(rep.end_time));
      const midX = 0.5 * (rx0 + rx1);

      ctx.fillStyle = 'rgba(29, 155, 240, 0.2)';
      ctx.fillRect(rx0, y0, rx1 - rx0, h);

      // Rep number at top
      ctx.font = '600 12px Inter, system-ui, sans-serif';
      ctx.fillStyle = 'rgba(225, 225, 234, 0.9)';
      ctx.fillText(String(rep.rep_number), midX, 14);

      // Velocity (m/s) or concentric duration at bottom
      ctx.font = '700 11px Inter, system-ui, sans-serif';
      ctx.fillStyle =
        rep.is_slowest && reps.length > 1 ? '#f2cc0f' : 'rgba(232, 232, 240, 0.92)';
      const bottomLabel =
        rep.mean_velocity_ms !== null && rep.mean_velocity_ms !== undefined
          ? `${rep.mean_velocity_ms.toFixed(2)}`
          : `${rep.concentric_duration.toFixed(1)}s`;
      ctx.fillText(bottomLabel, midX, cssHeight - 12);
    });

    // Phase-colored bar-height curve
    const validFrames = frames.filter((f) => f.bar_height !== null);
    if (validFrames.length >= 2) {
      ctx.lineWidth = 2.5;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      for (let i = 1; i < validFrames.length; i += 1) {
        const prev = validFrames[i - 1];
        const curr = validFrames[i];
        ctx.beginPath();
        ctx.moveTo(timeToX(prev.timestamp), heightToY(prev.bar_height as number));
        ctx.lineTo(timeToX(curr.timestamp), heightToY(curr.bar_height as number));
        ctx.strokeStyle =
          curr.phase === 'concentric'
            ? '#34d399'
            : curr.phase === 'eccentric'
              ? '#38bdf8'
              : 'rgba(148, 163, 184, 0.65)';
        ctx.stroke();
      }
    }

    // Sticking-point diamond markers on curve
    reps.forEach((rep) => {
      if (rep.sticking_time !== null && rep.sticking_time !== undefined) {
        let bestF = validFrames[0];
        for (const vf of validFrames) {
          if (Math.abs(vf.timestamp - rep.sticking_time) < Math.abs((bestF?.timestamp ?? 0) - rep.sticking_time)) {
            bestF = vf;
          }
        }
        if (bestF && bestF.bar_height !== null) {
          const sx = timeToX(rep.sticking_time);
          const sy = heightToY(bestF.bar_height);
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = '#f97316';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.2;
          ctx.fillRect(-3.8, -3.8, 7.6, 7.6);
          ctx.strokeRect(-3.8, -3.8, 7.6, 7.6);
          ctx.restore();
        }
      }
    });

    // Synced white vertical playhead cursor
    const cursorX = timeToX(currentTime);
    ctx.beginPath();
    ctx.moveTo(cursorX, y0 - 10);
    ctx.lineTo(cursorX, y1 + 6);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.restore();
  }, [frames, reps, startTime, duration, currentTime]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    isDraggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    onSeek(clientXToTime(e.clientX));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDraggingRef.current) return;
    onSeek(clientXToTime(e.clientX));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isDraggingRef.current) {
      isDraggingRef.current = false;
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div className="telemetry-section">
      <div className="chart-card">
        <canvas
          ref={canvasRef}
          className="bar-chart-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          title="Click or drag to scrub through lift"
        />
      </div>
      <div className="chart-captions">
        <span>BAR HEIGHT</span>
        <span className="caption-accent">
          {hasVelocity ? 'MEAN VELOCITY · M/S' : 'REP TIME · SECONDS'}
        </span>
      </div>
    </div>
  );
};
