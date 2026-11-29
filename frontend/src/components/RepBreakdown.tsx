import React from 'react';
import type { LiftType, RepMetric } from '../types';

interface RepBreakdownProps {
  reps: RepMetric[];
  liftType: LiftType;
  onJumpToRep: (timeSec: number) => void;
}

export const RepBreakdown: React.FC<RepBreakdownProps> = ({
  reps,
  liftType,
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
    <div className="rep-table-wrap">
      <table className="rep-table">
        <thead>
          <tr>
            <th>Rep</th>
            <th>Conc.</th>
            <th>Ecc.</th>
            {liftType === 'squat' && <th>Depth</th>}
            <th>Time</th>
          </tr>
        </thead>
        <tbody>
          {reps.map((rep) => (
            <tr
              key={rep.rep_number}
              className={`rep-row ${rep.is_slowest && reps.length > 1 ? 'slowest-row' : ''}`}
              onClick={() => onJumpToRep(rep.concentric_start_time)}
              title="Tap to jump to rep"
            >
              <td>
                <span className="rep-badge">#{rep.rep_number}</span>
              </td>
              <td>
                <div className="rep-conc-cell">
                  <span className={rep.is_slowest && reps.length > 1 ? 'text-gold bold' : 'bold'}>
                    {rep.concentric_duration.toFixed(2)}s
                  </span>
                  {rep.is_slowest && reps.length > 1 && (
                    <span className="mini-tag gold">GRIND</span>
                  )}
                  {rep.is_fastest && reps.length > 1 && (
                    <span className="mini-tag blue">FAST</span>
                  )}
                </div>
              </td>
              <td className="muted">{rep.eccentric_duration.toFixed(2)}s</td>
              {liftType === 'squat' && (
                <td>
                  {rep.depth_passed === null ? (
                    <span className="muted">—</span>
                  ) : rep.depth_passed ? (
                    <span className="depth-ok">Depth ✓</span>
                  ) : (
                    <span className="depth-high">High</span>
                  )}
                </td>
              )}
              <td className="muted">{rep.concentric_start_time.toFixed(1)}s</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
