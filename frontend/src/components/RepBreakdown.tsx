import React from 'react';
import type { LiftType, RepMetric } from '../types';

interface RepBreakdownProps {
  reps: RepMetric[];
  liftType: LiftType;
  trimStartSec?: number;
  onJumpToRep: (timeSec: number) => void;
}

export const RepBreakdown: React.FC<RepBreakdownProps> = ({
  reps,
  liftType,
  trimStartSec = 0,
  onJumpToRep,
}) => {
  if (!reps.length) {
    return (
      <div className="empty-reps-box">
        No complete repetitions met prominence thresholds. Try switching the Lift Type above or
        trimming static walkout time.
      </div>
    );
  }

  return (
    <div className="rep-cards-list">
      {reps.map((rep) => {
        const hasVel = rep.mean_velocity_ms !== null && rep.mean_velocity_ms !== undefined;
        const hasDrift = rep.bar_drift_cm !== null && rep.bar_drift_cm !== undefined;
        const relTime = Math.max(0, rep.concentric_start_time - trimStartSec);
        const jumpTarget = rep.sticking_time ?? rep.concentric_start_time;

        return (
          <button
            key={rep.rep_number}
            type="button"
            className={`rep-metric-card ${rep.is_slowest && reps.length > 1 ? 'slowest' : ''}`}
            onClick={() => onJumpToRep(jumpTarget)}
          >
            <div className="rep-card-top">
              <div className="rep-card-left">
                <span className="rep-badge">#{rep.rep_number}</span>
                {hasVel ? (
                  <strong className={rep.is_slowest && reps.length > 1 ? 'text-gold' : 'text-main'}>
                    {rep.mean_velocity_ms!.toFixed(2)} m/s
                  </strong>
                ) : (
                  <strong className={rep.is_slowest && reps.length > 1 ? 'text-gold' : 'text-main'}>
                    {rep.concentric_duration.toFixed(2)}s
                  </strong>
                )}
                {rep.is_slowest && reps.length > 1 && <span className="mini-tag gold">GRIND</span>}
                {rep.is_fastest && reps.length > 1 && <span className="mini-tag blue">FAST</span>}
              </div>

              <span className="rep-time-stamp">{relTime.toFixed(1)}s</span>
            </div>

            <div className="rep-submetrics-row">
              {hasVel && (
                <span className="submetric-chip">
                  Conc <b>{rep.concentric_duration.toFixed(2)}s</b>
                </span>
              )}
              <span className="submetric-chip">
                Ecc <b>{rep.eccentric_duration.toFixed(2)}s</b>
              </span>
              {hasDrift && (
                <span className="submetric-chip">
                  Drift <b>{rep.bar_drift_cm!.toFixed(1)}cm</b>
                </span>
              )}
              {liftType === 'squat' && rep.depth_passed !== null && (
                <span className={rep.depth_passed ? 'depth-ok' : 'depth-high'}>
                  {rep.depth_passed ? 'Depth ✓' : 'High'}
                </span>
              )}
              {rep.sticking_height_pct !== null && rep.sticking_height_pct !== undefined && (
                <span className="sticking-chip">
                  ◆ Stick @ {rep.sticking_height_pct}%
                </span>
              )}
            </div>

            {rep.form_cue && (
              <div className={`rep-cue-line ${rep.form_cue_tone || 'neutral'}`}>
                {rep.form_cue}
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
};
