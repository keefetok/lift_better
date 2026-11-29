/**
 * Lift Better — 2-Way Google Sheets Live Sync Bridge (Log-Only Writeback)
 *
 * SETUP (One-Time, ~2 minutes):
 * 1. Open your training Google Sheet -> Extensions -> Apps Script.
 * 2. Delete any placeholder code in Code.gs and paste this entire file.
 * 3. Change SYNC_SECRET below to any personal passcode you like (e.g. "squat190").
 *    (Optional) Set TARGET_SHEET_NAME if your training block isn't the first tab.
 * 4. Click Deploy -> New deployment -> Select type: Web app.
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. Authorize permissions when prompted, then copy the Web app URL (.../exec)
 *    and paste it into Lift Better -> iOS App -> Google Sheets Live Sync.
 *
 * SAFETY:
 * This script ONLY writes to the ACTUAL LOAD and LS RPE cells.
 * It NEVER overwrites coach prescriptions (Sets, Reps, Target Load) or formulas (VOL, E1RM, %1RM).
 */

const SYNC_SECRET = "change-me-123"; // <-- Set your own passcode and match it in the app
const TARGET_SHEET_NAME = "";        // <-- Leave blank to use the first sheet tab, or e.g. "Block 1"

function getTargetSheet_(overrideName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const name = (overrideName || TARGET_SHEET_NAME || "").trim();
  if (name) {
    const found = ss.getSheetByName(name);
    if (!found) throw new Error('Sheet tab "' + name + '" not found.');
    return found;
  }
  return ss.getSheets()[0];
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function inferCategory_(name) {
  const u = String(name || "").toUpperCase();
  if (/90\/90|PLANK|BREATH/.test(u)) return "warmup";
  if (/COMP.*SQUAT/.test(u)) return "comp_squat";
  if (/COMP.*BENCH/.test(u)) return "comp_bench";
  if (/COMP.*DEADLIFT/.test(u)) return "comp_deadlift";
  if (/SQUAT|SPLIT/.test(u)) return "squat_var";
  if (/BENCH|DB PRESS/.test(u)) return "bench_var";
  if (/DEADLIFT|RDL/.test(u)) return "deadlift_var";
  return "accessory";
}

function cleanExerciseTitle_(raw) {
  const fixed = String(raw || "")
    .replace(/COMPETITINON/gi, "COMPETITION")
    .replace(/BAYSEIAN/gi, "BAYESIAN")
    .trim();
  return fixed
    .toLowerCase()
    .replace(/\b([a-z])/g, function (m) { return m.toUpperCase(); })
    .replace(/\bDb\b/g, "DB")
    .replace(/\bSa\b/g, "SA")
    .replace(/\bSl\b/g, "SL")
    .replace(/\bRdl\b/g, "RDL")
    .replace(/\b2ct\b/gi, "2ct");
}

function toNumOrNull_(val) {
  if (val === "" || val === null || val === undefined) return null;
  if (typeof val === "number") return isFinite(val) ? val : null;
  const cleaned = String(val).replace(/[^0-9.-]/g, "");
  if (!cleaned || cleaned === "-") return null;
  const n = parseFloat(cleaned);
  return isFinite(n) ? n : null;
}

function applyCellUpdates_(sheet, updates) {
  let writtenCount = 0;
  updates.forEach(function (u) {
    const row = Number(u.row);
    const loadCol = Number(u.actual_load_col);
    const rpeCol = Number(u.ls_rpe_col);
    if (!row || row < 2) return;

    if (loadCol && loadCol >= 1 && "actual_load" in u) {
      const val = u.actual_load === null || u.actual_load === undefined ? "" : Number(u.actual_load);
      sheet.getRange(row, loadCol).setValue(val);
      writtenCount += 1;
    }

    if (rpeCol && rpeCol >= 1 && "rpe" in u) {
      const val = u.rpe === null || u.rpe === undefined ? "" : Number(u.rpe);
      sheet.getRange(row, rpeCol).setValue(val);
      writtenCount += 1;
    }
  });
  SpreadsheetApp.flush();
  return writtenCount;
}

/**
 * GET:
 * - Default (?secret=...&sheet=...) -> Pulls full multi-week block + cell coordinates.
 * - Write (?action=write&secret=...&updates=[...]) -> iOS-safe Log-Only Writeback via GET!
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    if (SYNC_SECRET && params.secret !== SYNC_SECRET) {
      return jsonResponse_({ ok: false, error: "Invalid sync passcode." });
    }

    const sheet = getTargetSheet_(params.sheet);

    // iOS Safari-safe writeback via GET (avoids WebKit POST -> 302 redirect issues)
    if (params.action === "write") {
      const updates = JSON.parse(params.updates || "[]");
      const writtenCount = applyCellUpdates_(sheet, Array.isArray(updates) ? updates : []);
      return jsonResponse_({
        ok: true,
        mode: "get_write",
        written_cells: writtenCount,
        synced_at: new Date().toISOString(),
      });
    }

    const values = sheet.getDataRange().getDisplayValues();
    const numRows = values.length;

    const profile = {
      squat_1rm: 190,
      bench_1rm: 120,
      deadlift_1rm: 207.5,
      competition_date: null,
      unit: "kg",
    };

    // Read S / B / D 1RM maxes from top-left cells
    for (let r = 0; r < Math.min(18, numRows); r++) {
      const lbl = String(values[r][0] || "").trim().toUpperCase();
      const num = toNumOrNull_(values[r][1]);
      if (num !== null) {
        if (lbl === "S" || lbl === "SQUAT") profile.squat_1rm = num;
        if (lbl === "B" || lbl === "BENCH") profile.bench_1rm = num;
        if (lbl === "D" || lbl === "DEADLIFT") profile.deadlift_1rm = num;
      }
    }

    // Detect all horizontal Week blocks ("Week 1", "Week 2", ...) + exact ACTUAL LOAD & LS RPE columns
    let weekBlocks = [];
    for (let r = 0; r < numRows - 1; r++) {
      const row = values[r];
      const nextRow = values[r + 1] || [];
      const found = [];
      for (let c = 2; c < row.length; c++) {
        const m = String(row[c] || "").trim().match(/^Week\s*(\d+)/i);
        if (m && /^sets$/i.test(String(nextRow[c] || "").trim())) {
          // Dynamically locate ACTUAL LOAD and LS RPE columns within this week block
          let actualLoadCol = c + 5;
          let lsRpeCol = c + 10;
          for (let offset = 1; offset <= 15 && c + offset < nextRow.length; offset++) {
            const hdr = String(nextRow[c + offset] || "").replace(/\s+/g, " ").trim().toUpperCase();
            if (hdr === "ACTUAL LOAD") actualLoadCol = c + offset;
            if (hdr === "LS RPE") lsRpeCol = c + offset;
          }
          found.push({
            weekNum: parseInt(m[1], 10),
            setsCol: c,
            actualLoadCol: actualLoadCol,
            lsRpeCol: lsRpeCol,
          });
        }
      }
      if (found.length >= 1) {
        weekBlocks = found.sort(function (a, b) { return a.weekNum - b.weekNum; });
        break;
      }
    }

    if (!weekBlocks.length) {
      return jsonResponse_({
        ok: false,
        error: 'Could not locate "Week 1" / "Sets" columns in sheet "' + sheet.getName() + '".',
      });
    }

    const weeksByNum = {};
    weekBlocks.forEach(function (wb) {
      weeksByNum[wb.weekNum] = {
        week_number: wb.weekNum,
        title: "Week " + wb.weekNum,
        general_notes: "",
        days: [],
      };
    });

    let currentSplit = "";
    let dayCounter = 0;

    for (let r = 0; r < numRows; r++) {
      const col0 = String(values[r][0] || "").trim();
      const col1 = String(values[r][1] || "").trim();

      const splitMatch = col0.match(/^SPLIT:\s*(.+)$/i);
      if (splitMatch) {
        dayCounter += 1;
        const rawSplit = splitMatch[1].trim();
        currentSplit = rawSplit.charAt(0).toUpperCase() + rawSplit.slice(1).toLowerCase();
        const nextCol0 = String((values[r + 1] && values[r + 1][0]) || "").trim();
        const dayLabel = /^Day\s*\d+/i.test(nextCol0) ? nextCol0 : "Day " + dayCounter;

        weekBlocks.forEach(function (wb) {
          weeksByNum[wb.weekNum].days.push({
            id: "w" + wb.weekNum + "-d" + dayCounter,
            day_label: dayLabel,
            split_name: currentSplit,
            reflection: "",
            exercises: [],
          });
        });

        if (/^Day\s*\d+/i.test(nextCol0)) {
          r += 1; // Skip the "Day X | Coach Notes | Sets | Reps..." header row
        }
        continue;
      }

      if (!currentSplit || !col0) continue;
      if (/^(Week\s*\d+|Day\s*\d+|WEEKS TO|ENTER COMP)/i.test(col0)) continue;

      const cleanName = cleanExerciseTitle_(col0);
      const category = inferCategory_(col0);
      const noteText = /^https?:\/\//i.test(col1) ? "" : col1;

      weekBlocks.forEach(function (wb) {
        const c = wb.setsCol;
        const rowArr = values[r];
        const setsVal = toNumOrNull_(rowArr[c]);
        const repsVal = String(rowArr[c + 1] || "").trim();
        const intVal = String(rowArr[c + 2] || "").trim();
        const tLoad1 = toNumOrNull_(rowArr[c + 3]);
        const tLoad2 = toNumOrNull_(rowArr[c + 4]);
        const actualLoad = toNumOrNull_(rowArr[wb.actualLoadCol]);
        const lsRpe = toNumOrNull_(rowArr[wb.lsRpeCol]);

        if (setsVal === null && !repsVal && actualLoad === null && tLoad1 === null && tLoad2 === null) {
          return;
        }

        const formattedIntensity =
          intVal && /^\d+(\.\d+)?$/.test(intVal) && parseFloat(intVal) <= 10
            ? "RPE " + intVal
            : intVal;

        const wk = weeksByNum[wb.weekNum];
        const dayObj = wk.days[wk.days.length - 1];
        if (!dayObj) return;

        dayObj.exercises.push({
          id: "w" + wb.weekNum + "-d" + dayCounter + "-r" + (r + 1),
          name: cleanName,
          category: category,
          coach_notes: noteText,
          sets: setsVal !== null ? Math.max(1, Math.round(setsVal)) : 3,
          rep_scheme: repsVal || "5",
          intensity: formattedIntensity,
          target_load: tLoad2 !== null ? tLoad2 : tLoad1,
          actual_load: actualLoad,
          actual_reps: null,
          rpe: lsRpe,
          sheet_ref: {
            row: r + 1,                        // 1-based Google Sheet row
            actual_load_col: wb.actualLoadCol + 1, // 1-based ACTUAL LOAD column
            ls_rpe_col: wb.lsRpeCol + 1,           // 1-based LS RPE column
          },
        });
      });
    }

    const weeksList = weekBlocks.map(function (wb) { return weeksByNum[wb.weekNum]; });

    return jsonResponse_({
      ok: true,
      sheet_name: sheet.getName(),
      synced_at: new Date().toISOString(),
      program: {
        program_name: sheet.getName(),
        profile: profile,
        weeks: weeksList,
      },
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

/**
 * POST (Content-Type: text/plain JSON body) -> Log-Only Writeback:
 * Writes ONLY ACTUAL LOAD and LS RPE to the exact mapped cells, preserving all formulas.
 */
function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) || "{}";
    const payload = JSON.parse(raw);

    if (SYNC_SECRET && payload.secret !== SYNC_SECRET) {
      return jsonResponse_({ ok: false, error: "Invalid sync passcode." });
    }

    const sheet = getTargetSheet_(payload.sheet);
    const updates = Array.isArray(payload.updates) ? payload.updates : [];
    const writtenCount = applyCellUpdates_(sheet, updates);

    return jsonResponse_({
      ok: true,
      mode: "post_write",
      written_cells: writtenCount,
      synced_at: new Date().toISOString(),
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
