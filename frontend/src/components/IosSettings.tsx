import React, { useRef, useState } from 'react';
import {
  Brain,
  CheckCircle2,
  Cloud,
  Copy,
  Cpu,
  Download,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  RotateCcw,
  Share,
  Smartphone,
  Upload,
} from 'lucide-react';
import {
  readLocalProgram,
  resetProgramToDefault,
  saveProgramTracker,
  writeLocalProgram,
} from '../api';
import type { ProgramData, SheetSyncConfig } from '../types';
import { getGeminiApiKey, setGeminiApiKey } from '../utils/geminiRpeCoach';
import {
  buildMagicSyncLink,
  getSheetSyncConfig,
  pullProgramFromGoogleSheet,
  saveSheetSyncConfig,
} from '../utils/googleSheetsSync';
import { clearCalibrationSamples, loadCalibrationSamples } from '../utils/rpeJudge';
import { importRtsSpreadsheetCsv } from '../utils/rtsCsvImporter';

interface IosSettingsProps {
  onProgramReplaced?: () => void;
}

export const IosSettings: React.FC<IosSettingsProps> = ({ onProgramReplaced }) => {
  const importRef = useRef<HTMLInputElement | null>(null);
  const csvImportRef = useRef<HTMLInputElement | null>(null);

  const [sheetCfg, setSheetCfg] = useState<SheetSyncConfig>(() => getSheetSyncConfig());
  const [geminiKey, setGeminiKey] = useState<string>(() => getGeminiApiKey());
  const [calCount, setCalCount] = useState<number>(() => loadCalibrationSamples().length);
  const [isConnectingSheet, setIsConnectingSheet] = useState(false);
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const [errorToast, setErrorToast] = useState<string | null>(null);

  const isStandaloneIos =
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches;

  const showSuccess = (msg: string) => {
    setErrorToast(null);
    setStatusToast(msg);
    window.setTimeout(() => setStatusToast(null), 3500);
  };

  const showError = (msg: string) => {
    setStatusToast(null);
    setErrorToast(msg);
  };

  const handleSaveAndPullSheet = async () => {
    setErrorToast(null);
    const saved = saveSheetSyncConfig(sheetCfg);
    setSheetCfg(saved);

    if (!saved.webAppUrl) {
      showSuccess('Google Sheet sync URL cleared.');
      onProgramReplaced?.();
      return;
    }

    setIsConnectingSheet(true);
    try {
      const { program, syncedAt } = await pullProgramFromGoogleSheet(saved);
      writeLocalProgram(program);
      const updatedCfg = saveSheetSyncConfig({ ...saved, lastSyncedAt: syncedAt });
      setSheetCfg(updatedCfg);
      onProgramReplaced?.();
      showSuccess(
        `Connected! Pulled ${program.weeks.length} weeks from "${program.program_name}".`
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to connect to Google Sheet.');
    } finally {
      setIsConnectingSheet(false);
    }
  };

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
      showSuccess('Training block restored onto iPhone!');
    } catch {
      showError('Invalid backup file.');
    }
  };

  const handleResetDemoBlock = async () => {
    await resetProgramToDefault();
    onProgramReplaced?.();
    showSuccess('Loaded 12-Week Mon/Tue/Thu/Sat block!');
  };

  const handleImportGoogleSheetCsv = async (file: File) => {
    try {
      const csvText = await file.text();
      const imported = importRtsSpreadsheetCsv(csvText);
      await saveProgramTracker(imported);
      onProgramReplaced?.();
      showSuccess(`Imported ${imported.weeks.length} weeks from Google Sheet CSV!`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to parse Google Sheet CSV.');
    }
  };

  return (
    <main className="settings-stage">
      <div className="stage-heading">
        <h2>iOS App &amp; Sheet Sync</h2>
        <p>Connect your coach&apos;s Google Sheet for 2-way live sync, or run 100% offline.</p>
      </div>

      {statusToast && <div className="toast-banner">{statusToast}</div>}
      {errorToast && <div className="error-banner">{errorToast}</div>}

      {/* Google Sheets 2-Way Live Sync Card */}
      <section className="panel-card">
        <div className="panel-header">
          <h3>
            <Cloud size={18} /> Google Sheets Live Sync
          </h3>
          <span className={`status-pill ${sheetCfg.webAppUrl ? 'ok' : 'info'}`}>
            {sheetCfg.webAppUrl
              ? sheetCfg.autoSyncEnabled
                ? 'Auto-Sync ON ✓'
                : 'Connected (Manual)'
              : 'Not Linked'}
          </span>
        </div>

        <p className="settings-note">
          Paste your Google Sheet&apos;s <strong>Apps Script Web App URL</strong> below. Log-only
          writeback updates only <strong>ACTUAL LOAD</strong> and <strong>LS RPE</strong> cells,
          leaving all coach prescriptions and formulas untouched.
        </p>

        <div className="sheet-config-stack">
          <label className="spacious-box">
            <span className="box-lbl">APPS SCRIPT WEB APP URL</span>
            <input
              type="url"
              placeholder="https://script.google.com/macros/s/.../exec"
              value={sheetCfg.webAppUrl}
              onChange={(e) => setSheetCfg({ ...sheetCfg, webAppUrl: e.target.value })}
            />
          </label>

          <div className="spacious-grid cols-2">
            <label className="spacious-box">
              <span className="box-lbl">SYNC PASSCODE</span>
              <input
                type="password"
                placeholder="Matches SYNC_SECRET"
                value={sheetCfg.secret}
                onChange={(e) => setSheetCfg({ ...sheetCfg, secret: e.target.value })}
              />
            </label>

            <label className="spacious-box">
              <span className="box-lbl">TAB NAME (OPTIONAL)</span>
              <input
                type="text"
                placeholder="First tab if blank"
                value={sheetCfg.sheetName}
                onChange={(e) => setSheetCfg({ ...sheetCfg, sheetName: e.target.value })}
              />
            </label>
          </div>

          <div className="toggle-switch-row">
            <div>
              <strong className="switch-title">Auto-Sync Logged Sets to Sheet</strong>
              <p className="switch-sub">
                Automatically pushes ACTUAL LOAD &amp; LS RPE changes in the background
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={sheetCfg.autoSyncEnabled}
              className={`ios-toggle ${sheetCfg.autoSyncEnabled ? 'on' : ''}`}
              onClick={() => {
                const updated = saveSheetSyncConfig({
                  ...sheetCfg,
                  autoSyncEnabled: !sheetCfg.autoSyncEnabled,
                });
                setSheetCfg(updated);
                onProgramReplaced?.();
              }}
            >
              <span className="ios-toggle-knob" />
            </button>
          </div>

          <div className="backup-actions-row">
            <button
              type="button"
              className="primary-btn"
              onClick={handleSaveAndPullSheet}
              disabled={isConnectingSheet}
            >
              {isConnectingSheet ? (
                <>
                  <Loader2 size={16} className="spin" /> Pulling Sheet...
                </>
              ) : (
                <>
                  <RefreshCw size={15} /> Save &amp; Pull Sheet
                </>
              )}
            </button>

            {sheetCfg.webAppUrl && (
              <button
                type="button"
                className="secondary-btn"
                onClick={async () => {
                  const link = buildMagicSyncLink(sheetCfg);
                  try {
                    await navigator.clipboard.writeText(link);
                    showSuccess('Phone setup link copied! Open it in iPhone Safari.');
                  } catch {
                    showSuccess(link);
                  }
                }}
              >
                <Copy size={15} /> Copy Phone Setup Link
              </button>
            )}
          </div>
        </div>
      </section>

      {/* AI RPE Coach (Gemini) & Personal Calibration Card */}
      <section className="panel-card">
        <div className="panel-header">
          <h3>
            <Brain size={18} /> AI RPE Coach &amp; Calibration
          </h3>
          <span className={`status-pill ${geminiKey ? 'ok' : 'info'}`}>
            {geminiKey ? 'Gemini Ready ✓' : `${calCount} Calibrated`}
          </span>
        </div>

        <p className="settings-note">
          The on-device RPE judge runs 100% offline and learns your personal bar-speed bias as you
          confirm sets ({calCount} logged). Optionally add a free{' '}
          <strong>Google Gemini API key</strong> (stored only on this device) for visual keyframe
          second opinions.
        </p>

        <div className="sheet-config-stack">
          <label className="spacious-box">
            <span className="box-lbl">GEMINI API KEY (OPTIONAL · FREE AT AISTUDIO.GOOGLE.COM)</span>
            <input
              type="password"
              placeholder="AIza..."
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
            />
          </label>

          <div className="backup-actions-row">
            <button
              type="button"
              className="primary-btn"
              onClick={() => {
                setGeminiApiKey(geminiKey);
                showSuccess(
                  geminiKey.trim()
                    ? 'Gemini AI Coach key saved locally on this device!'
                    : 'Gemini API key cleared.'
                );
              }}
            >
              Save Gemini Key
            </button>

            {calCount > 0 && (
              <button
                type="button"
                className="secondary-btn"
                onClick={() => {
                  clearCalibrationSamples();
                  setCalCount(0);
                  showSuccess('Personal RPE calibration reset.');
                }}
              >
                <RotateCcw size={14} /> Reset Calibration ({calCount})
              </button>
            )}
          </div>
        </div>
      </section>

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
          directly on your iPhone via WebGL/WASM and Service Worker caching.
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
            Running <strong>Lift Better</strong> from your iPhone Home Screen in standalone mode.
          </p>
        ) : (
          <div className="ios-install-steps">
            <ol className="step-list">
              <li>
                Open <strong>https://keefetok.github.io/lift_better/</strong> in{' '}
                <strong>Safari</strong>.
              </li>
              <li>
                Tap <Share size={14} className="inline-ic" /> <strong>Share</strong> →{' '}
                <strong>Add to Home Screen</strong>.
              </li>
            </ol>
          </div>
        )}
      </section>

      {/* Manual CSV Import & JSON Backup */}
      <section className="panel-card">
        <div className="panel-header">
          <h3>Manual CSV Import &amp; Backup</h3>
          <span className="side-tag">CSV / JSON</span>
        </div>

        <input
          ref={csvImportRef}
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImportGoogleSheetCsv(f);
            e.target.value = '';
          }}
        />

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
          <button
            type="button"
            className="secondary-btn"
            onClick={() => csvImportRef.current?.click()}
          >
            <FileSpreadsheet size={16} /> Import CSV
          </button>
          <button type="button" className="secondary-btn" onClick={handleExportJsonBackup}>
            <Download size={16} /> Export JSON
          </button>
          <button
            type="button"
            className="secondary-btn"
            onClick={() => importRef.current?.click()}
          >
            <Upload size={16} /> Import JSON
          </button>
          <button type="button" className="secondary-btn" onClick={handleResetDemoBlock}>
            <RotateCcw size={16} /> Reload Seed
          </button>
        </div>
      </section>
    </main>
  );
};
