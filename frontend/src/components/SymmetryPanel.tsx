import React from 'react';
import { Scale } from 'lucide-react';
import type { LiftType, SymmetryReport } from '../types';

interface SymmetryPanelProps {
  symmetry: SymmetryReport;
  liftType: LiftType;
}

export const SymmetryPanel: React.FC<SymmetryPanelProps> = ({ symmetry, liftType }) => {
  const viewBadgeLabel =
    symmetry.camera_view === 'front_back'
      ? 'Front / Back View ✓'
      : symmetry.camera_view === 'oblique'
        ? '3/4 Oblique View'
        : 'Side View';

  const barTiltText =
    symmetry.avg_bar_tilt_deg !== null
      ? symmetry.lower_hand_side && symmetry.lower_hand_side !== 'even'
        ? `${symmetry.avg_bar_tilt_deg.toFixed(1)}° (${symmetry.lower_hand_side === 'right' ? 'R' : 'L'} low)`
        : `${symmetry.avg_bar_tilt_deg.toFixed(1)}° Level`
      : 'Need F/B view';

  const hipShiftText =
    liftType === 'bench'
      ? symmetry.shoulder_tilt_deg !== null
        ? `${symmetry.shoulder_tilt_deg.toFixed(1)}° shldr tilt`
        : 'Bench arch'
      : symmetry.hip_shift_pct !== null
        ? symmetry.hip_shift_side && symmetry.hip_shift_side !== 'centered'
          ? `${symmetry.hip_shift_pct.toFixed(1)}% → ${symmetry.hip_shift_side.toUpperCase()}`
          : `${symmetry.hip_shift_pct.toFixed(1)}% Centered`
        : 'Need F/B view';

  const gripTitle =
    symmetry.grip_shoulder_ratio !== null
      ? `${symmetry.grip_shoulder_ratio.toFixed(2)}× (${symmetry.grip_width_label})`
      : '—';

  const forearmSub =
    symmetry.left_forearm_deg !== null && symmetry.right_forearm_deg !== null
      ? `Forearm L ${symmetry.left_forearm_deg}° · R ${symmetry.right_forearm_deg}°`
      : 'Forearm angle needs F/B view';

  const stanceTitle =
    symmetry.stance_shoulder_ratio !== null
      ? `${symmetry.stance_shoulder_ratio.toFixed(2)}× (${symmetry.stance_width_label})`
      : '—';

  const toeSub =
    symmetry.left_toe_deg !== null && symmetry.right_toe_deg !== null
      ? `Toe flare L ${symmetry.left_toe_deg}° · R ${symmetry.right_toe_deg}°`
      : 'Keep both feet in frame';

  return (
    <div className="panel-card">
      <div className="panel-header">
        <h3>
          <Scale size={17} /> L/R Symmetry, Grip &amp; Stance
        </h3>
        <span className={`view-angle-badge ${symmetry.camera_view}`}>{viewBadgeLabel}</span>
      </div>

      <div className="sym-grid">
        <div className="sym-box">
          <span className="kpi-label">Bar / Wrist Tilt</span>
          <strong
            className={`sym-val ${
              symmetry.avg_bar_tilt_deg !== null && symmetry.avg_bar_tilt_deg >= 3
                ? 'text-gold'
                : ''
            }`}
          >
            {barTiltText}
          </strong>
          {symmetry.max_bar_tilt_deg !== null && (
            <span className="sym-sub">Peak {symmetry.max_bar_tilt_deg.toFixed(1)}°</span>
          )}
        </div>

        <div className="sym-box">
          <span className="kpi-label">
            {liftType === 'bench' ? 'Shoulder Shelf' : 'Lateral Hip Shift'}
          </span>
          <strong
            className={`sym-val ${
              symmetry.hip_shift_pct !== null && symmetry.hip_shift_pct >= 5 ? 'text-gold' : ''
            }`}
          >
            {hipShiftText}
          </strong>
          {symmetry.shoulder_tilt_deg !== null && liftType !== 'bench' && (
            <span className="sym-sub">Shoulder tilt {symmetry.shoulder_tilt_deg.toFixed(1)}°</span>
          )}
        </div>

        <div className="sym-box">
          <span className="kpi-label">Grip Width &amp; Forearms</span>
          <strong className="sym-val text-blue">{gripTitle}</strong>
          <span className="sym-sub">{forearmSub}</span>
        </div>

        <div className="sym-box">
          <span className="kpi-label">Stance &amp; Toe Angle</span>
          <strong className="sym-val">{stanceTitle}</strong>
          <span className="sym-sub">{toeSub}</span>
        </div>
      </div>

      {symmetry.findings.length > 0 && (
        <div className="sym-findings-list">
          {symmetry.findings.map((f, idx) => (
            <div key={idx} className={`rep-cue-line ${f.tone}`}>
              {f.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
