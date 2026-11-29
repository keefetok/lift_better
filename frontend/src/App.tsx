import React, { useEffect, useState } from 'react';
import {
  Activity,
  ClipboardList,
  Crosshair,
  Dumbbell,
  Eye,
  Loader2,
  Plus,
  Settings,
  Share,
  Sparkles,
  Upload,
  Video,
} from 'lucide-react';
import {
  exportAndShareStoryVideo,
  loadSampleSquatSession,
  updateSessionLiftType,
  uploadAndAnalyzeVideo,
  writeLocalProgram,
} from './api';
import { ClipPrepStage } from './components/ClipPrepStage';
import { IosSettings } from './components/IosSettings';
import { ProgramTracker } from './components/ProgramTracker';
import { RepBreakdown } from './components/RepBreakdown';
import { RpeJudgePanel } from './components/RpeJudgePanel';
import { StoryPlayer } from './components/StoryPlayer';
import { SymmetryPanel } from './components/SymmetryPanel';
import type { AnalysisResult, ClipPrepConfig, LiftInputType, LiftType } from './types';
import { consumeMagicSyncHash, pullProgramFromGoogleSheet } from './utils/googleSheetsSync';
import { computeOnDeviceRpeJudge } from './utils/rpeJudge';

type AppTab = 'tracker' | 'analyzer' | 'settings';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<AppTab>('tracker');
  const [trackerReloadKey, setTrackerReloadKey] = useState(0);
  const [selectedInputLift, setSelectedInputLift] = useState<LiftInputType>('auto');
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [localVideoUrl, setLocalVideoUrl] = useState<string | null>(null);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [isPreppingClip, setIsPreppingClip] = useState(false);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progressInfo, setProgressInfo] = useState<{ pct: number; stage: string }>({
    pct: 0,
    stage: '',
  });
  const [isExporting, setIsExporting] = useState(false);
  const [exportPct, setExportPct] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [showSkeleton, setShowSkeleton] = useState(true);
  const [showBarTrail, setShowBarTrail] = useState(true);
  const [showAngles, setShowAngles] = useState(false);
  const [showSymmetry, setShowSymmetry] = useState(false);
  const [seekRequest, setSeekRequest] = useState<{ time: number; seq: number } | null>(null);

  // Auto-configure Google Sheet Sync when opened via a Magic Phone Setup Link (#sheet_url=...)
  useEffect(() => {
    const importedCfg = consumeMagicSyncHash();
    if (!importedCfg) return;
    pullProgramFromGoogleSheet(importedCfg)
      .then(({ program }) => {
        writeLocalProgram(program);
        setTrackerReloadKey((k) => k + 1);
      })
      .catch(() => {
        setTrackerReloadKey((k) => k + 1);
      });
  }, []);

  const handleFileSelected = (file: File) => {
    setErrorMsg(null);
    if (localVideoUrl) {
      URL.revokeObjectURL(localVideoUrl);
    }
    const objUrl = URL.createObjectURL(file);
    setSourceFile(file);
    setLocalVideoUrl(objUrl);
    setIsPreppingClip(true);
  };

  const handleRunPreparedAnalysis = async (
    liftMode: LiftInputType,
    prepConfig: ClipPrepConfig
  ) => {
    if (!sourceFile) return;
    setSelectedInputLift(liftMode);
    setIsPreppingClip(false);
    setErrorMsg(null);
    setIsAnalyzing(true);
    setProgressInfo({ pct: 3, stage: 'Preparing clip on device...' });

    try {
      const res = await uploadAndAnalyzeVideo(
        sourceFile,
        liftMode,
        (pct, stage) => {
          setProgressInfo({ pct, stage });
        },
        prepConfig
      );
      setAnalysis(res);
      setShowSymmetry(res.summary.symmetry?.camera_view === 'front_back');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleLoadDemo = async () => {
    setErrorMsg(null);
    setIsPreppingClip(false);
    setSourceFile(null);
    setIsAnalyzing(true);
    setProgressInfo({ pct: 5, stage: 'Generating 5-rep Squat demo...' });
    if (localVideoUrl) {
      URL.revokeObjectURL(localVideoUrl);
      setLocalVideoUrl(null);
    }
    try {
      const res = await loadSampleSquatSession((pct, stage) => {
        setProgressInfo({ pct, stage });
      });
      setAnalysis(res);
      setShowSymmetry(res.summary.symmetry?.camera_view === 'front_back');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load sample squat');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSwitchLiftType = async (lift: LiftType) => {
    if (!analysis || analysis.lift_type === lift) return;
    setErrorMsg(null);
    try {
      const updated = await updateSessionLiftType(analysis.session_id, lift);
      setAnalysis(updated);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to recalculate lift metrics');
    }
  };

  const handleExportStory = async () => {
    if (!analysis) return;
    setErrorMsg(null);
    setIsExporting(true);
    setExportPct(0);
    try {
      await exportAndShareStoryVideo(
        analysis,
        localVideoUrl || analysis.video_url,
        (pct) => setExportPct(pct)
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Story export failed');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="app-shell with-bottom-dock">
      <header className="top-nav">
        <div className="brand">
          <div className="brand-icon">
            <Dumbbell size={19} />
          </div>
          <div>
            <div className="brand-title-row">
              <h1>Lift Better</h1>
              <span className="poc-pill">iOS</span>
            </div>
            <p>On-Device Workout Log &amp; Bar-Path AI</p>
          </div>
        </div>

        <div className="nav-actions">
          <input
            id="lift-video-file-input"
            type="file"
            accept="video/*"
            className="sr-file-input"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                setActiveTab('analyzer');
                handleFileSelected(f);
              }
              e.target.value = '';
            }}
          />
          {activeTab === 'analyzer' && analysis && (
            <label
              htmlFor="lift-video-file-input"
              className={`secondary-btn compact-btn ${isAnalyzing ? 'disabled-link' : ''}`}
            >
              <Upload size={15} />
              New Clip
            </label>
          )}
        </div>
      </header>

      {errorMsg && <div className="error-banner">{errorMsg}</div>}

      {activeTab === 'tracker' ? (
        <ProgramTracker reloadKey={trackerReloadKey} />
      ) : activeTab === 'settings' ? (
        <IosSettings onProgramReplaced={() => setTrackerReloadKey((k) => k + 1)} />
      ) : isPreppingClip && localVideoUrl ? (
        <main className="upload-stage">
          <ClipPrepStage
            videoUrl={localVideoUrl}
            initialLift={selectedInputLift}
            onCancel={() => {
              setIsPreppingClip(false);
              if (!analysis && localVideoUrl) {
                URL.revokeObjectURL(localVideoUrl);
                setLocalVideoUrl(null);
                setSourceFile(null);
              }
            }}
            onStartAnalysis={handleRunPreparedAnalysis}
          />
        </main>
      ) : isAnalyzing || !analysis ? (
        <main
          className="upload-stage"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f && !isAnalyzing) handleFileSelected(f);
          }}
        >
          {isAnalyzing ? (
            <div className="analyzing-card">
              <Loader2 size={38} className="spin" />
              <h3>{progressInfo.stage || 'Analyzing on iPhone...'}</h3>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{ width: `${Math.max(5, progressInfo.pct)}%` }}
                />
              </div>
              <p>Running 100% on-device MediaPipe Pose CV — no PC server needed</p>
            </div>
          ) : (
            <>
              <div className="stage-heading">
                <h2>Analyze Lift</h2>
                <p>
                  Choose a clip from your iPhone Photo Library (or film a set) to track bar height,
                  rep speed, and sticking points directly on your phone.
                </p>
              </div>

              <div className="mode-bar-card">
                <span className="preset-label">Lift Mode</span>
                <div className="lift-preset-group">
                  {(['auto', 'squat', 'bench', 'deadlift'] as LiftInputType[]).map((lt) => (
                    <button
                      key={lt}
                      type="button"
                      className={`pill-choice ${selectedInputLift === lt ? 'active' : ''}`}
                      onClick={() => setSelectedInputLift(lt)}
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

              <h3 className="section-subhead">Start Analysis</h3>
              <div className="action-tiles-grid">
                <label htmlFor="lift-video-file-input" className="hevy-tile primary-tile">
                  <Plus size={28} className="tile-icon" />
                  <span className="tile-title">Choose from Photos</span>
                  <span className="tile-caption">100% On-Device AI</span>
                </label>

                <button type="button" className="hevy-tile" onClick={handleLoadDemo}>
                  <Sparkles size={26} className="tile-icon" />
                  <span className="tile-title">5-Rep Squat Demo</span>
                  <span className="tile-caption">Instant sample clip</span>
                </button>
              </div>
            </>
          )}
        </main>
      ) : (
        <main className="workspace-grid">
          <section className="story-column">
            <StoryPlayer
              analysis={analysis}
              localVideoUrl={localVideoUrl}
              showSkeleton={showSkeleton}
              showBarTrail={showBarTrail}
              showAngles={showAngles}
              showSymmetry={showSymmetry}
              seekRequest={seekRequest}
            />
          </section>

          <section className="inspector-column">
            <div className="panel-card">
              <div className="panel-header">
                <h3>
                  <Activity size={17} /> Set Telemetry &amp; Controls
                </h3>
                <div className="header-badges">
                  {analysis.summary.tracking_mode === 'sleeve_locked' && (
                    <span className="sleeve-badge">
                      <Crosshair size={12} /> Sleeve
                      {analysis.summary.calibrated_plate_cm
                        ? ` · ${analysis.summary.calibrated_plate_cm}cm`
                        : ''}
                    </span>
                  )}
                  <span className="side-tag">
                    {analysis.summary.dominant_side.toUpperCase()} side
                  </span>
                </div>
              </div>

              {sourceFile && localVideoUrl && (
                <button
                  type="button"
                  className="retrim-bar-btn"
                  onClick={() => setIsPreppingClip(true)}
                >
                  <Crosshair size={14} />
                  {analysis.summary.tracking_mode === 'sleeve_locked'
                    ? 'Adjust Trim / Re-lock Barbell Sleeve'
                    : 'Tap to Lock Barbell Sleeve & 45cm Plate (m/s)'}
                </button>
              )}

              <div className="control-row">
                <span className="control-label">Lift</span>
                <div className="segmented-tabs">
                  {(['squat', 'bench', 'deadlift'] as LiftType[]).map((lt) => (
                    <button
                      key={lt}
                      type="button"
                      className={`seg-tab ${analysis.lift_type === lt ? 'active' : ''}`}
                      onClick={() => handleSwitchLiftType(lt)}
                    >
                      {lt === 'bench' ? 'Bench' : lt.charAt(0).toUpperCase() + lt.slice(1)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="control-row">
                <span className="control-label">
                  <Eye size={14} /> Overlays
                </span>
                <div className="toggle-chips">
                  <button
                    type="button"
                    className={`chip ${showSkeleton ? 'on' : ''}`}
                    onClick={() => setShowSkeleton((v) => !v)}
                  >
                    Skeleton
                  </button>
                  <button
                    type="button"
                    className={`chip ${showBarTrail ? 'on' : ''}`}
                    onClick={() => setShowBarTrail((v) => !v)}
                  >
                    Bar Trail
                  </button>
                  <button
                    type="button"
                    className={`chip ${showAngles ? 'on' : ''}`}
                    onClick={() => setShowAngles((v) => !v)}
                  >
                    Angles &amp; Depth
                  </button>
                  <button
                    type="button"
                    className={`chip ${showSymmetry ? 'on' : ''}`}
                    onClick={() => setShowSymmetry((v) => !v)}
                  >
                    L/R Symmetry
                  </button>
                </div>
              </div>

              <div className="kpi-grid">
                {analysis.summary.avg_velocity_ms !== null &&
                analysis.summary.avg_velocity_ms !== undefined ? (
                  <>
                    <div className="kpi-box">
                      <span className="kpi-label">Avg Velocity</span>
                      <strong className="kpi-val">
                        {analysis.summary.avg_velocity_ms.toFixed(2)} m/s
                      </strong>
                    </div>
                    <div className="kpi-box">
                      <span className="kpi-label">Fastest Rep</span>
                      <strong className="kpi-val text-blue">
                        {(analysis.summary.fastest_velocity_ms ?? 0).toFixed(2)} m/s
                      </strong>
                    </div>
                    <div className="kpi-box">
                      <span className="kpi-label">Slowest Grind</span>
                      <strong className="kpi-val text-gold">
                        {(analysis.summary.slowest_velocity_ms ?? 0).toFixed(2)} m/s
                      </strong>
                    </div>
                    <div className="kpi-box">
                      <span className="kpi-label">Max Bar Drift</span>
                      <strong className="kpi-val">
                        {analysis.summary.max_drift_cm !== null &&
                        analysis.summary.max_drift_cm !== undefined
                          ? `${analysis.summary.max_drift_cm.toFixed(1)} cm`
                          : `${analysis.summary.velocity_dropoff_pct.toFixed(0)}%`}
                      </strong>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="kpi-box">
                      <span className="kpi-label">Avg Speed</span>
                      <strong className="kpi-val">
                        {analysis.summary.avg_concentric_time.toFixed(2)}s
                      </strong>
                    </div>
                    <div className="kpi-box">
                      <span className="kpi-label">Fastest</span>
                      <strong className="kpi-val text-blue">
                        {analysis.summary.fastest_concentric_time.toFixed(2)}s
                      </strong>
                    </div>
                    <div className="kpi-box">
                      <span className="kpi-label">Slowest Grind</span>
                      <strong className="kpi-val text-gold">
                        {analysis.summary.slowest_concentric_time.toFixed(2)}s
                      </strong>
                    </div>
                    <div className="kpi-box">
                      <span className="kpi-label">Drop-off</span>
                      <strong className="kpi-val">
                        {analysis.summary.velocity_dropoff_pct.toFixed(0)}%
                      </strong>
                    </div>
                  </>
                )}
              </div>

              <div className="export-box">
                <div>
                  <h4>Share / Save Story Video (9:16)</h4>
                  <p>
                    Renders the full vertical Story video directly on your iPhone and opens the
                    native iOS Share Sheet to save to Photos or post to Instagram.
                  </p>
                </div>
                <button
                  type="button"
                  className="primary-btn export-btn"
                  onClick={handleExportStory}
                  disabled={isExporting}
                >
                  {isExporting ? (
                    <>
                      <Loader2 size={16} className="spin" />
                      Recording {exportPct}%
                    </>
                  ) : (
                    <>
                      <Share size={16} />
                      Share Story Video
                    </>
                  )}
                </button>
              </div>
            </div>

            <RpeJudgePanel
              analysis={analysis}
              videoUrl={localVideoUrl || analysis.video_url}
              onCalibrationUpdated={() => {
                setAnalysis((prev) => {
                  if (!prev) return prev;
                  const updatedJudge = computeOnDeviceRpeJudge(
                    prev.reps,
                    prev.lift_type,
                    prev.summary.velocity_dropoff_pct,
                    prev.summary.symmetry
                  );
                  return {
                    ...prev,
                    summary: {
                      ...prev.summary,
                      rpe_judge: updatedJudge,
                    },
                  };
                });
              }}
              onOpenSettings={() => setActiveTab('settings')}
            />

            {analysis.summary.symmetry && (
              <SymmetryPanel
                symmetry={analysis.summary.symmetry}
                liftType={analysis.lift_type}
              />
            )}

            <div className="panel-card">
              <div className="panel-header">
                <h3>Rep-by-Rep Breakdown</h3>
                <span className="hint-label">Tap rep to seek</span>
              </div>
              <RepBreakdown
                reps={analysis.reps}
                liftType={analysis.lift_type}
                trimStartSec={analysis.summary.trim_start_sec ?? 0}
                onJumpToRep={(time) =>
                  setSeekRequest((prev) => ({ time, seq: (prev?.seq || 0) + 1 }))
                }
              />
            </div>
          </section>
        </main>
      )}

      {/* Hevy-style 3-Tab Bottom Floating Navigation Pill */}
      <nav className="hevy-bottom-dock" aria-label="Primary Navigation">
        <button
          type="button"
          className={`dock-item ${activeTab === 'tracker' ? 'active' : ''}`}
          onClick={() => setActiveTab('tracker')}
        >
          <ClipboardList size={20} />
          <span>Workout</span>
        </button>

        <button
          type="button"
          className={`dock-item ${activeTab === 'analyzer' ? 'active' : ''}`}
          onClick={() => setActiveTab('analyzer')}
        >
          <Video size={20} />
          <span>Analyze</span>
        </button>

        <button
          type="button"
          className={`dock-item ${activeTab === 'settings' ? 'active' : ''}`}
          onClick={() => setActiveTab('settings')}
        >
          <Settings size={20} />
          <span>iOS App</span>
        </button>
      </nav>
    </div>
  );
};
export default App;
