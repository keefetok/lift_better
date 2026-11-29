import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, Minus, Plus, RotateCcw, Scissors, Sparkles, X } from 'lucide-react';
import type { ClipPrepConfig, LiftInputType } from '../types';

interface ClipPrepStageProps {
  videoUrl: string;
  initialLift: LiftInputType;
  onCancel: () => void;
  onStartAnalysis: (lift: LiftInputType, config: ClipPrepConfig) => void;
}

const PLATE_PRESETS: Array<{ label: string; meters: number }> = [
  { label: '45cm (20/25kg)', meters: 0.45 },
  { label: '35cm (10/15kg)', meters: 0.35 },
  { label: 'No Plate', meters: 0 },
];

export const ClipPrepStage: React.FC<ClipPrepStageProps> = ({
  videoUrl,
  initialLift,
  onCancel,
  onStartAnalysis,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [liftMode, setLiftMode] = useState<LiftInputType>(initialLift);
  const [duration, setDuration] = useState<number>(0);
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(0);
  const [previewTime, setPreviewTime] = useState<number>(0);

  const [sleeveAnchor, setSleeveAnchor] = useState<{ x: number; y: number } | null>(null);
  const [plateMeters, setPlateMeters] = useState<number>(0.45);
  const [plateNormHeight, setPlateNormHeight] = useState<number>(0.18);

  // Load iOS video metadata & paint initial frame
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !videoUrl) return;
    v.muted = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', 'true');
    v.setAttribute('x-webkit-airplay', 'deny');

    const onMeta = () => {
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 10;
      setDuration(dur);
      setTrimStart(0);
      setTrimEnd(Math.round(dur * 10) / 10);
      setPreviewTime(0.01);
      try {
        v.currentTime = 0.01;
      } catch {
        // Ignore early seek error
      }
    };

    v.addEventListener('loadedmetadata', onMeta);
    v.load();
    return () => {
      v.removeEventListener('loadedmetadata', onMeta);
    };
  }, [videoUrl]);

  // Keep video frame synced to previewTime
  useEffect(() => {
    const v = videoRef.current;
    if (!v || v.readyState < 1) return;
    const safeT = Math.max(0.001, Math.min((duration || v.duration || 1) - 0.01, previewTime));
    if (Math.abs(v.currentTime - safeT) > 0.015) {
      try {
        v.currentTime = safeT;
      } catch {
        // Ignore transient iOS seek error
      }
    }
  }, [previewTime, duration]);

  // Compute exact object-fit: contain sub-rect inside viewport
  const getContainBox = () => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas) return { cw: 1, ch: 1, offX: 0, offY: 0, drawW: 1, drawH: 1 };
    const cw = canvas.clientWidth || 1;
    const ch = canvas.clientHeight || 1;
    const vw = video?.videoWidth || cw;
    const vh = video?.videoHeight || ch;
    const videoAspect = vw / Math.max(1, vh);
    const boxAspect = cw / Math.max(1, ch);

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
    return { cw, ch, offX, offY, drawW, drawH };
  };

  // Render sleeve crosshair + 45cm plate calibration ring
  useEffect(() => {
    let rafId = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = window.devicePixelRatio || 1;
        const { cw, ch, offX, offY, drawW, drawH } = getContainBox();
        if (cw > 1 && ch > 1) {
          if (
            canvas.width !== Math.round(cw * dpr) ||
            canvas.height !== Math.round(ch * dpr)
          ) {
            canvas.width = Math.round(cw * dpr);
            canvas.height = Math.round(ch * dpr);
          }
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.save();
            ctx.scale(dpr, dpr);
            ctx.clearRect(0, 0, cw, ch);

            if (sleeveAnchor) {
              const cx = offX + sleeveAnchor.x * drawW;
              const cy = offY + sleeveAnchor.y * drawH;

              // Dashed plate diameter circle (true geometric circle on screen)
              if (plateMeters > 0) {
                const plateRadiusPx = Math.max(10, 0.5 * plateNormHeight * drawH);
                ctx.save();
                ctx.beginPath();
                ctx.arc(cx, cy, plateRadiusPx, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(29, 155, 240, 0.1)';
                ctx.fill();
                ctx.setLineDash([6, 5]);
                ctx.lineWidth = 2;
                ctx.strokeStyle = 'rgba(56, 189, 248, 0.92)';
                ctx.stroke();
                ctx.restore();

                // Plate size tag above ring
                const tag = `${Math.round(plateMeters * 100)}cm plate`;
                ctx.font = '700 11px Inter, system-ui, sans-serif';
                const tw = ctx.measureText(tag).width;
                const ty = Math.max(18, cy - plateRadiusPx - 12);
                ctx.fillStyle = 'rgba(10, 14, 22, 0.85)';
                ctx.beginPath();
                ctx.roundRect(cx - tw / 2 - 8, ty - 10, tw + 16, 20, 999);
                ctx.fill();
                ctx.fillStyle = '#38bdf8';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(tag, cx, ty);
              }

              // Precision barbell sleeve target crosshair
              ctx.beginPath();
              ctx.arc(cx, cy, 13, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(14, 14, 18, 0.68)';
              ctx.fill();
              ctx.lineWidth = 2;
              ctx.strokeStyle = '#f2cc0f';
              ctx.stroke();

              ctx.beginPath();
              ctx.moveTo(cx - 19, cy);
              ctx.lineTo(cx - 7, cy);
              ctx.moveTo(cx + 7, cy);
              ctx.lineTo(cx + 19, cy);
              ctx.moveTo(cx, cy - 19);
              ctx.lineTo(cx, cy - 7);
              ctx.moveTo(cx, cy + 7);
              ctx.lineTo(cx, cy + 19);
              ctx.strokeStyle = '#f2cc0f';
              ctx.lineWidth = 1.8;
              ctx.stroke();

              ctx.beginPath();
              ctx.arc(cx, cy, 4, 0, Math.PI * 2);
              ctx.fillStyle = '#f2cc0f';
              ctx.fill();
            }

            ctx.restore();
          }
        }
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [sleeveAnchor, plateMeters, plateNormHeight]);

  const placeAnchorFromClientPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const { offX, offY, drawW, drawH } = getContainBox();
    const nx = (clientX - rect.left - offX) / Math.max(1, drawW);
    const ny = (clientY - rect.top - offY) / Math.max(1, drawH);
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return;

    // Ensure anchor is placed on the start frame so tracking begins cleanly from trimStart
    setPreviewTime(trimStart || 0.01);
    setSleeveAnchor({
      x: Math.round(nx * 10000) / 10000,
      y: Math.round(ny * 10000) / 10000,
    });
  };

  const trimmedLen = Math.max(0.4, (trimEnd || duration) - trimStart);
  const savedSec = Math.max(0, duration - trimmedLen);

  const handleConfirm = () => {
    onStartAnalysis(liftMode, {
      trimStartSec: Math.round(trimStart * 100) / 100,
      trimEndSec: Math.round((trimEnd > trimStart + 0.4 ? trimEnd : duration) * 100) / 100,
      sleeveAnchor,
      plateNormHeight: sleeveAnchor && plateMeters > 0 ? plateNormHeight : null,
      plateDiameterMeters: plateMeters,
    });
  };

  return (
    <div className="prep-card">
      <div className="prep-header">
        <div>
          <h3>Trim &amp; Lock Barbell Sleeve</h3>
          <p>Trim walkout, then tap the center of the barbell endcap on the start frame.</p>
        </div>
        <button type="button" className="icon-btn" onClick={onCancel} title="Cancel">
          <X size={18} />
        </button>
      </div>

      <div
        className="prep-viewport"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          placeAnchorFromClientPoint(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (e.buttons > 0) {
            placeAnchorFromClientPoint(e.clientX, e.clientY);
          }
        }}
      >
        <video
          ref={videoRef}
          src={videoUrl}
          className="lift-video fit-contain"
          preload="auto"
          playsInline
          muted
        />
        <canvas ref={canvasRef} className="pose-overlay-canvas" />

        <div className="prep-hud-top">
          <span className={`prep-status-pill ${sleeveAnchor ? 'locked' : ''}`}>
            <Crosshair size={13} />
            {sleeveAnchor ? 'Barbell Sleeve Locked ✓' : 'Tap Barbell Endcap'}
          </span>
          {sleeveAnchor && (
            <button
              type="button"
              className="prep-reset-btn"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                setSleeveAnchor(null);
              }}
            >
              <RotateCcw size={12} /> Clear
            </button>
          )}
        </div>
      </div>

      {/* Plate Calibration Section */}
      <div className="prep-section">
        <div className="prep-row-head">
          <span className="prep-label">Plate Calibration (for m/s &amp; cm drift)</span>
          <div className="plate-preset-pills">
            {PLATE_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className={`mini-choice ${plateMeters === p.meters ? 'active' : ''}`}
                onClick={() => setPlateMeters(p.meters)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {sleeveAnchor && plateMeters > 0 && (
          <div className="plate-ring-slider-row">
            <span className="sub-hint">Match blue circle to plate edge:</span>
            <div className="ring-controls">
              <button
                type="button"
                className="nudge-btn"
                onClick={() => setPlateNormHeight((v) => Math.max(0.05, +(v - 0.01).toFixed(3)))}
              >
                <Minus size={14} />
              </button>
              <input
                type="range"
                min={0.05}
                max={0.5}
                step={0.005}
                value={plateNormHeight}
                onChange={(e) => setPlateNormHeight(parseFloat(e.target.value))}
                className="prep-range"
              />
              <button
                type="button"
                className="nudge-btn"
                onClick={() => setPlateNormHeight((v) => Math.min(0.5, +(v + 0.01).toFixed(3)))}
              >
                <Plus size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Quick Start / End Trim Section */}
      {duration > 0.8 && (
        <div className="prep-section">
          <div className="prep-row-head">
            <span className="prep-label">
              <Scissors size={14} /> Quick Trim ({trimmedLen.toFixed(1)}s
              {savedSec >= 0.8 ? ` · skips ${savedSec.toFixed(1)}s setup` : ''})
            </span>
          </div>

          <div className="trim-grid">
            <label className="trim-slider-box">
              <div className="trim-meta">
                <span>Start (Unrack)</span>
                <strong>{trimStart.toFixed(1)}s</strong>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(0.1, (trimEnd || duration) - 0.5)}
                step={0.1}
                value={trimStart}
                onChange={(e) => {
                  const next = Math.min(parseFloat(e.target.value), (trimEnd || duration) - 0.5);
                  setTrimStart(next);
                  setPreviewTime(next);
                }}
                className="prep-range"
              />
            </label>

            <label className="trim-slider-box">
              <div className="trim-meta">
                <span>End (Rerack)</span>
                <strong>{(trimEnd || duration).toFixed(1)}s</strong>
              </div>
              <input
                type="range"
                min={Math.min(duration, trimStart + 0.5)}
                max={Math.max(0.5, duration)}
                step={0.1}
                value={trimEnd || duration}
                onChange={(e) => {
                  const next = Math.max(parseFloat(e.target.value), trimStart + 0.5);
                  setTrimEnd(next);
                  setPreviewTime(next);
                }}
                onPointerUp={() => setPreviewTime(trimStart || 0.01)}
                onTouchEnd={() => setPreviewTime(trimStart || 0.01)}
                className="prep-range"
              />
            </label>
          </div>
        </div>
      )}

      {/* Lift Type Pills */}
      <div className="prep-section">
        <div className="prep-row-head">
          <span className="prep-label">Lift Mode</span>
          <div className="lift-preset-group">
            {(['auto', 'squat', 'bench', 'deadlift'] as LiftInputType[]).map((lt) => (
              <button
                key={lt}
                type="button"
                className={`pill-choice ${liftMode === lt ? 'active' : ''}`}
                onClick={() => setLiftMode(lt)}
              >
                {lt === 'auto'
                  ? 'Auto'
                  : lt === 'bench'
                    ? 'Bench'
                    : lt.charAt(0).toUpperCase() + lt.slice(1)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="prep-footer">
        <button type="button" className="secondary-btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="primary-btn prep-go-btn" onClick={handleConfirm}>
          <Sparkles size={16} />
          {sleeveAnchor
            ? `Analyze Set (${trimmedLen.toFixed(1)}s · Sleeve Locked)`
            : `Analyze Set (${trimmedLen.toFixed(1)}s · Auto Pose)`}
        </button>
      </div>
    </div>
  );
};
