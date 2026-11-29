import type {
  CameraViewAngle,
  JointPoint,
  LiftType,
  RepMetric,
  SymmetryReport,
  WorldJointPoint,
} from '../types';
import type { RawPoseFrame } from './clientBiomechanics';

export interface PerFrameSymmetry {
  bar_tilt_deg: number | null;
  hip_shift_pct: number | null;
  left_forearm_deg: number | null;
  right_forearm_deg: number | null;
  left_toe_deg: number | null;
  right_toe_deg: number | null;
}

function median(vals: number[]): number {
  if (!vals.length) return 0;
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 !== 0 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

function dist3D(a: WorldJointPoint, b: WorldJointPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/**
 * Computes 3D toe-out flare angle (in degrees) on the horizontal (X, Z) floor plane
 * relative to the lifter's own pelvis sagittal forward axis, so it works whether
 * filmed from Front, Back, or 3/4 Oblique!
 */
function computeToeAngles3D(
  wj: Record<string, WorldJointPoint> | undefined
): { left: number | null; right: number | null } {
  if (!wj) return { left: null, right: null };
  const lHip = wj.left_hip;
  const rHip = wj.right_hip;
  if (!lHip || !rHip || Math.min(lHip.visibility, rHip.visibility) < 0.35) {
    return { left: null, right: null };
  }

  // Pelvis lateral axis on horizontal ground plane (MediaPipe world: X right, Y down, Z depth)
  const rx = rHip.x - lHip.x;
  const rz = rHip.z - lHip.z;
  const rLen = Math.hypot(rx, rz);
  if (rLen < 0.04) return { left: null, right: null };

  // Unit vector pointing toward lifter's anatomical RIGHT on floor
  const rightUx = rx / rLen;
  const rightUz = rz / rLen;

  // Sagittal forward axis perpendicular to pelvis on floor
  const fwdUx = -rightUz;
  const fwdUz = rightUx;

  const calcSide = (side: 'left' | 'right'): number | null => {
    const heel = wj[`${side}_heel`];
    const toe = wj[`${side}_foot_index`];
    if (!heel || !toe || Math.min(heel.visibility, toe.visibility) < 0.4) return null;

    const fx = toe.x - heel.x;
    const fz = toe.z - heel.z;
    const footPlanarLen = Math.hypot(fx, fz);
    if (footPlanarLen < 0.04) return null;

    const fwdMag = Math.abs(fx * fwdUx + fz * fwdUz);
    // Outward component: +rightU for right foot, -rightU for left foot
    const outSign = side === 'right' ? 1 : -1;
    const outComp = (fx * rightUx + fz * rightUz) * outSign;

    const deg = (Math.atan2(outComp, Math.max(0.02, fwdMag)) * 180) / Math.PI;
    const clamped = Math.max(-15, Math.min(68, deg));
    return Math.round(clamped * 10) / 10;
  };

  return {
    left: calcSide('left'),
    right: calcSide('right'),
  };
}

/**
 * Fallback 2D toe flare estimator for Front/Back views when worldLandmarks aren't present
 */
function computeToeAngles2D(
  joints: Record<string, JointPoint>,
  aspect: number
): { left: number | null; right: number | null } {
  const lHip = joints.left_hip;
  const rHip = joints.right_hip;
  if (!lHip || !rHip) return { left: null, right: null };
  // Screen X sign pointing toward lifter's anatomical RIGHT
  const rightDir = Math.sign(rHip.x - lHip.x) || 1;

  const calcSide = (side: 'left' | 'right'): number | null => {
    const heel = joints[`${side}_heel`];
    const toe = joints[`${side}_foot_index`];
    const ankle = joints[`${side}_ankle`];
    if (!heel || !toe || Math.min(heel.visibility, toe.visibility) < 0.45) return null;

    const dxOut = (toe.x - heel.x) * aspect * (side === 'right' ? rightDir : -rightDir);
    const refLen = ankle
      ? Math.max(0.025, Math.hypot((toe.x - ankle.x) * aspect, toe.y - ankle.y))
      : 0.045;
    const sinApprox = Math.max(-0.35, Math.min(0.92, dxOut / (refLen * 1.15)));
    return Math.round(((Math.asin(sinApprox) * 180) / Math.PI) * 10) / 10;
  };

  return {
    left: calcSide('left'),
    right: calcSide('right'),
  };
}

export function analyzeSymmetryAndSetup(
  rawFrames: RawPoseFrame[],
  reps: RepMetric[],
  liftType: LiftType,
  aspect: number
): {
  report: SymmetryReport;
  perFrame: PerFrameSymmetry[];
} {
  const n = rawFrames.length;
  const perFrame: PerFrameSymmetry[] = [];

  const lateralRatios: number[] = [];
  const bilateralVisScores: number[] = [];

  const signedBarTilts: number[] = []; // + = Right hand lower, - = Left hand lower
  const shoulderTilts: number[] = [];
  const signedHipShifts: number[] = []; // + = Shift toward Right hip, - = Shift toward Left hip

  const gripRatios: number[] = [];
  const stanceRatios: number[] = [];
  const leftForearms: number[] = [];
  const rightForearms: number[] = [];
  const elbowFlareDiffs: number[] = [];
  const leftToes: number[] = [];
  const rightToes: number[] = [];

  // Identify active movement frames (inside detected reps, or all frames if 0 reps)
  const isInActiveRep = (t: number): boolean => {
    if (!reps.length) return true;
    return reps.some((r) => t >= r.start_time - 0.1 && t <= r.end_time + 0.1);
  };

  const isNearBottomOrDrive = (t: number): boolean => {
    if (!reps.length) return true;
    return reps.some(
      (r) =>
        t >= r.bottom_time - 0.25 &&
        t <= r.concentric_start_time + Math.max(0.35, 0.55 * r.concentric_duration)
    );
  };

  for (let i = 0; i < n; i += 1) {
    const rf = rawFrames[i];
    const j = rf.joints;
    const wj = rf.world_joints;
    const active = isInActiveRep(rf.timestamp);
    const keyZone = isNearBottomOrDrive(rf.timestamp);

    const lSh = j.left_shoulder;
    const rSh = j.right_shoulder;
    const lHip = j.left_hip;
    const rHip = j.right_hip;
    const lElb = j.left_elbow;
    const rElb = j.right_elbow;
    const lWr = j.left_wrist;
    const rWr = j.right_wrist;
    const lAnk = j.left_ankle;
    const rAnk = j.right_ankle;

    // 1. Camera viewpoint ratio
    if (lSh && rSh && lHip && rHip) {
      const minVis = Math.min(lSh.visibility, rSh.visibility, lHip.visibility, rHip.visibility);
      bilateralVisScores.push(minVis);
      if (minVis >= 0.35) {
        const shSpanX = Math.abs(lSh.x - rSh.x) * aspect;
        const midShX = 0.5 * (lSh.x + rSh.x) * aspect;
        const midShY = 0.5 * (lSh.y + rSh.y);
        const midHipX = 0.5 * (lHip.x + rHip.x) * aspect;
        const midHipY = 0.5 * (lHip.y + rHip.y);
        const torso2D = Math.max(0.05, Math.hypot(midShX - midHipX, midShY - midHipY));
        lateralRatios.push(shSpanX / torso2D);
      }
    }

    // Screen X sign pointing toward lifter's anatomical RIGHT (works for BOTH Front and Back views!)
    const rightScreenSign =
      lSh && rSh && Math.abs(rSh.x - lSh.x) > 0.02
        ? Math.sign(rSh.x - lSh.x)
        : lHip && rHip && Math.abs(rHip.x - lHip.x) > 0.02
          ? Math.sign(rHip.x - lHip.x)
          : 1;

    // 2. Wrist-to-wrist Bar Tilt (deg; + = Right hand lower, - = Left hand lower)
    let frameBarTilt: number | null = null;
    if (lWr && rWr && Math.min(lWr.visibility, rWr.visibility) >= 0.42) {
      const spanX = Math.abs(rWr.x - lWr.x) * aspect;
      if (spanX >= 0.05) {
        const dyRightMinusLeft = rWr.y - lWr.y; // +y is lower on screen
        const signedDeg = (Math.atan2(dyRightMinusLeft, spanX) * 180) / Math.PI;
        frameBarTilt = Math.round(signedDeg * 10) / 10;
        if (active) signedBarTilts.push(frameBarTilt);
      }
    }

    // Shoulder shelf tilt
    if (active && lSh && rSh && Math.min(lSh.visibility, rSh.visibility) >= 0.45) {
      const shSpan = Math.abs(rSh.x - lSh.x) * aspect;
      if (shSpan >= 0.05) {
        const shDeg = (Math.atan2(Math.abs(rSh.y - lSh.y), shSpan) * 180) / Math.PI;
        shoulderTilts.push(shDeg);
      }
    }

    // 3. Lateral Hip Shift (% of stance width; + = Right shift, - = Left shift)
    let frameHipShift: number | null = null;
    if (
      lHip &&
      rHip &&
      lAnk &&
      rAnk &&
      Math.min(lHip.visibility, rHip.visibility, lAnk.visibility, rAnk.visibility) >= 0.42
    ) {
      const stanceW = Math.abs(rAnk.x - lAnk.x);
      if (stanceW >= 0.045) {
        const midHipX = 0.5 * (lHip.x + rHip.x);
        const midAnkX = 0.5 * (lAnk.x + rAnk.x);
        const pct = (((midHipX - midAnkX) * rightScreenSign) / stanceW) * 100;
        if (Math.abs(pct) <= 45) {
          frameHipShift = Math.round(pct * 10) / 10;
          if (keyZone) signedHipShifts.push(frameHipShift);
        }
      }
    }

    // 4. Forearm verticality angles (deg; + = outward flare, - = inward tuck)
    let lForeDeg: number | null = null;
    let rForeDeg: number | null = null;
    if (lElb && lWr && Math.min(lElb.visibility, lWr.visibility) >= 0.42) {
      const dxOut = (lWr.x - lElb.x) * aspect * -rightScreenSign;
      const dy = Math.max(0.02, Math.abs(lWr.y - lElb.y));
      lForeDeg = Math.round(((Math.atan2(dxOut, dy) * 180) / Math.PI) * 10) / 10;
      if (keyZone) leftForearms.push(lForeDeg);
    }
    if (rElb && rWr && Math.min(rElb.visibility, rWr.visibility) >= 0.42) {
      const dxOut = (rWr.x - rElb.x) * aspect * rightScreenSign;
      const dy = Math.max(0.02, Math.abs(rWr.y - rElb.y));
      rForeDeg = Math.round(((Math.atan2(dxOut, dy) * 180) / Math.PI) * 10) / 10;
      if (keyZone) rightForearms.push(rForeDeg);
    }

    // Upper-arm / elbow flare symmetry (e.g. chicken-winging on squat or bench)
    if (
      keyZone &&
      lSh &&
      rSh &&
      lElb &&
      rElb &&
      lHip &&
      rHip &&
      Math.min(lSh.visibility, rSh.visibility, lElb.visibility, rElb.visibility) >= 0.45
    ) {
      const lUpper =
        (Math.atan2(Math.abs(lElb.x - lSh.x) * aspect, Math.max(0.02, Math.abs(lElb.y - lSh.y))) *
          180) /
        Math.PI;
      const rUpper =
        (Math.atan2(Math.abs(rElb.x - rSh.x) * aspect, Math.max(0.02, Math.abs(rElb.y - rSh.y))) *
          180) /
        Math.PI;
      elbowFlareDiffs.push(Math.abs(lUpper - rUpper));
    }

    // 5. 3D Grip-to-Shoulder & Stance-to-Shoulder Ratios
    if (wj) {
      const wlSh = wj.left_shoulder;
      const wrSh = wj.right_shoulder;
      const wlWr = wj.left_wrist;
      const wrWr = wj.right_wrist;
      const wlAnk = wj.left_ankle;
      const wrAnk = wj.right_ankle;
      if (wlSh && wrSh && Math.min(wlSh.visibility, wrSh.visibility) >= 0.4) {
        const sh3D = Math.max(0.18, dist3D(wlSh, wrSh));
        if (active && wlWr && wrWr && Math.min(wlWr.visibility, wrWr.visibility) >= 0.4) {
          const gr = dist3D(wlWr, wrWr) / sh3D;
          if (gr >= 0.6 && gr <= 2.8) gripRatios.push(gr);
        }
        if (active && wlAnk && wrAnk && Math.min(wlAnk.visibility, wrAnk.visibility) >= 0.4) {
          const sr = dist3D(wlAnk, wrAnk) / sh3D;
          if (sr >= 0.4 && sr <= 3.2) stanceRatios.push(sr);
        }
      }
    } else if (lSh && rSh && Math.abs(rSh.x - lSh.x) * aspect >= 0.07) {
      const sh2D = Math.abs(rSh.x - lSh.x);
      if (active && lWr && rWr) gripRatios.push(Math.abs(rWr.x - lWr.x) / sh2D);
      if (active && lAnk && rAnk) stanceRatios.push(Math.abs(rAnk.x - lAnk.x) / sh2D);
    }

    // 6. Left / Right Toe Flare Angles (3D primary, 2D front/back fallback)
    const toes3D = computeToeAngles3D(wj);
    const toes2D =
      toes3D.left === null && toes3D.right === null
        ? computeToeAngles2D(j, aspect)
        : { left: null, right: null };
    const fLToe = toes3D.left ?? toes2D.left;
    const fRToe = toes3D.right ?? toes2D.right;

    if (active && fLToe !== null) leftToes.push(fLToe);
    if (active && fRToe !== null) rightToes.push(fRToe);

    perFrame.push({
      bar_tilt_deg: frameBarTilt,
      hip_shift_pct: frameHipShift,
      left_forearm_deg: lForeDeg,
      right_forearm_deg: rForeDeg,
      left_toe_deg: fLToe,
      right_toe_deg: fRToe,
    });
  }

  const medLat = lateralRatios.length ? median(lateralRatios) : 0;
  const medBiVis = bilateralVisScores.length ? median(bilateralVisScores) : 0;

  let cameraView: CameraViewAngle = 'side';
  if (medLat >= 0.5 && medBiVis >= 0.45) cameraView = 'front_back';
  else if (medLat >= 0.3 && medBiVis >= 0.4) cameraView = 'oblique';

  const confidence: SymmetryReport['confidence'] =
    cameraView === 'front_back'
      ? 'high'
      : cameraView === 'oblique'
        ? 'moderate'
        : 'low_side_view';

  const isSideView = cameraView === 'side';

  // Aggregate L/R metrics (2D frontal metrics require front_back or oblique view; 3D ratios/toes work in oblique + front_back)
  const absTilts = signedBarTilts.map((v) => Math.abs(v));
  const avgBarTilt =
    !isSideView && absTilts.length ? Math.round(median(absTilts) * 10) / 10 : null;
  const maxBarTilt =
    !isSideView && absTilts.length
      ? Math.round(Math.max(...absTilts.slice(0, 200)) * 10) / 10
      : null;
  const medSignedTilt = !isSideView && signedBarTilts.length ? median(signedBarTilts) : 0;
  const lowerHandSide: SymmetryReport['lower_hand_side'] =
    avgBarTilt === null
      ? null
      : Math.abs(medSignedTilt) < 1.8
        ? 'even'
        : medSignedTilt > 0
          ? 'right'
          : 'left';

  const shoulderTilt =
    !isSideView && shoulderTilts.length ? Math.round(median(shoulderTilts) * 10) / 10 : null;

  let hipShiftPct: number | null = null;
  let hipShiftSide: SymmetryReport['hip_shift_side'] = null;
  if (!isSideView && signedHipShifts.length && liftType !== 'bench') {
    const medShift = median(signedHipShifts);
    hipShiftPct = Math.round(Math.abs(medShift) * 10) / 10;
    hipShiftSide =
      hipShiftPct < 4.0 ? 'centered' : medShift > 0 ? 'right' : 'left';
  }

  const gripRatio = gripRatios.length ? Math.round(median(gripRatios) * 100) / 100 : null;
  const gripLabel: SymmetryReport['grip_width_label'] =
    gripRatio === null
      ? null
      : gripRatio < 1.32
        ? 'Narrow'
        : gripRatio <= 1.72
          ? 'Medium'
          : 'Wide';

  const lFore = !isSideView && leftForearms.length ? Math.round(median(leftForearms)) : null;
  const rFore = !isSideView && rightForearms.length ? Math.round(median(rightForearms)) : null;
  const foreDiff = lFore !== null && rFore !== null ? Math.round(Math.abs(lFore - rFore)) : null;
  const elbowDiff =
    !isSideView && elbowFlareDiffs.length ? Math.round(median(elbowFlareDiffs)) : null;

  const stanceRatio = stanceRatios.length ? Math.round(median(stanceRatios) * 100) / 100 : null;
  const stanceLabel: SymmetryReport['stance_width_label'] =
    stanceRatio === null
      ? null
      : stanceRatio < 1.18
        ? 'Narrow / Conv'
        : stanceRatio <= 1.62
          ? 'Medium'
          : 'Wide / Sumo';

  const lToe = leftToes.length ? Math.round(median(leftToes)) : null;
  const rToe = rightToes.length ? Math.round(median(rightToes)) : null;
  const toeDiff = lToe !== null && rToe !== null ? Math.round(Math.abs(lToe - rToe)) : null;

  // Build concise, high-signal powerlifting symmetry findings
  const findings: SymmetryReport['findings'] = [];

  if (isSideView) {
    findings.push({
      text: 'Side profile detected — film directly from Front or Back to unlock high-precision L/R Hip Shift, Bar Tilt & Forearm Symmetry.',
      tone: 'neutral',
    });
  } else {
    // 1. Bar / Lockout Level
    if (avgBarTilt !== null) {
      if (avgBarTilt >= 3.0 && lowerHandSide && lowerHandSide !== 'even') {
        findings.push({
          text: `Bar tilts ${avgBarTilt.toFixed(1)}° (${lowerHandSide.toUpperCase()} side lower during drive)`,
          tone: 'warn',
        });
      } else {
        findings.push({
          text: `Even L/R bar level (${avgBarTilt.toFixed(1)}° avg tilt) ✓`,
          tone: 'good',
        });
      }
    }

    // 2. Hip shift (Squat / Deadlift)
    if (hipShiftPct !== null && liftType !== 'bench') {
      if (hipShiftPct >= 5.0 && hipShiftSide && hipShiftSide !== 'centered') {
        findings.push({
          text: `Lateral hip shift: ${hipShiftPct.toFixed(1)}% toward ${hipShiftSide.toUpperCase()} out of bottom`,
          tone: 'warn',
        });
      } else {
        findings.push({
          text: `Centered pelvis (${hipShiftPct.toFixed(1)}% lateral shift) ✓`,
          tone: 'good',
        });
      }
    }

    // 3. Forearm / Grip Symmetry (especially Bench & Squat back view)
    if (lFore !== null && rFore !== null) {
      if (foreDiff !== null && foreDiff >= 6) {
        findings.push({
          text: `Forearm angle L/R mismatch: L ${lFore}° vs R ${rFore}° (${foreDiff}° diff — check grip centering)`,
          tone: 'warn',
        });
      } else if (liftType === 'bench') {
        const avgAbsFore = 0.5 * (Math.abs(lFore) + Math.abs(rFore));
        if (avgAbsFore <= 10) {
          findings.push({
            text: `Stacked vertical forearms on bench (L ${lFore}° · R ${rFore}°) ✓`,
            tone: 'good',
          });
        } else {
          findings.push({
            text: `Forearm flare L ${lFore}° · R ${rFore}° (${(lFore + rFore) > 0 ? 'wide-grip angle' : 'tucked close-grip'})`,
            tone: 'neutral',
          });
        }
      }
    }

    if (elbowDiff !== null && elbowDiff >= 8 && liftType === 'squat') {
      findings.push({
        text: `Uneven squat elbow flare (${elbowDiff}° L/R diff — check upper-back lat tightness)`,
        tone: 'warn',
      });
    }
  }

  // 4. Toe flare symmetry (3D works across views when feet are visible)
  if (lToe !== null && rToe !== null && liftType !== 'bench') {
    if (toeDiff !== null && toeDiff >= 8) {
      findings.push({
        text: `Asymmetric toe-out flare: L ${lToe}° vs R ${rToe}° (${toeDiff}° diff)`,
        tone: 'warn',
      });
    } else {
      findings.push({
        text: `Balanced toe flare: L ${lToe}° · R ${rToe}° ✓`,
        tone: 'good',
      });
    }
  }

  return {
    report: {
      camera_view: cameraView,
      confidence,
      max_bar_tilt_deg: maxBarTilt,
      avg_bar_tilt_deg: avgBarTilt,
      lower_hand_side: lowerHandSide,
      shoulder_tilt_deg: shoulderTilt,
      hip_shift_pct: hipShiftPct,
      hip_shift_side: hipShiftSide,
      grip_shoulder_ratio: gripRatio,
      grip_width_label: gripLabel,
      left_forearm_deg: lFore,
      right_forearm_deg: rFore,
      forearm_diff_deg: foreDiff,
      elbow_flare_diff_deg: elbowDiff,
      stance_shoulder_ratio: stanceRatio,
      stance_width_label: stanceLabel,
      left_toe_deg: lToe,
      right_toe_deg: rToe,
      toe_diff_deg: toeDiff,
      findings,
    },
    perFrame,
  };
}
