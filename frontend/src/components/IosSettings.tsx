import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  RotateCcw,
  Share,
  Smartphone,
  Upload,
} from 'lucide-react';
import {
  readLocalProgram,
  resetProgramToDefault,
  saveProgramTracker,
} from '../api';
import type { ProgramData } from '../types';

interface IosSettingsProps {
  onProgramReplaced?: () => void;
}

export const IosSettings: React.FC<IosSettingsProps> = ({ onProgramReplaced }) => {
  const importRef = useRef<HTMLInputElement | null>(null);
  const [statusToast, setStatusToast] = useState<string | null>(null);

  const isStandaloneIos =
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches;

  const handleExportJsonBackup = () => {
    const data = readLocalProgram();
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lift_better_backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleImportJsonBackup = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ProgramData;
      if (!parsed.weeks || !Array.isArray(parsed.weeks)) {
        throw new Error('Invalid program JSON');
      }
      await saveProgramTracker(parsed);
      onProgramReplaced?.();
      setStatusToast('Training block restored onto iPhone!');
      window.setTimeout(() => setStatusToast(null), 3000);
    } catch {
      setStatusToast('Invalid backup file.');
    }
  };

  const handleResetDemoBlock = async () => {
    await resetProgramToDefault();
    onProgramReplaced?.();
    setStatusToast('Loaded 4-Day Mon/Tue/Thu/Sat block!');
    window.setTimeout(() => setStatusToast(null), 2500);
  };

  return (
    <main className="settings-stage">
      <div className="stage-heading">
        <h2>iOS App &amp; Data</h2>
        <p>Runs 100% on your iPhone — zero PC or PowerShell window required.</p>
      </div>

      {statusToast && <div className="toast-banner">{statusToast}</div>}

      {/* On-Device Engine Card */}
      <section className="panel-card">
        <div className="panel-header">
          <h3>
            <Cpu size={18} /> Zero-Server iPhone Engine
          </h3>
          <span className="status-pill ok">
            <CheckCircle2 size={13} /> 100% On-Device
          </span>
        </div>

        <p className="settings-note">
          Both your <strong>Session Tracker</strong> and <strong>MediaPipe Pose CV</strong> run
          directly on your iPhone via WebGL/WASM and Service Worker caching. Your PC can be
          completely shut down and the app works 24/7 in the gym.
        </p>
      </section>

      {/* iPhone Home Screen Status Card */}
      <section className="panel-card">
        <div className="panel-header">
          <h3>
            <Smartphone size={18} /> iPhone Home Screen Icon
          </h3>
          <span className={`status-pill ${isStandaloneIos ? 'ok' : 'info'}`}>
            {isStandaloneIos ? 'Installed Full-Screen ✓' : 'Safari Mode'}
          </span>
        </div>

        {isStandaloneIos ? (
          <p className="settings-note">
            You are running <strong>Lift Better</strong> from your iPhone Home Screen in standalone
            mode. All workouts and cached AI weights live directly on your phone.
          </p>
        ) : (
          <div className="ios-install-steps">
            <p className="settings-note">
              To install your permanent <strong>Lift Better</strong> Home Screen icon:
            </p>
            <ol className="step-list">
              <li>
                Open <strong>https://keefetok.github.io/lift_better/</strong> in{' '}
                <strong>Safari</strong> on your iPhone.
              </li>
              <li>
                Tap the iOS <Share size={14} className="inline-ic" /> <strong>Share</strong> button
                at the bottom of Safari.
              </li>
              <li>
                Scroll down and tap <strong>Add to Home Screen</strong> → <strong>Add</strong>.
              </li>
            </ol>
          </div>
        )}
      </section>

      {/* On-Device Data Backup & Restore */}
      <section className="panel-card">
        <div className="panel-header">
          <h3>Workout Backup &amp; Restore</h3>
          <span className="side-tag">iOS Files / iCloud</span>
        </div>

        <p className="settings-note">
          Export your multi-week training log as a JSON backup to iOS Files / iCloud Drive, or
          restore from a previous block anytime.
        </p>

        <input
          ref={importRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImportJsonBackup(f);
            e.target.value = '';
          }}
        />

        <div className="backup-actions-row">
          <button type="button" className="secondary-btn" onClick={handleExportJsonBackup}>
            <Download size={16} /> Export JSON Backup
          </button>
          <button
            type="button"
            className="secondary-btn"
            onClick={() => importRef.current?.click()}
          >
            <Upload size={16} /> Import Backup
          </button>
          <button type="button" className="secondary-btn" onClick={handleResetDemoBlock}>
            <RotateCcw size={16} /> Reset Demo Block
          </button>
        </div>
      </section>
    </main>
  );
};
