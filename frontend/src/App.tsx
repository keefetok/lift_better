import React, { useRef, useState } from 'react';
import {
  Activity,
  Download,
  Dumbbell,
  Eye,
  Loader2,
  Plus,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  exportStoryVideo,
  loadSampleSquatSession,
  updateSessionLiftType,
  uploadAndAnalyzeVideo,
} from './api';
import { RepBreakdown } from './components/RepBreakdown';
import { StoryPlayer } from './components/StoryPlayer';
import type { AnalysisResult, LiftInputType, LiftType } from './types';

export const App: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedInputLift, setSelectedInputLift] = useState<LiftInputType>('auto');
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [localVideoUrl, setLocalVideoUrl] = useState<string | null>(null);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [showSkeleton, setShowSkeleton] = useState(true);
  const [showBarTrail, setShowBarTrail] = useState(true);
  const [showAngles, setShowAngles] = useState(false);
  const [seekRequest, setSeekRequest] = useState<{ time: number; seq: number } | null>(null);

  const handleFileSelected = async (file: File) => {
    setErrorMsg(null);
    setIsAnalyzing(true);
    if (localVideoUrl) {
      URL.revokeObjectURL(localVideoUrl);
    }
    const objUrl = URL.createObjectURL(file);
    setLocalVideoUrl(objUrl);

    try {
      const res = await uploadAndAnalyzeVideo(file, selectedInputLift);
      setAnalysis(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Analysis failed');
      URL.revokeObjectURL(objUrl);
      setLocalVideoUrl(null);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleLoadDemo = async () => {
    setErrorMsg(null);
    setIsAnalyzing(true);
    if (localVideoUrl) {
      URL.revokeObjectURL(localVideoUrl);
      setLocalVideoUrl(null);
    }
    try {
      const res = await loadSampleSquatSession();
      setAnalysis(res);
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
    try {
      const updated = await exportStoryVideo(analysis.session_id);
      setAnalysis(updated);
      if (updated.export_url) {
        const a = document.createElement('a');
        a.href = updated.export_url;
        a.download = `lift_better_${updated.lift_type}_${updated.summary.rep_count}reps.mp4`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Story export failed');
    } finally {
      setIsExporting(false);
    }
  };

  const triggerFilePicker = () => fileInputRef.current?.click();

  return (
    <div className="app-shell">
      <header className="top-nav">
        <div className="brand">
          <div className="brand-icon">
            <Dumbbell size={20} />
          </div>
          <div>
            <div className="brand-title-row">
              <h1>Lift Better</h1>
              <span className="poc-pill">POC</span>
            </div>
            <p>Bar-Path &amp; Rep Velocity Analyzer</p>
          </div>
        </div>

        <div className="nav-actions">
          <input
            ref={fileInputRef}
            type="file"
            accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFileSelected(f);
              e.target.value = '';
            }}
          />
          {analysis && (
            <button
              type="button"
              className="secondary-btn"
              onClick={triggerFilePicker}
              disabled={isAnalyzing}
            >
              <Upload size={16} />
              New Set Video
            </button>
          )}
        </div>
      </header>

      {errorMsg && <div className="error-banner">{errorMsg}</div>}

      {!analysis ? (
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
              <h3>Tracking Barbell &amp; Joint Landmarks...</h3>
              <p>Running MediaPipe Pose CV + eccentric/concentric rep segmentation</p>
            </div>
          ) : (
            <>
              <div className="stage-heading">
                <h2>Analyze Set</h2>
                <p>
                  Upload a Squat, Bench Press, or Deadlift video from a side or 3/4 rack angle to
                  track bar height, rep speed, and sticking points.
                </p>
              </div>

              <div className="mode-bar-card">
                <span className="preset-label">Lift Selection</span>
                <div className="lift-preset-group">
                  {(['auto', 'squat', 'bench', 'deadlift'] as LiftInputType[]).map((lt) => (
                    <button
                      key={lt}
                      type="button"
                      className={`pill-choice ${selectedInputLift === lt ? 'active' : ''}`}
                      onClick={() => setSelectedInputLift(lt)}
                    >
                      {lt === 'auto'
                        ? 'Auto-Detect'
                        : lt === 'bench'
                          ? 'Bench'
                          : lt.charAt(0).toUpperCase() + lt.slice(1)}
                    </button>
                  ))}
                </div>
              </div>

              <h3 className="section-subhead">Start Analysis</h3>
              <div className="action-tiles-grid">
                <button type="button" className="hevy-tile primary-tile" onClick={triggerFilePicker}>
                  <Plus size={28} className="tile-icon" />
                  <span className="tile-title">Upload Lift Video</span>
                  <span className="tile-caption">MP4, MOV, or WebM</span>
                </button>

                <button type="button" className="hevy-tile" onClick={handleLoadDemo}>
                  <Sparkles size={26} className="tile-icon" />
                  <span className="tile-title">5-Rep Squat Demo</span>
                  <span className="tile-caption">Instant sample session</span>
                </button>
              </div>

              <div className="dropzone-hint-bar" onClick={triggerFilePicker}>
                Or drag and drop a gym video file anywhere here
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
              seekRequest={seekRequest}
            />
          </section>

          <section className="inspector-column">
            <div className="panel-card">
              <div className="panel-header">
                <h3>
                  <Activity size={17} /> Set Telemetry &amp; Controls
                </h3>
                <span className="side-tag">
                  Camera: {analysis.summary.dominant_side.toUpperCase()} side
                </span>
              </div>

              <div className="control-row">
                <span className="control-label">Lift Classification</span>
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
                  <Eye size={14} /> CV Overlays
                </span>
                <div className="toggle-chips">
                  <button
                    type="button"
                    className={`chip ${showSkeleton ? 'on' : ''}`}
                    onClick={() => setShowSkeleton((v) => !v)}
                  >
                    Pose Skeleton
                  </button>
                  <button
                    type="button"
                    className={`chip ${showBarTrail ? 'on' : ''}`}
                    onClick={() => setShowBarTrail((v) => !v)}
                  >
                    Bar Path Trail
                  </button>
                  <button
                    type="button"
                    className={`chip ${showAngles ? 'on' : ''}`}
                    onClick={() => setShowAngles((v) => !v)}
                  >
                    Joint Angles &amp; Depth
                  </button>
                </div>
              </div>

              <div className="kpi-grid">
                <div className="kpi-box">
                  <span className="kpi-label">Avg Rep Speed</span>
                  <strong className="kpi-val">
                    {analysis.summary.avg_concentric_time.toFixed(2)}s
                  </strong>
                </div>
                <div className="kpi-box">
                  <span className="kpi-label">Fastest Rep</span>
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
                  <span className="kpi-label">Speed Drop-off</span>
                  <strong className="kpi-val">
                    {analysis.summary.velocity_dropoff_pct.toFixed(0)}%
                  </strong>
                </div>
              </div>

              <div className="export-box">
                <div>
                  <h4>Instagram Story Export (9:16 MP4)</h4>
                  <p>
                    Bakes the electric-blue pose skeleton, barbell collar tracker, rep chart, and
                    live moving playhead into a shareable vertical H.264 video.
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
                      Rendering MP4...
                    </>
                  ) : (
                    <>
                      <Download size={16} />
                      Export Story MP4
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="panel-card">
              <div className="panel-header">
                <h3>Rep-by-Rep Breakdown</h3>
                <span className="hint-label">Click any rep to jump video</span>
              </div>
              <RepBreakdown
                reps={analysis.reps}
                liftType={analysis.lift_type}
                onJumpToRep={(time) =>
                  setSeekRequest((prev) => ({ time, seq: (prev?.seq || 0) + 1 }))
                }
              />
            </div>
          </section>
        </main>
      )}
    </div>
  );
};
export default App;
