import type { ProgramData, SheetCellRef, SheetSyncConfig } from '../types';

const CONFIG_KEY = 'lift_better_gsheet_config_v1';
const QUEUE_KEY = 'lift_better_gsheet_queue_v1';

export interface SheetCellUpdate {
  key: string; // `${row}:${actual_load_col}:${ls_rpe_col}`
  row: number;
  actual_load_col: number;
  ls_rpe_col: number;
  actual_load: number | null;
  rpe: number | null;
}

export function getSheetSyncConfig(): SheetSyncConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SheetSyncConfig>;
      return {
        webAppUrl: (parsed.webAppUrl || '').trim(),
        secret: parsed.secret || '',
        sheetName: (parsed.sheetName || '').trim(),
        autoSyncEnabled: Boolean(parsed.autoSyncEnabled),
        lastSyncedAt: parsed.lastSyncedAt || null,
      };
    }
  } catch {
    // Ignore storage parse error
  }
  return {
    webAppUrl: '',
    secret: '',
    sheetName: '',
    autoSyncEnabled: false,
    lastSyncedAt: null,
  };
}

export function saveSheetSyncConfig(cfg: SheetSyncConfig): SheetSyncConfig {
  const cleaned: SheetSyncConfig = {
    webAppUrl: cfg.webAppUrl.trim(),
    secret: cfg.secret.trim(),
    sheetName: cfg.sheetName.trim(),
    autoSyncEnabled: Boolean(cfg.autoSyncEnabled),
    lastSyncedAt: cfg.lastSyncedAt,
  };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(cleaned));
  return cleaned;
}

export function getPendingSheetUpdates(): SheetCellUpdate[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingSheetUpdates(items: SheetCellUpdate[]): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  } catch {
    // Ignore quota error
  }
}

export function enqueueSheetCellUpdate(
  ref: SheetCellRef,
  actualLoad: number | null,
  rpe: number | null
): SheetCellUpdate[] {
  const key = `${ref.row}:${ref.actual_load_col}:${ref.ls_rpe_col}`;
  const current = getPendingSheetUpdates();
  const nextItem: SheetCellUpdate = {
    key,
    row: ref.row,
    actual_load_col: ref.actual_load_col,
    ls_rpe_col: ref.ls_rpe_col,
    actual_load: actualLoad,
    rpe,
  };
  const filtered = current.filter((u) => u.key !== key);
  const updated = [...filtered, nextItem];
  writePendingSheetUpdates(updated);
  return updated;
}

function parseAppsScriptJson<T>(rawText: string): T {
  const trimmed = rawText.trim();
  if (trimmed.startsWith('<')) {
    if (/Script function not found/i.test(trimmed)) {
      throw new Error(
        'Apps Script error: doGet/doPost not found. Save Code.gs (Ctrl+S) and create a New Deployment.'
      );
    }
    throw new Error(
      'Google returned an HTML login/error page instead of JSON. In Apps Script -> Deploy -> Manage deployments, set "Who has access" to "Anyone" and ensure the URL ends with "/exec".'
    );
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error('Invalid JSON response from Google Apps Script.');
  }
}

