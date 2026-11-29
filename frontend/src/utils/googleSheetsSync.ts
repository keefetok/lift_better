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

export async function pullProgramFromGoogleSheet(
  overrideConfig?: SheetSyncConfig
): Promise<{ program: ProgramData; syncedAt: string }> {
  const cfg = overrideConfig ?? getSheetSyncConfig();
  if (!cfg.webAppUrl) {
    throw new Error('Add your Google Apps Script Web App URL in the iOS App tab first.');
  }

  const url = new URL(cfg.webAppUrl);
  if (cfg.secret) url.searchParams.set('secret', cfg.secret);
  if (cfg.sheetName) url.searchParams.set('sheet', cfg.sheetName);

  const res = await fetch(url.toString(), {
    method: 'GET',
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`Google Sheet request failed (${res.status})`);
  }

  const data = (await res.json()) as {
    ok: boolean;
    error?: string;
    synced_at?: string;
    program?: ProgramData;
  };

  if (!data.ok || !data.program) {
    throw new Error(data.error || 'Could not read program from Google Sheet.');
  }

  const syncedAt = data.synced_at || new Date().toISOString();
  saveSheetSyncConfig({ ...cfg, lastSyncedAt: syncedAt });
  return { program: data.program, syncedAt };
}

/**
 * Push ONLY ACTUAL LOAD & LS RPE cell updates to Google Sheet via CORS-simple text/plain POST.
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

  // text/plain avoids CORS OPTIONS preflight which Google Apps Script does not support
  const res = await fetch(cfg.webAppUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      secret: cfg.secret,
      sheet: cfg.sheetName,
      updates: updates.map((u) => ({
        row: u.row,
        actual_load_col: u.actual_load_col,
        ls_rpe_col: u.ls_rpe_col,
        actual_load: u.actual_load,
        rpe: u.rpe,
      })),
    }),
  });

  if (!res.ok) {
    throw new Error(`Google Sheet write failed (${res.status})`);
  }

  const data = (await res.json()) as {
    ok: boolean;
    error?: string;
    written_cells?: number;
    synced_at?: string;
  };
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
