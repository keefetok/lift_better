import React, { useEffect, useState } from 'react';
import { Brain, Check, Gauge, Loader2, Sparkles } from 'lucide-react';
import type { AnalysisResult, GeminiCoachVerdict } from '../types';
import { askGeminiRpeCoach, getGeminiApiKey } from '../utils/geminiRpeCoach';
import { saveCalibrationSample } from '../utils/rpeJudge';

interface RpeJudgePanelProps {
  analysis: AnalysisResult;
  videoUrl: string;
  onCalibrationUpdated: () => void;
  onOpenSettings: () => void;
}

const RPE_CHOICES = [5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];

export const RpeJudgePanel: React.FC<RpeJudgePanelProps> = ({
  analysis,
  videoUrl,
  onCalibrationUpdated,
  onOpenSettings,
}) => {
  const estimate = analysis.summary.rpe_judge;
  const [feltRpe, setFeltRpe] = useState<number>(estimate?.rpe ?? 8);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [isAskingGemini, setIsAskingGemini] = useState(false);
  const [geminiVerdict, setGeminiVerdict] = useState<GeminiCoachVerdict | null>(null);
  const [geminiErr, setGeminiErr] = useState<string | null>(null);

  useEffect(() => {
    setFeltRpe(estimate?.rpe ?? 8);
    setSavedNotice(null);
    setGeminiVerdict(null);
    setGeminiErr(null);
  }, [analysis.session_id, analysis.lift_type, estimate?.rpe]);

  if (!estimate || !analysis.reps.length) return null;

  const hasGeminiKey = Boolean(getGeminiApiKey());
  const lastRep = analysis.reps[analysis.reps.length - 1];

  const handleSaveCalibration = () => {
    const all = saveCalibrationSample({
      lift_type: analysis.lift_type,
      actual_rpe: feltRpe,
      estimated_raw_rpe: estimate.base_vbt_rpe,
      last_rep_velocity_ms: lastRep.mean_velocity_ms ?? null,
      last_rep_conc_sec: lastRep.concentric_duration,
      dropoff_pct: analysis.summary.velocity_dropoff_pct,
      rep_count: analysis.reps.length,
    });
    const liftCount = all.filter((s) => s.lift_type === analysis.lift_type).length;
    onCalibrationUpdated();
    setSavedNotice(
      `Saved @${feltRpe}! ${analysis.lift_type.charAt(0).toUpperCase() + analysis.lift_type.slice(1)} judge calibrated (${liftCount} ${liftCount === 1 ? 'set' : 'sets'}).`
    );
    window.setTimeout(() => setSavedNotice(null), 4000);
  };

  const handleAskGemini = async () => {
    setGeminiErr(null);
    setIsAskingGemini(true);
    try {
      const verdict = await askGeminiRpeCoach(analysis, videoUrl);
      setGeminiVerdict(verdict);
    } catch (err) {
      setGeminiErr(err instanceof Error ? err.message : 'Gemini AI Coach failed');
    } finally {
      setIsAskingGemini(false);
    }
  };

  return (
    <div className="panel-card rpe-judge-card">
      <div className="panel-header">
        <h3>
          <Gauge size={17} /> AI RPE Judge
        </h3>
        <span className={`rpe-conf-pill ${estimate.calibrated ? 'cal' : estimate.confidence}`}>
          {estimate.calibrated
            ? `Calibrated (${estimate.calibration_samples}) ✓`
            : estimate.confidence === 'high'
              ? 'VBT + Kinematics'
              : 'Tempo + Kinematics'}
        </span>
      </div>

      {/* Hero RPE Score Row */}
      <div className="rpe-hero-row">
        <div className="rpe-score-badge">
          <span className="rpe-at">@</span>
          <strong>{estimate.rpe % 1 === 0 ? estimate.rpe.toFixed(0) : estimate.rpe.toFixed(1)}</strong>
        </div>
        <div className="rpe-hero-meta">
          <div className="rpe-rir-title">{estimate.rir_label}</div>
          <p className="rpe-summary-text">{estimate.summary}</p>
        </div>
      </div>

      {/* Transparent Factor Breakdown Chips */}
      <div className="rpe-factors-wrap">
        {estimate.factors.map((f, idx) => (
          <span key={idx} className={`rpe-factor-chip ${f.impact}`}>
            <span className="rf-label">{f.label}:</span> <b>{f.value}</b>
          </span>
        ))}
      </div>

      {/* Personal Calibration Bar */}
      <div className="rpe-calibrate-box">
        <div className="rpe-cal-top">
          <span className="rpe-cal-label">Teach your personal RPE curve</span>
          <div className="rpe-cal-controls">
            <select
              className="rpe-cal-select"
              value={feltRpe}
              onChange={(e) => setFeltRpe(parseFloat(e.target.value))}
              aria-label="Actual felt RPE"
            >
              {RPE_CHOICES.map((val) => (
                <option key={val} value={val}>
                  @{val % 1 === 0 ? val.toFixed(0) : val.toFixed(1)}
                </option>
              ))}
            </select>
            <button type="button" className="rpe-cal-btn" onClick={handleSaveCalibration}>
              <Check size={14} /> Confirm RPE
            </button>
          </div>
        </div>
        {savedNotice && <div className="rpe-cal-toast">{savedNotice}</div>}
      </div>

      {/* Optional Multimodal Gemini AI Coach Second Opinion */}
      <div className="gemini-coach-section">
        {hasGeminiKey ? (
          <button
            type="button"
            className="gemini-ask-btn"
            onClick={handleAskGemini}
            disabled={isAskingGemini}
          >
            {isAskingGemini ? (
              <>
                <Loader2 size={15} className="spin" /> Reviewing final-rep keyframes...
              </>
            ) : (
              <>
                <Sparkles size={15} /> Ask Gemini AI Coach (Visual + Telemetry)
              </>
            )}
          </button>
        ) : (
          <button type="button" className="gemini-setup-btn" onClick={onOpenSettings}>
            <Brain size={15} /> Want a visual AI second opinion? Add free Gemini API key in iOS App
          </button>
        )}

        {geminiErr && <div className="gemini-err-line">{geminiErr}</div>}

        {geminiVerdict && (
          <div className="gemini-verdict-box">
            <div className="gemini-verdict-head">
              <span className="gemini-tag">
                <Sparkles size={12} /> Gemini Coach
              </span>
              <strong className="gemini-rpe-pill">
                @{geminiVerdict.rpe % 1 === 0 ? geminiVerdict.rpe.toFixed(0) : geminiVerdict.rpe.toFixed(1)}{' '}
                · {geminiVerdict.rir_label}
              </strong>
            </div>
            <p className="gemini-verdict-text">{geminiVerdict.verdict}</p>
            {geminiVerdict.cues.length > 0 && (
              <ul className="gemini-cues-list">
                {geminiVerdict.cues.map((cue, idx) => (
                  <li key={idx}>{cue}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