export async function pullProgramFromGoogleSheet(
  overrideConfig?: SheetSyncConfig
): Promise<{ program: ProgramData; syncedAt: string }> {
  const cfg = overrideConfig ?? getSheetSyncConfig();
  if (!cfg.webAppUrl) {
    throw new Error('Add your Google Apps Script Web App URL in the iOS App tab first.');
  }
  if (!cfg.webAppUrl.includes('/exec')) {
    throw new Error('Web App URL must end with "/exec" (not "/dev" or "/edit").');
  }

  const url = new URL(cfg.webAppUrl);
  if (cfg.secret) url.searchParams.set('secret', cfg.secret);
  if (cfg.sheetName) url.searchParams.set('sheet', cfg.sheetName);

  const res = await fetch(url.toString(), {
    method: 'GET',
    redirect: 'follow',
    credentials: 'omit',
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Google Sheet request failed (${res.status})`);
  }

  const data = parseAppsScriptJson<{
    ok: boolean;
    error?: string;
    synced_at?: string;
    program?: ProgramData;
  }>(await res.text());

  if (!data.ok || !data.program) {
    throw new Error(data.error || 'Could not read program from Google Sheet.');
  }

  const syncedAt = data.synced_at || new Date().toISOString();
  saveSheetSyncConfig({ ...cfg, lastSyncedAt: syncedAt });
  return { program: data.program, syncedAt };
}

/**
 * Push ONLY ACTUAL LOAD & LS RPE cell updates to Google Sheet.
 * Uses GET (?action=write&updates=...) for small batches so iOS Safari / Standalone PWAs
 * never hit WebKit's cross-origin POST -> 302 redirect bug, falling back to POST for large batches.
 */
export async function pushCellUpdatesToGoogleSheet(
  updates: SheetCellUpdate[],
  overrideConfig?: SheetSyncConfig
): Promise<{ writtenCells: number; syncedAt: string }> {
  const cfg = overrideConfig ?? getSheetSyncConfig();
  if (!cfg.webAppUrl) {
    throw new Error('Google Sheet Web App URL is not configured.');
  }
  if (!updates.length) {
    return { writtenCells: 0, syncedAt: new Date().toISOString() };
  }

  const compactUpdates = updates.map((u) => ({
    row: u.row,
    actual_load_col: u.actual_load_col,
    ls_rpe_col: u.ls_rpe_col,
    actual_load: u.actual_load,
    rpe: u.rpe,
  }));

  const serializedUpdates = JSON.stringify(compactUpdates);

  // Prefer GET writeback when URL stays under ~3500 chars (100% reliable on iOS Safari)
  if (serializedUpdates.length <= 3200) {
    const getUrl = new URL(cfg.webAppUrl);
    getUrl.searchParams.set('action', 'write');
    if (cfg.secret) getUrl.searchParams.set('secret', cfg.secret);
    if (cfg.sheetName) getUrl.searchParams.set('sheet', cfg.sheetName);
    getUrl.searchParams.set('updates', serializedUpdates);

    const res = await fetch(getUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      credentials: 'omit',
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(`Google Sheet write failed (${res.status})`);
    }
    const data = parseAppsScriptJson<{
      ok: boolean;
      error?: string;
      mode?: string;
      written_cells?: number;
      synced_at?: string;
      program?: ProgramData;
    }>(await res.text());

    // If user hasn't redeployed Code.gs with action=write yet, old doGet returns { program } -> fallback to POST
    if (data.ok && data.mode === 'get_write') {
      const syncedAt = data.synced_at || new Date().toISOString();
      saveSheetSyncConfig({ ...cfg, lastSyncedAt: syncedAt });
      return { writtenCells: data.written_cells ?? updates.length, syncedAt };
    }
  }

  // Fallback to POST for large batches or older Code.gs deployment
  const res = await fetch(cfg.webAppUrl, {
    method: 'POST',
    redirect: 'follow',
    credentials: 'omit',
    cache: 'no-store',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      secret: cfg.secret,
      sheet: cfg.sheetName,
      updates: compactUpdates,
    }),
  });

  if (!res.ok) {
    throw new Error(`Google Sheet write failed (${res.status})`);
  }

  const data = parseAppsScriptJson<{
    ok: boolean;
    error?: string;
    written_cells?: number;
    synced_at?: string;
  }>(await res.text());
  if (!data.ok) {
    throw new Error(data.error || 'Google Sheet rejected the update.');
  }

  const syncedAt = data.synced_at || new Date().toISOString();
  saveSheetSyncConfig({ ...cfg, lastSyncedAt: syncedAt });
  return { writtenCells: data.written_cells ?? updates.length, syncedAt };
}

export async function flushPendingSheetUpdates(): Promise<{
  writtenCells: number;
  remaining: number;
}> {
  const pending = getPendingSheetUpdates();
  if (!pending.length) {
    return { writtenCells: 0, remaining: 0 };
  }
  const { writtenCells } = await pushCellUpdatesToGoogleSheet(pending);
  writePendingSheetUpdates([]);
  return { writtenCells, remaining: 0 };
}

export async function pushAllLoggedRowsToGoogleSheet(
  program: ProgramData
): Promise<{ writtenCells: number }> {
  const updates: SheetCellUpdate[] = [];
  program.weeks.forEach((wk) => {
    wk.days.forEach((d) => {
      d.exercises.forEach((ex) => {
        if (ex.sheet_ref && (ex.actual_load !== null || ex.rpe !== null)) {
          updates.push({
            key: `${ex.sheet_ref.row}:${ex.sheet_ref.actual_load_col}:${ex.sheet_ref.ls_rpe_col}`,
            row: ex.sheet_ref.row,
            actual_load_col: ex.sheet_ref.actual_load_col,
            ls_rpe_col: ex.sheet_ref.ls_rpe_col,
            actual_load: ex.actual_load,
            rpe: ex.rpe,
          });
        }
      });
    });
  });

  if (!updates.length) {
    return { writtenCells: 0 };
  }
  const res = await pushCellUpdatesToGoogleSheet(updates);
  writePendingSheetUpdates([]);
  return { writtenCells: res.writtenCells };
}

/**
 * Build a shareable #hash setup link so you can send your configured Apps Script
 * URL + passcode from PC to iPhone without retyping a 90-char URL.
 */
export function buildMagicSyncLink(cfg: SheetSyncConfig): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  const hashParams = new URLSearchParams();
  hashParams.set('sheet_url', cfg.webAppUrl);
  if (cfg.secret) hashParams.set('sheet_secret', cfg.secret);
  if (cfg.sheetName) hashParams.set('sheet_tab', cfg.sheetName);
  return `${base}#${hashParams.toString()}`;
}

/**
 * Consume #sheet_url=... hash on startup, save config locally, and clean URL bar.
 */
export function consumeMagicSyncHash(): SheetSyncConfig | null {
  const rawHash = window.location.hash.replace(/^#/, '');
  if (!rawHash || !rawHash.includes('sheet_url=')) return null;
  const params = new URLSearchParams(rawHash);
  const url = (params.get('sheet_url') || '').trim();
  if (!url) return null;

  const saved = saveSheetSyncConfig({
    webAppUrl: url,
    secret: params.get('sheet_secret') || '',
    sheetName: params.get('sheet_tab') || '',
    autoSyncEnabled: true,
    lastSyncedAt: null,
  });

  // Clean hash from address bar so passcode is not left visible
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  return saved;
}
