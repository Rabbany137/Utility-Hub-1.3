import type {
  CompanyItem,
  GenerationEntry,
  GridProviderReading,
  GridTariffPeriod,
  UtilityEntry,
  UtilityItem,
} from '../types';
import { buildFactoryIssueLookupForSheet } from '../utils/analyticsValidation';
import {
  getOrderedGridTariffPeriods,
  resolveGridTariffOrder,
  sortGridReadingsByTariffOrder,
} from '../utils/equipment';


const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const WEEKDAY_SHORT_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const MASTER_BACKUP_TAB_NAME = 'Master_Backup';
export const SUMMARY_TAB_NAME = 'Executive_Summary';

export const MASTER_BACKUP_HEADER_ROW: string[] = [
  'Year',
  'Month',
  'Date',
  'Factory',
  'Utility',
  'Consumption',
  'Unit',
  'Operating Hours',
  'Rate/Hr',
  'Unit Cost (BDT/Unit)',
  'Total Cost (BDT)',
  'Note',
  'Entered By',
  'Entry ID',
];

export const EXECUTIVE_SUMMARY_HEADER_ROW: string[] = [
  'Year',
  'Factory',
  'Report Tab',
  'Active Days',
  'Asset Run Hrs',
  'Hrs Logged %',
  'Total Spend (BDT)',
  'Avg Daily Spend (BDT)',
  'Blended Rate (BDT/Hr)',
  'Boiler Steam (kg)',
  'Gen + Solar (kWh)',
  'Solar Saved (BDT)',
  'Audit Flags',
];


export interface SheetMergeRange {
  startRow: number; // 0-indexed inclusive
  endRow: number; // 0-indexed exclusive
  startCol: number; // 0-indexed inclusive
  endCol: number; // 0-indexed exclusive
}

export interface SheetGroupHeaderColor {
  startCol: number; // 0-indexed inclusive
  endCol: number; // 0-indexed exclusive
  bgHex: string;
}

export interface SheetTabPayload {
  tabName: string;
  kind: 'summary' | 'factoryYear' | 'masterBackup';
  tabColorHex: string;
  rows: (string | number)[][];
  freezeRows: number;
  freezeCols: number;
  headerRowIndex: number; // 0-indexed row index of main column headers
  groupHeaderRowIndex?: number; // 0-indexed row index of grouped super-headers (Row 3 => 2)
  merges: SheetMergeRange[];
  groupColors: SheetGroupHeaderColor[];
  subtotalRows: number[]; // 0-indexed row indices
  annualTotalRows: number[]; // 0-indexed row indices
  qtyCols: number[]; // 0-indexed (#,##0.##)
  hrsCols: number[]; // 0-indexed (0.##)
  currencyCols: number[]; // 0-indexed (#,##0.00)
  intCols: number[]; // 0-indexed (#,##0)
  pctCols?: number[]; // 0-indexed (0.0%)
  centerCols?: number[]; // 0-indexed CENTER aligned columns
  wrapCols?: number[]; // 0-indexed WRAP text columns
  auditColIndex?: number; // 0-indexed Audit Flag column
  basicFilterRange?: SheetMergeRange;
  colWidths: number[]; // pixel width per column
}



export function columnIndexToA1(colIndexZeroBased: number): string {
  let n = colIndexZeroBased + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result || 'A';
}



export function sanitizeSheetTabPart(raw: string): string {
  return raw
    .replace(/[:\\/?*[\]]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatMonthYearLabel(monthKey: string): string {
  const [yearStr, monthStr] = monthKey.split('-');
  const monthIdx = Number(monthStr) - 1;
  const monthLabel =
    monthIdx >= 0 && monthIdx < 12 ? MONTH_SHORT_NAMES[monthIdx] : monthStr || '00';
  return `${monthLabel} ${yearStr || '0000'}`;
}

export function formatWeekdayShort(dateIso: string): string {
  const parts = dateIso.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return '';
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  return WEEKDAY_SHORT_NAMES[dt.getDay()] || '';
}

export function formatFactoryYearTabName(company: string, dateOrYear: string): string {
  const year = dateOrYear.slice(0, 4);
  const suffix = ` - ${year}`;
  const maxCompanyLen = Math.max(10, 99 - suffix.length);
  let cleanCompany = sanitizeSheetTabPart(company) || 'Factory';
  if (cleanCompany.length > maxCompanyLen) {
    cleanCompany = cleanCompany.slice(0, maxCompanyLen).trim();
  }
  const candidate = `${cleanCompany}${suffix}`;
  if (
    candidate.toLowerCase() === SUMMARY_TAB_NAME.toLowerCase() ||
    candidate.toLowerCase() === MASTER_BACKUP_TAB_NAME.toLowerCase()
  ) {
    return `${cleanCompany} Report${suffix}`.slice(0, 99);
  }
  return candidate;
}



export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/(?!e\/)([a-zA-Z0-9_-]{5,128})/);
  if (urlMatch?.[1]) return urlMatch[1];
  if (/^[a-zA-Z0-9_-]{10,128}$/.test(trimmed)) return trimmed;
  return null;
}

function escapeSheetTextCell(raw: string): string {
  const s = String(raw || '');
  return /^[=+\-@]/.test(s) ? `'${s}` : s;
}

function normalizeRowsMatrix(rows: (string | number)[][]): (string | number)[][] {
  if (rows.length === 0) return rows;
  const numCols = Math.max(1, rows[0]?.length || 1);
  return rows.map((row) => {
    const out: (string | number)[] = new Array(numCols);
    for (let c = 0; c < numCols; c++) {
      const val = row[c];
      if (val === null || val === undefined) {
        out[c] = '';
      } else if (typeof val === 'number') {
        out[c] = Number.isFinite(val) ? val : 0;
      } else {
        out[c] = val;
      }
    }
    return out;
  });
}

async function parseAppsScriptJsonResponse<T extends { ok?: boolean; error?: string }>(
  res: Response,
  operationLabel: string
): Promise<T> {
  const rawText = await res.text().catch(() => '');
  const trimmed = rawText.trim();

  let parsed: T | null = null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const candidate = JSON.parse(trimmed) as unknown;
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate as T;
      }
    } catch {
      parsed = null;
    }
  }

  if (parsed) {
    if (parsed.ok === false) {
      throw new Error(parsed.error || `Apps Script ${operationLabel} returned an error.`);
    }
    return parsed;
  }

  if (!res.ok) {
    throw new Error(
      `Apps Script ${operationLabel} failed (HTTP ${res.status}). Check that Web App access is set to "Anyone" and a New version is deployed.`
    );
  }

  const lower = trimmed.toLowerCase();
  if (
    lower.includes('accounts.google.com') ||
    lower.includes('servicelogin') ||
    lower.includes('sign in')
  ) {
    throw new Error(
      `Apps Script ${operationLabel} returned a Google Sign-In page. In Apps Script → Deploy → Manage deployments → Edit, set "Execute as: Me" and "Who has access: Anyone", then redeploy.`
    );
  }

  if (trimmed.startsWith('<')) {
    const cleanText = trimmed
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);
    throw new Error(
      `Apps Script ${operationLabel} returned an HTML error page instead of JSON${
        cleanText ? ` (${cleanText})` : ''
      }. Update your Apps Script to v7, set "Who has access: Anyone", and deploy a New version.`
    );
  }

  throw new Error(
    `Apps Script ${operationLabel} did not return a valid JSON response. Update to the v7 Apps Script template and deploy a New version.`
  );
}



export const APPS_SCRIPT_TEMPLATE = `function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function resolveSpreadsheet_(spreadsheetId) {
  var id = String(spreadsheetId || '').trim();
  if (id && id !== 'apps-script' && id.length >= 10) {
    try {
      return SpreadsheetApp.openById(id);
    } catch (e) {}
  }
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  throw new Error('No bound Google Sheet found. Open Extensions -> Apps Script inside your Sheet, or paste the Sheet URL in Utility Hub.');
}

function normalizeMatrix_(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  var maxCols = 1;
  for (var r = 0; r < rows.length; r++) {
    if (Array.isArray(rows[r]) && rows[r].length > maxCols) {
      maxCols = rows[r].length;
    }
  }
  var out = [];
  for (var r2 = 0; r2 < rows.length; r2++) {
    var src = Array.isArray(rows[r2]) ? rows[r2] : [];
    var rowOut = [];
    for (var c = 0; c < maxCols; c++) {
      var val = c < src.length ? src[c] : '';
      rowOut.push(val === null || val === undefined ? '' : val);
    }
    out.push(rowOut);
  }
  return out;
}

function doGet(e) {
  try {
    var reqId = (e && e.parameter && e.parameter.spreadsheetId) ? String(e.parameter.spreadsheetId) : '';
    var ss = resolveSpreadsheet_(reqId);
    var mode = (e && e.parameter && e.parameter.mode) ? String(e.parameter.mode) : '';

    if (mode === 'ping') {
      var pingSheets = ss.getSheets();
      var names = [];
      for (var s = 0; s < pingSheets.length; s++) {
        names.push(pingSheets[s].getName());
      }
      return jsonOut_({
        ok: true,
        version: 8,
        mode: 'ping',
        spreadsheetId: ss.getId(),
        spreadsheetUrl: ss.getUrl(),
        spreadsheetTitle: ss.getName(),
        tabsCount: pingSheets.length,
        sheetNames: names
      });
    }

    if (mode === 'workbook') {
      var allSheets = ss.getSheets();
      var tabsOut = [];
      for (var i = 0; i < allSheets.length; i++) {
        var sh = allSheets[i];
        var name = sh.getName();
        var isFactoryYear = / - \\d{4}$/.test(name);
        if (name !== 'Master_Backup' && !isFactoryYear) continue;
        if (sh.getLastRow() === 0 || sh.getLastColumn() === 0) {
          tabsOut.push({ tabName: name, rows: [] });
          continue;
        }
        var tabRows = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues();
        tabsOut.push({ tabName: name, rows: tabRows });
      }
      return jsonOut_({
        ok: true,
        version: 8,
        mode: 'workbook',
        spreadsheetId: ss.getId(),
        spreadsheetUrl: ss.getUrl(),
        spreadsheetTitle: ss.getName(),
        tabs: tabsOut
      });
    }

    var reqTab = (e && e.parameter && e.parameter.tab) ? String(e.parameter.tab) : '';
    var sheet = reqTab ? ss.getSheetByName(reqTab) : null;
    if (!sheet) {
      sheet = ss.getSheetByName('Master_Backup') || ss.getSheetByName('Executive_Summary') || ss.getSheets()[0];
    }
    if (!sheet || sheet.getLastRow() === 0 || sheet.getLastColumn() === 0) {
      return jsonOut_({ ok: true, version: 8, sheetName: sheet ? sheet.getName() : '', rows: [] });
    }
    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    var rows = sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();
    return jsonOut_({ ok: true, version: 8, sheetName: sheet.getName(), rows: rows });
  } catch (err) {
    return jsonOut_({
      ok: false,
      version: 8,
      error: (err && err.message) ? String(err.message) : String(err)
    });
  }
}

function mergeScopedMasterRows_(sheet, incomingRows, scopedLowerMap, tz) {
  if (!sheet || !Array.isArray(incomingRows) || incomingRows.length === 0) return incomingRows;
  var header = incomingRows[0];
  var numCols = header.length;
  var lastRow = sheet.getLastRow();
  var lastCol = Math.min(sheet.getLastColumn(), numCols);
  var keptRows = [];

  if (lastRow > 1 && lastCol >= 4) {
    var existingVals = sheet.getRange(2, 1, lastRow - 1, numCols).getValues();
    var existingFormulas = sheet.getRange(2, 1, lastRow - 1, numCols).getFormulas();
    for (var r = 0; r < existingVals.length; r++) {
      var row = existingVals[r];
      var fRow = existingFormulas[r];
      var comp = String(row[3] || '').trim().toLowerCase();
      if (!comp || scopedLowerMap[comp]) continue;

      var normRow = [];
      for (var c = 0; c < numCols; c++) {
        var cellVal = c < row.length ? row[c] : '';
        if (c === 2 && cellVal instanceof Date) {
          normRow.push(Utilities.formatDate(cellVal, tz, 'yyyy-MM-dd'));
        } else if (c === 1 && cellVal instanceof Date) {
          normRow.push(Utilities.formatDate(cellVal, tz, 'MMM yyyy'));
        } else {
          normRow.push(cellVal === null || cellVal === undefined ? '' : cellVal);
        }
      }

      var rawFormulaJ = (fRow && fRow[9]) ? String(fRow[9]) : '';
      var fallbackRate = 0;
      var rateMatch = rawFormulaJ.match(/,([^,)]+)\\)$/);
      if (rateMatch && !isNaN(Number(rateMatch[1]))) {
        fallbackRate = Number(rateMatch[1]);
      } else if (!isNaN(Number(normRow[9]))) {
        fallbackRate = Number(normRow[9]);
      }
      normRow[8] = fallbackRate;
      normRow._fallbackRate = fallbackRate;
      keptRows.push(normRow);
    }
  }

  var mergedData = keptRows.concat(incomingRows.slice(1));
  mergedData.sort(function (a, b) {
    var da = String(a[2] || '');
    var db = String(b[2] || '');
    if (db !== da) return db < da ? -1 : 1;
    var ca = String(a[3] || '');
    var cb = String(b[3] || '');
    if (ca !== cb) return ca < cb ? -1 : 1;
    var ua = String(a[4] || '');
    var ub = String(b[4] || '');
    return ua < ub ? -1 : (ua > ub ? 1 : 0);
  });

  var out = [header];
  for (var i = 0; i < mergedData.length; i++) {
    var rowCopy = mergedData[i].slice(0, numCols);
    var r1 = i + 2;
    rowCopy[8] = '=IF(AND(H' + r1 + '>0,F' + r1 + '>0),F' + r1 + '/H' + r1 + ',0)';
    var jVal = String(rowCopy[9] || '');
    var fb = typeof mergedData[i]._fallbackRate === 'number' ? mergedData[i]._fallbackRate : 0;
    if (jVal.indexOf('=') === 0) {
      var jm = jVal.match(/,([^,)]+)\\)$/);
      if (jm && !isNaN(Number(jm[1]))) fb = Number(jm[1]);
    } else if (!isNaN(Number(rowCopy[9]))) {
      fb = Number(rowCopy[9]);
    }
    rowCopy[9] = '=IF(F' + r1 + '>0,K' + r1 + '/F' + r1 + ',' + fb + ')';
    out.push(rowCopy);
  }
  return out;
}

function mergeScopedSummaryTab_(sheet, item, scopedLowerMap, tz) {
  if (!sheet || !item || !Array.isArray(item.rows) || item.rows.length < 3) return;
  var incomingRows = item.rows;
  var numCols = incomingRows[2].length;
  var keptDataRows = [];

  var incomingTabMap = {};
  var incomingData = [];
  for (var i = 3; i < incomingRows.length; i++) {
    var ir = incomingRows[i];
    if (!ir || String(ir[0] || '').trim() === 'ALL') continue;
    incomingData.push(ir.slice(0, numCols));
    var tName = String(ir[2] || '').trim().toLowerCase();
    if (tName) incomingTabMap[tName] = true;
  }

  var lastRow = sheet.getLastRow();
  var lastCol = Math.min(sheet.getLastColumn(), numCols);
  if (lastRow >= 4 && lastCol >= 3) {
    var exVals = sheet.getRange(4, 1, lastRow - 3, numCols).getValues();
    var exForms = sheet.getRange(4, 1, lastRow - 3, numCols).getFormulas();
    for (var r = 0; r < exVals.length; r++) {
      var vr = exVals[r];
      var fr = exForms[r];
      var colA = String(vr[0] || '').trim();
      var colB = String(vr[1] || '').trim().toLowerCase();
      var colC = String(vr[2] || '').trim().toLowerCase();
      if (!colA || colA === 'ALL') continue;
      if (scopedLowerMap[colB] || incomingTabMap[colC]) continue;
      var combined = [];
      for (var c = 0; c < numCols; c++) {
        var f = fr[c] ? String(fr[c]) : '';
        combined.push(f || (vr[c] === null || vr[c] === undefined ? '' : vr[c]));
      }
      keptDataRows.push(combined);
    }
  }

  var merged = keptDataRows.concat(incomingData);
  merged.sort(function (a, b) {
    var ya = String(a[0] || '');
    var yb = String(b[0] || '');
    if (yb !== ya) return yb < ya ? -1 : 1;
    var ca = String(a[1] || '');
    var cb = String(b[1] || '');
    return ca < cb ? -1 : (ca > cb ? 1 : 0);
  });

  var out = [incomingRows[0], incomingRows[1], incomingRows[2]];
  for (var m = 0; m < merged.length; m++) {
    var rowExcel1 = 4 + m;
    var rowOut = merged[m].slice(0, numCols);
    rowOut[7] = '=IFERROR(G' + rowExcel1 + '/D' + rowExcel1 + ',0)';
    rowOut[8] = '=IFERROR(G' + rowExcel1 + '/E' + rowExcel1 + ',0)';
    out.push(rowOut);
  }

  if (merged.length > 0) {
    var firstSum = 4;
    var lastSum = 3 + merged.length;
    var gtRow1 = out.length + 1;
    out[1][0] = 'Factories & Annual Tabs: ' + merged.length + '   |   Multi-User Scoped Sync: ' + Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm');
    item.annualTotalRows = [out.length];
    out.push([
      'ALL',
      'Group Grand Total',
      merged.length + ' tabs',
      '=SUM(D' + firstSum + ':D' + lastSum + ')',
      '=SUM(E' + firstSum + ':E' + lastSum + ')',
      '=IFERROR(AVERAGE(F' + firstSum + ':F' + lastSum + '),1)',
      '=SUM(G' + firstSum + ':G' + lastSum + ')',
      '=IFERROR(G' + gtRow1 + '/D' + gtRow1 + ',0)',
      '=IFERROR(G' + gtRow1 + '/E' + gtRow1 + ',0)',
      '=SUM(J' + firstSum + ':J' + lastSum + ')',
      '=SUM(K' + firstSum + ':K' + lastSum + ')',
      '=SUM(L' + firstSum + ':L' + lastSum + ')',
      'Auto-Summed'
    ]);
    item.basicFilterRange = {
      startRow: 2,
      endRow: 3 + merged.length,
      startCol: 0,
      endCol: numCols
    };
  } else {
    item.annualTotalRows = [];
    item.basicFilterRange = undefined;
  }
  item.rows = out;
}

function doPost(e) {
  var lock = null;
  try {
    var rawBody = (e && e.postData && e.postData.contents) ? String(e.postData.contents) : '{}';
    var data = JSON.parse(rawBody);

    if (data.action === 'ping') {
      var pingSs = resolveSpreadsheet_(data.spreadsheetId);
      return jsonOut_({
        ok: true,
        version: 8,
        spreadsheetId: pingSs.getId(),
        spreadsheetUrl: pingSs.getUrl(),
        spreadsheetTitle: pingSs.getName()
      });
    }

    // Action 1: Direct HTML email dispatch via Google Apps Script MailApp
    if (data.action === 'sendDailyReport') {
      var recipient = String(data.to || '').trim();
      var subject = String(data.subject || 'Utility Hub Daily Report');
      var htmlBody = String(data.htmlBody || '');
      var textBody = String(data.textBody || 'Please open this report in an HTML-capable email client.');
      if (!recipient) {
        return jsonOut_({ ok: false, error: 'Recipient email is required.' });
      }
      MailApp.sendEmail({
        to: recipient,
        subject: subject,
        body: textBody,
        htmlBody: htmlBody
      });
      return jsonOut_({ ok: true, sentTo: recipient });
    }

    // Action 2: Persist per-user scheduled push mail roster in ScriptProperties
    if (data.action === 'saveMailSchedules') {
      var schedules = Array.isArray(data.schedules) ? data.schedules : [];
      PropertiesService.getScriptProperties().setProperty('DAILY_MAIL_SCHEDULES', JSON.stringify(schedules));
      return jsonOut_({ ok: true, saved: schedules.length });
    }

    lock = LockService.getScriptLock();
    if (!lock.tryLock(25000)) {
      return jsonOut_({
        ok: false,
        version: 8,
        error: 'Google Sheet is busy syncing another update. Please retry in a few seconds.'
      });
    }

    var ss = resolveSpreadsheet_(data.spreadsheetId);
    var tz = ss.getSpreadsheetTimeZone() || 'Asia/Dhaka';
    var sheetsPayload = Array.isArray(data.sheets) ? data.sheets : [];
    var totalRows = Number(data.totalRows || 0);
    var writtenTabs = {};
    var preserveTabs = { 'Executive_Summary': true, 'Master_Backup': true };

    var scopedCompanies = Array.isArray(data.scopedCompanies) ? data.scopedCompanies : [];
    var scopedLowerMap = {};
    var isScoped = false;
    for (var sc = 0; sc < scopedCompanies.length; sc++) {
      var cleanSc = String(scopedCompanies[sc] || '').trim().toLowerCase();
      if (cleanSc) {
        scopedLowerMap[cleanSc] = true;
        isScoped = true;
      }
    }

    if (sheetsPayload.length === 0) {
      return jsonOut_({ ok: true, version: 8, count: 0, tabs: 0 });
    }

    // Pre-create all tabs first so cross-tab formulas in Executive_Summary resolve immediately
    for (var pIdx = 0; pIdx < sheetsPayload.length; pIdx++) {
      var preName = String(sheetsPayload[pIdx].tabName || 'Report').slice(0, 99);
      if (!ss.getSheetByName(preName)) ss.insertSheet(preName);
    }

    for (var i = 0; i < sheetsPayload.length; i++) {
      var item = sheetsPayload[i];
      var tabName = String(item.tabName || 'Report').slice(0, 99);
      writtenTabs[tabName] = true;
      var sheet = ss.getSheetByName(tabName) || ss.insertSheet(tabName);

      if (isScoped && item.kind === 'masterBackup') {
        item.rows = mergeScopedMasterRows_(sheet, item.rows || [], scopedLowerMap, tz);
        item.basicFilterRange = item.rows.length > 1
          ? { startRow: 0, endRow: item.rows.length, startCol: 0, endCol: item.rows[0].length }
          : undefined;
      } else if (isScoped && item.kind === 'summary') {
        mergeScopedSummaryTab_(sheet, item, scopedLowerMap, tz);
      }

      try {
        var existingFilter = sheet.getFilter();
        if (existingFilter) existingFilter.remove();
      } catch (fe) {}
      try { sheet.clearConditionalFormatRules(); } catch (ce) {}
      sheet.clear();
      if (item.tabColorHex) {
        try { sheet.setTabColor(item.tabColorHex); } catch (te) {}
      }

      var rows = normalizeMatrix_(item.rows || []);
      if (rows.length === 0) continue;
      var numRows = rows.length;
      var numCols = rows[0].length;

      sheet.getRange(1, 1, numRows, numCols).setValues(rows);
      try { sheet.setFrozenRows(Number(item.freezeRows || 1)); } catch (frErr) {}
      if (item.freezeCols) {
        try { sheet.setFrozenColumns(Number(item.freezeCols)); } catch (fcErr) {}
      }

      var fullRange = sheet.getRange(1, 1, numRows, numCols);
      fullRange.setVerticalAlignment('middle').setFontFamily('Arial').setFontSize(9.5).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);

      var headerIdx = Number(item.headerRowIndex || 0);
      var firstDataRow = headerIdx + 2; // 1-indexed

      if (firstDataRow <= numRows) {
        var dataCount = numRows - firstDataRow + 1;
        sheet.getRange(firstDataRow, 1, dataCount, numCols)
          .setBorder(true, true, true, true, true, true, '#E2E8F0', SpreadsheetApp.BorderStyle.SOLID);
        sheet.setRowHeights(firstDataRow, dataCount, 24);

        var bgs = [];
        for (var r = 0; r < dataCount; r++) {
          var rowBg = (r % 2 === 1) ? '#F8FAFC' : '#FFFFFF';
          var rowColors = [];
          for (var c = 0; c < numCols; c++) rowColors.push(rowBg);
          bgs.push(rowColors);
        }
        sheet.getRange(firstDataRow, 1, dataCount, numCols).setBackgrounds(bgs);

        var centerCols = item.centerCols || [];
        for (var cnc = 0; cnc < centerCols.length; cnc++) {
          if (centerCols[cnc] + 1 <= numCols) {
            sheet.getRange(firstDataRow, centerCols[cnc] + 1, dataCount, 1).setHorizontalAlignment('center');
          }
        }
        var wrapCols = item.wrapCols || [];
        for (var wnc = 0; wnc < wrapCols.length; wnc++) {
          if (wrapCols[wnc] + 1 <= numCols) {
            sheet.getRange(firstDataRow, wrapCols[wnc] + 1, dataCount, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);
          }
        }

        var intCols = item.intCols || [];
        for (var ic = 0; ic < intCols.length; ic++) {
          if (intCols[ic] + 1 <= numCols) {
            sheet.getRange(firstDataRow, intCols[ic] + 1, dataCount, 1).setNumberFormat('#,##0').setHorizontalAlignment('right');
          }
        }
        var qtyCols = item.qtyCols || [];
        for (var qc = 0; qc < qtyCols.length; qc++) {
          if (qtyCols[qc] + 1 <= numCols) {
            sheet.getRange(firstDataRow, qtyCols[qc] + 1, dataCount, 1).setNumberFormat('#,##0.##').setHorizontalAlignment('right');
          }
        }
        var hrsCols = item.hrsCols || [];
        for (var hc = 0; hc < hrsCols.length; hc++) {
          if (hrsCols[hc] + 1 <= numCols) {
            sheet.getRange(firstDataRow, hrsCols[hc] + 1, dataCount, 1).setNumberFormat('0.##').setHorizontalAlignment('right');
          }
        }
        var curCols = item.currencyCols || [];
        for (var cc = 0; cc < curCols.length; cc++) {
          if (curCols[cc] + 1 <= numCols) {
            sheet.getRange(firstDataRow, curCols[cc] + 1, dataCount, 1).setNumberFormat('#,##0.00').setHorizontalAlignment('right');
          }
        }
        var pctCols = item.pctCols || [];
        for (var pc = 0; pc < pctCols.length; pc++) {
          if (pctCols[pc] + 1 <= numCols) {
            sheet.getRange(firstDataRow, pctCols[pc] + 1, dataCount, 1).setNumberFormat('0.0%').setHorizontalAlignment('right');
          }
        }

        if (typeof item.auditColIndex === 'number' && item.auditColIndex + 1 <= numCols) {
          try {
            var auditColNum = item.auditColIndex + 1;
            var auditRange = sheet.getRange(firstDataRow, auditColNum, dataCount, 1);
            auditRange.setHorizontalAlignment('center');
            var auditColA1 = auditRange.getA1Notation().replace(/[0-9:]+.*/, '');
            var okRule = SpreadsheetApp.newConditionalFormatRule()
              .whenFormulaSatisfied('=AND(LEFT($A' + firstDataRow + ',8)<>"SUBTOTAL",LEFT($A' + firstDataRow + ',6)<>"ANNUAL",LEFT($A' + firstDataRow + ',3)<>"ALL",ISNUMBER(SEARCH("Verified",' + auditColA1 + firstDataRow + ')))')
              .setBackground('#ECFDF5')
              .setFontColor('#065F46')
              .setBold(true)
              .setRanges([auditRange])
              .build();
            var flagRule = SpreadsheetApp.newConditionalFormatRule()
              .whenFormulaSatisfied('=AND(LEFT($A' + firstDataRow + ',8)<>"SUBTOTAL",LEFT($A' + firstDataRow + ',6)<>"ANNUAL",LEFT($A' + firstDataRow + ',3)<>"ALL",LEN(' + auditColA1 + firstDataRow + ')>0,ISERROR(SEARCH("Verified",' + auditColA1 + firstDataRow + ')))')
              .setBackground('#FEF3C7')
              .setFontColor('#92400E')
              .setBold(true)
              .setRanges([auditRange])
              .build();
            sheet.setConditionalFormatRules([okRule, flagRule]);
          } catch (cfErr) {}
        }
      }

      if (item.basicFilterRange) {
        try {
          var bf = item.basicFilterRange;
          var bfRows = bf.endRow - bf.startRow;
          var bfCols = Math.min(numCols - bf.startCol, bf.endCol - bf.startCol);
          if (bfRows > 1 && bfCols > 0) {
            sheet.getRange(bf.startRow + 1, bf.startCol + 1, bfRows, bfCols).createFilter();
          }
        } catch (bfErr) {}
      }

      var merges = item.merges || [];
      for (var m = 0; m < merges.length; m++) {
        var mg = merges[m];
        if (mg.endCol > mg.startCol && mg.endRow > mg.startRow && mg.endRow <= numRows && mg.endCol <= numCols) {
          try {
            sheet.getRange(mg.startRow + 1, mg.startCol + 1, mg.endRow - mg.startRow, mg.endCol - mg.startCol).merge();
          } catch (mgErr) {}
        }
      }

      if (item.kind !== 'masterBackup') {
        sheet.getRange(1, 1, 1, numCols)
          .setBackground('#0F172A').setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(12).setHorizontalAlignment('left');
        sheet.setRowHeight(1, 36);
        if (numRows >= 2) {
          sheet.getRange(2, 1, 1, numCols)
            .setBackground('#F1F5F9').setFontColor('#334155').setFontSize(9.5).setHorizontalAlignment('left')
            .setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP)
            .setBorder(null, null, true, null, null, null, '#CBD5E1', SpreadsheetApp.BorderStyle.SOLID);
          sheet.setRowHeight(2, 26);
        }
        if (typeof item.groupHeaderRowIndex === 'number') {
          var gRow = item.groupHeaderRowIndex + 1;
          sheet.setRowHeight(gRow, 25);
          var gColors = item.groupColors || [];
          for (var g = 0; g < gColors.length; g++) {
            var gc = gColors[g];
            if (gc.endCol > gc.startCol && gc.endCol <= numCols) {
              sheet.getRange(gRow, gc.startCol + 1, 1, gc.endCol - gc.startCol)
                .setBackground(gc.bgHex).setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(9.5).setHorizontalAlignment('center')
                .setBorder(true, true, true, true, null, null, '#FFFFFF', SpreadsheetApp.BorderStyle.SOLID);
            }
          }
        }
        var colHdrRow = headerIdx + 1;
        sheet.setRowHeight(colHdrRow, 28);
        sheet.getRange(colHdrRow, 1, 1, numCols)
          .setBackground('#E2E8F0').setFontColor('#0F172A').setFontWeight('bold').setFontSize(9).setHorizontalAlignment('center')
          .setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP)
          .setBorder(true, true, true, true, true, null, '#94A3B8', SpreadsheetApp.BorderStyle.SOLID);
      } else {
        sheet.setRowHeight(1, 28);
        sheet.getRange(1, 1, 1, numCols)
          .setBackground('#0F172A').setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(9.5).setHorizontalAlignment('center')
          .setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);
      }

      var subRows = item.subtotalRows || [];
      for (var sr = 0; sr < subRows.length; sr++) {
        var rNum = subRows[sr] + 1;
        if (rNum <= numRows) {
          sheet.getRange(rNum, 1, 1, numCols)
            .setBackground('#E2E8F0').setFontColor('#0F172A').setFontWeight('bold')
            .setBorder(true, true, true, true, true, null, '#94A3B8', SpreadsheetApp.BorderStyle.SOLID);
          sheet.getRange(rNum, 1, 1, Math.min(3, numCols)).setHorizontalAlignment('left');
          sheet.setRowHeight(rNum, 26);
        }
      }

      var totRows = item.annualTotalRows || [];
      for (var tr = 0; tr < totRows.length; tr++) {
        var tNum = totRows[tr] + 1;
        if (tNum <= numRows) {
          sheet.getRange(tNum, 1, 1, numCols)
            .setBackground('#CCFBF1').setFontColor('#0F172A').setFontWeight('bold').setFontSize(10)
            .setBorder(true, true, true, true, true, null, '#0F766E', SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
          sheet.getRange(tNum, 1, 1, Math.min(3, numCols)).setHorizontalAlignment('left');
          sheet.setRowHeight(tNum, 28);
        }
      }

      var widths = item.colWidths || [];
      for (var w = 0; w < Math.min(widths.length, numCols); w++) {
        sheet.setColumnWidth(w + 1, Number(widths[w] || 100));
      }
    }

    SpreadsheetApp.flush();

    if (!isScoped) {
      for (var idx = 0; idx < sheetsPayload.length; idx++) {
        var targetSheet = ss.getSheetByName(String(sheetsPayload[idx].tabName || '').slice(0, 99));
        if (targetSheet && targetSheet.getIndex() !== idx + 1) {
          try {
            ss.setActiveSheet(targetSheet);
            ss.moveActiveSheet(idx + 1);
          } catch (mvErr) {}
        }
      }
    }

    if (data.pruneStaleTabs && !isScoped) {
      var existingSheets = ss.getSheets();
      for (var p = 0; p < existingSheets.length; p++) {
        var candidate = existingSheets[p];
        var cName = candidate.getName();
        if (writtenTabs[cName] || preserveTabs[cName]) continue;
        if (ss.getSheets().length <= 1) continue;
        if (cName === 'Monthly_Summary' || cName === 'All_Summary' || cName === 'UtilityEntries') {
          ss.deleteSheet(candidate);
          continue;
        }
        if (candidate.getLastRow() >= 1 && candidate.getLastColumn() >= 1) {
          var topLeft = String(candidate.getRange(1, 1).getValue() || '');
          if (topLeft === 'Date' || topLeft.indexOf('Annual Utility') >= 0 || topLeft.indexOf('Executive') >= 0) {
            ss.deleteSheet(candidate);
          }
        }
      }
    }

    return jsonOut_({
      ok: true,
      version: 8,
      count: totalRows,
      tabs: sheetsPayload.length,
      spreadsheetId: ss.getId(),
      spreadsheetUrl: ss.getUrl(),
      spreadsheetTitle: ss.getName()
    });
  } catch (err) {
    return jsonOut_({
      ok: false,
      version: 8,
      error: (err && err.message) ? String(err.message) : String(err)
    });
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (le) {}
    }
  }
}

// Run once manually inside Apps Script Editor to enable automated every-15-min schedule checks
function installDailyMailTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'sendScheduledDailyUtilityReports') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('sendScheduledDailyUtilityReports').timeBased().everyMinutes(15).create();
}

function sendScheduledDailyUtilityReports() {
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty('DAILY_MAIL_SCHEDULES');
  if (!raw) return;
  var schedules = JSON.parse(raw);
  if (!Array.isArray(schedules) || schedules.length === 0) return;

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return;
  var tz = ss.getSpreadsheetTimeZone() || 'Asia/Dhaka';
  var now = new Date();
  var todayStr = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  var hhmmNow = Utilities.formatDate(now, tz, 'HH:mm');
  var yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  var reportDate = Utilities.formatDate(yesterday, tz, 'yyyy-MM-dd');

  var master = ss.getSheetByName('Master_Backup');
  var rows = (master && master.getLastRow() > 1) ? master.getDataRange().getValues() : [];

  for (var s = 0; s < schedules.length; s++) {
    var sched = schedules[s];
    if (!sched || !sched.email || !sched.time) continue;
    var sentKey = 'DAILY_SENT_' + String(sched.uid || sched.email);
    if (props.getProperty(sentKey) === todayStr) continue;
    if (hhmmNow < String(sched.time)) continue;

    var allowedSet = Array.isArray(sched.companies) && sched.companies.length > 0 ? sched.companies : null;
    var totalCost = 0;
    var rowHtml = '';

    for (var r = 1; r < rows.length; r++) {
      var dStr = String(rows[r][2] || '').slice(0, 10);
      var comp = String(rows[r][3] || '');
      if (dStr !== reportDate) continue;
      if (allowedSet && allowedSet.indexOf(comp) === -1) continue;
      var utilName = String(rows[r][4] || '');
      var cons = Number(rows[r][5] || 0);
      var unit = String(rows[r][6] || '');
      var hrs = Number(rows[r][7] || 0);
      var cost = Number(rows[r][10] || 0);
      totalCost += cost;
      rowHtml += '<tr><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;">' + comp + '</td><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;">' + utilName + '</td><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:right;">' + cons.toFixed(2) + ' ' + unit + '</td><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:right;">' + hrs.toFixed(1) + 'h</td><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:bold;">৳' + cost.toFixed(2) + '</td></tr>';
    }

    var html = '<div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden;">' +
      '<div style="background:#0F172A;color:#fff;padding:18px 20px;"><div style="font-size:11px;color:#5EEAD4;font-weight:bold;">UTILITY HUB DAILY REPORT</div><div style="font-size:18px;font-weight:bold;margin-top:4px;">Daily Summary for ' + reportDate + '</div></div>' +
      '<div style="padding:16px 20px;font-size:13px;color:#334155;"><p>Hello <strong>' + String(sched.name || 'Team') + '</strong>,</p><p>Total utility spend on <strong>' + reportDate + '</strong>: <strong style="color:#0F172A;">৳' + totalCost.toFixed(2) + '</strong></p>' +
      '<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:12px;border:1px solid #e2e8f0;"><thead><tr style="background:#f1f5f9;"><th align="left" style="padding:7px 8px;">Factory</th><th align="left" style="padding:7px 8px;">Utility</th><th align="right" style="padding:7px 8px;">Cons</th><th align="right" style="padding:7px 8px;">Hrs</th><th align="right" style="padding:7px 8px;">Cost</th></tr></thead><tbody>' +
      (rowHtml || '<tr><td colspan="5" style="padding:12px;text-align:center;color:#64748b;">No entries logged for ' + reportDate + '</td></tr>') +
      '</tbody></table></div></div>';

    MailApp.sendEmail({
      to: String(sched.email),
      subject: 'Utility Hub Daily Report · ' + reportDate + ' · ৳' + totalCost.toFixed(2),
      body: 'Utility Hub Daily Report for ' + reportDate + ' | Total Spend: ৳' + totalCost.toFixed(2),
      htmlBody: html
    });
    props.setProperty(sentKey, todayStr);
  }
}`;

export function isValidAppsScriptUrl(url: string): boolean {
  return /^https:\/\/script\.google\.com\/macros\/s\/[a-zA-Z0-9_-]+\/exec$/.test(
    url.trim()
  );
}

interface DayConsolidatedRecord {
  date: string;
  monthKey: string;
  utilities: Map<string, UtilityEntry>;
  generation?: GenerationEntry;
}

function roundNum(val: number | undefined | null, digits = 2): number {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return 0;
  const factor = 10 ** digits;
  return Math.round(num * factor) / factor;
}

function isElectricityUtilityItem(util?: { id?: string; name?: string; unit?: string } | null): boolean {
  if (!util) return false;
  const idLower = String(util.id || '').trim().toLowerCase();
  const nameLower = String(util.name || '').trim().toLowerCase();
  return (
    idLower === 'electricity' ||
    nameLower === 'electricity' ||
    nameLower.includes('grid electricity')
  );
}

function parseGridBreakdownList(raw?: string): GridProviderReading[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => r && typeof r === 'object')
      .map((r) => ({
        provider: String((r as GridProviderReading).provider || 'Grid').trim() || 'Grid',
        tariff:
          (r as GridProviderReading).tariff === 'peak' ||
          (r as GridProviderReading).tariff === 'offPeak'
            ? (r as GridProviderReading).tariff
            : ('flat' as GridTariffPeriod),
        kwh: Number((r as GridProviderReading).kwh) || 0,
        operatingHours: Number((r as GridProviderReading).operatingHours) || 0,
        unitCost: Number((r as GridProviderReading).unitCost) || 0,
        cost: Number((r as GridProviderReading).cost) || 0,
      }));
  } catch {
    return [];
  }
}

function formatMasterGridLabel(
  baseUtilityName: string,
  provider: string,
  tariff: GridTariffPeriod
): string {
  const cleanProvider = provider.trim();
  const hasNamedProvider =
    Boolean(cleanProvider) && cleanProvider.toLowerCase() !== 'grid';
  const suffix =
    tariff === 'offPeak' ? ' (Off-Peak)' : tariff === 'peak' ? ' (Peak)' : ' (Flat)';
  return hasNamedProvider
    ? `${baseUtilityName} — ${cleanProvider}${suffix}`
    : `${baseUtilityName}${suffix}`;
}

function getRecordRecencyMs(rec: {
  updatedAt?: { toMillis?: () => number } | null;
  createdAt?: { toMillis?: () => number } | null;
  id?: string;
}): number {
  const upd = rec.updatedAt?.toMillis?.();
  if (typeof upd === 'number' && Number.isFinite(upd)) return upd;
  const crt = rec.createdAt?.toMillis?.();
  if (typeof crt === 'number' && Number.isFinite(crt)) return crt;
  return 0;
}

function deduplicateUtilityEntriesForSheets(entries: UtilityEntry[]): UtilityEntry[] {
  const byKey = new Map<string, UtilityEntry>();
  for (const e of entries) {
    if (!e.date || !e.company || !e.utilityId) continue;
    const key = makeUtilityCompositeKey(e.date, e.company, e.utilityId);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, e);
      continue;
    }
    const prevMs = getRecordRecencyMs(prev);
    const nextMs = getRecordRecencyMs(e);
    if (nextMs > prevMs || (nextMs === prevMs && e.id.localeCompare(prev.id) > 0)) {
      byKey.set(key, e);
    }
  }
  return Array.from(byKey.values());
}

function deduplicateGenerationEntriesForSheets(
  generationEntries: GenerationEntry[]
): GenerationEntry[] {
  const byKey = new Map<string, GenerationEntry>();
  for (const g of generationEntries) {
    if (!g.date || !g.company) continue;
    const key = makeGenerationCompositeKey(g.date, g.company);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, g);
      continue;
    }
    const prevMs = getRecordRecencyMs(prev);
    const nextMs = getRecordRecencyMs(g);
    if (nextMs > prevMs || (nextMs === prevMs && g.id.localeCompare(prev.id) > 0)) {
      byKey.set(key, g);
    }
  }
  return Array.from(byKey.values());
}

export function buildMasterBackupPayload(
  entries: UtilityEntry[],
  utilities: UtilityItem[],
  generationEntries: GenerationEntry[] = [],
  companies: CompanyItem[] = []
): SheetTabPayload {
  const dedupedEntries = deduplicateUtilityEntriesForSheets(entries);
  const dedupedGen = deduplicateGenerationEntriesForSheets(generationEntries);

  const utilMap = new Map(utilities.map((u) => [u.id, u]));
  const companyMap = new Map(companies.map((c) => [c.name.trim().toLowerCase(), c]));
  const companyOrderMap = new Map<string, number>();
  companies.forEach((c, idx) => {
    companyOrderMap.set(c.name.trim().toLowerCase(), c.order ?? idx);
  });
  const utilOrderMap = new Map<string, number>();
  utilities.forEach((u, idx) => {
    utilOrderMap.set(u.id, u.order ?? idx);
  });
  const genMap = new Map<string, GenerationEntry>();
  for (const g of dedupedGen) {
    genMap.set(makeGenerationCompositeKey(g.date, g.company), g);
  }

  const sorted = [...dedupedEntries].sort((a, b) => {
    const dateCmp = b.date.localeCompare(a.date);
    if (dateCmp !== 0) return dateCmp;
    const cOrdA = companyOrderMap.get(a.company.trim().toLowerCase()) ?? 10000;
    const cOrdB = companyOrderMap.get(b.company.trim().toLowerCase()) ?? 10000;
    if (cOrdA !== cOrdB) return cOrdA - cOrdB;
    const compCmp = a.company.localeCompare(b.company);
    if (compCmp !== 0) return compCmp;
    const uOrdA = utilOrderMap.get(a.utilityId) ?? 10000;
    const uOrdB = utilOrderMap.get(b.utilityId) ?? 10000;
    if (uOrdA !== uOrdB) return uOrdA - uOrdB;
    return a.utilityName.localeCompare(b.utilityName);
  });

  const dataRows: (string | number)[][] = [];

  for (const entry of sorted) {
    const meta = utilMap.get(entry.utilityId);
    const year = entry.date.slice(0, 4);
    const monthLabel = formatMonthYearLabel(entry.date.slice(0, 7));
    const baseName = meta?.name || entry.utilityName;
    const baseUnit = meta?.unit || entry.unit;

    const isElec =
      isElectricityUtilityItem(meta) ||
      isElectricityUtilityItem({ id: entry.utilityId, name: entry.utilityName });
    const gen = isElec ? genMap.get(makeGenerationCompositeKey(entry.date, entry.company)) : undefined;
    const compMeta = companyMap.get(entry.company.trim().toLowerCase());
    const parsedGrid = parseGridBreakdownList(gen?.gridProviderBreakdown).filter(
      (r) => r.kwh > 0 || r.cost > 0 || (r.operatingHours ?? 0) > 0
    );
    const hasSplitTariff =
      isElec &&
      parsedGrid.length > 0 &&
      (parsedGrid.some((r) => r.tariff === 'peak' || r.tariff === 'offPeak') ||
        parsedGrid.length > 1);

    if (hasSplitTariff) {
      const tariffOrder = resolveGridTariffOrder(compMeta);
      const orderedGrid = sortGridReadingsByTariffOrder(
        parsedGrid,
        tariffOrder,
        compMeta?.gridProviders || []
      );
      for (const gp of orderedGrid) {
        const r1 = dataRows.length + 2;
        const t = gp.tariff || 'flat';
        const provSlug = (gp.provider || 'Grid')
          .trim()
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .slice(0, 24);
        const hrs = roundNum(Number(gp.operatingHours ?? 0), 2);
        const kwh = roundNum(gp.kwh, 2);
        const cost = roundNum(gp.cost, 2);
        const rowLabel = formatMasterGridLabel(baseName, gp.provider, t);
        const subId = `${entry.id}__grid_${t}_${provSlug}`;
        dataRows.push([
          year,
          monthLabel,
          entry.date,
          entry.company,
          rowLabel,
          kwh,
          baseUnit,
          hrs,
          `=IF(AND(H${r1}>0,F${r1}>0),F${r1}/H${r1},0)`,
          `=IF(F${r1}>0,K${r1}/F${r1},${roundNum(gp.unitCost ?? 0, 4)})`,
          cost,
          escapeSheetTextCell(entry.note || ''),
          escapeSheetTextCell(entry.enteredByName || ''),
          subId,
        ]);
      }
      continue;
    }

    const r1 = dataRows.length + 2;
    const hrs = roundNum(entry.operatingHours ?? 0, 2);
    dataRows.push([
      year,
      monthLabel,
      entry.date,
      entry.company,
      baseName,
      roundNum(entry.consumption, 2),
      baseUnit,
      hrs,
      `=IF(AND(H${r1}>0,F${r1}>0),F${r1}/H${r1},0)`,
      `=IF(F${r1}>0,K${r1}/F${r1},${roundNum(entry.unitCost ?? 0, 4)})`,
      roundNum(entry.cost, 2),
      escapeSheetTextCell(entry.note || ''),
      escapeSheetTextCell(entry.enteredByName || ''),
      entry.id,
    ]);
  }

  const rows = normalizeRowsMatrix([MASTER_BACKUP_HEADER_ROW, ...dataRows]);

  return {
    tabName: MASTER_BACKUP_TAB_NAME,
    kind: 'masterBackup',
    tabColorHex: '#475569',
    rows,
    freezeRows: 1,
    freezeCols: 3,
    headerRowIndex: 0,
    merges: [],
    groupColors: [],
    subtotalRows: [],
    annualTotalRows: [],
    intCols: [],
    qtyCols: [5, 8],
    hrsCols: [7],
    currencyCols: [9, 10],
    centerCols: [0, 1, 2, 6],
    wrapCols: [11],
    basicFilterRange:
      rows.length > 1
        ? {
            startRow: 0,
            endRow: rows.length,
            startCol: 0,
            endCol: MASTER_BACKUP_HEADER_ROW.length,
          }
        : undefined,
    colWidths: [64, 92, 105, 160, 185, 105, 72, 105, 92, 120, 125, 220, 130, 195],
  };
}

export function buildFactoryYearReportSheetsPayload(
  entries: UtilityEntry[],
  utilities: UtilityItem[],
  options?: {
    generationEntries?: GenerationEntry[];
    companies?: CompanyItem[];
    ensureTabKeys?: Array<{ company: string; monthKey: string }>;
  }
): {
  tabs: SheetTabPayload[];
  totalRows: number;
} {
  const dedupedEntries = deduplicateUtilityEntriesForSheets(entries);
  const genEntries = deduplicateGenerationEntriesForSheets(
    options?.generationEntries || []
  );
  const companyMap = new Map(
    (options?.companies || []).map((c) => [c.name.trim().toLowerCase(), c])
  );
  const utilById = new Map(utilities.map((u) => [u.id, u]));
  const orderedUtilities = [...utilities].sort((a, b) => a.order - b.order);

  const issueLookup = buildFactoryIssueLookupForSheet({
    entries: dedupedEntries,
    generationEntries: genEntries,
    utilities,
    companies: options?.companies || [],
  });

  type YearBucket = {
    company: string;
    year: string;
    tabName: string;
    entryCount: number;
    byDate: Map<string, DayConsolidatedRecord>;
    usedUtilityIds: Set<string>;
    hasBoilers: boolean;
    hasGenerators: boolean;
    hasSolar: boolean;
  };

  const buckets = new Map<string, YearBucket>();

  const getOrCreateBucket = (company: string, dateOrYear: string): YearBucket | null => {
    const cleanCompany = company.trim();
    const lowerCompany = cleanCompany.toLowerCase();
    const year = dateOrYear.slice(0, 4);
    if (!cleanCompany || !/^\d{4}$/.test(year)) return null;
    const compMeta = companyMap.get(lowerCompany);
    const canonicalName = compMeta?.name || cleanCompany;
    const key = `${lowerCompany}|||${year}`;
    let b = buckets.get(key);
    if (!b) {
      b = {
        company: canonicalName,
        year,
        tabName: formatFactoryYearTabName(canonicalName, year),
        entryCount: 0,
        byDate: new Map(),
        usedUtilityIds: new Set(),
        hasBoilers: Boolean(compMeta && (compMeta.boilerCount ?? 0) > 0),
        hasGenerators: Boolean(
          compMeta &&
            ((compMeta.dieselGeneratorCount ?? 0) > 0 ||
              (compMeta.gasGeneratorCount ?? 0) > 0)
        ),
        hasSolar: Boolean(compMeta && (compMeta.solarCount ?? 0) > 0),
      };
      buckets.set(key, b);
    }
    return b;
  };

  const getOrCreateDay = (bucket: YearBucket, date: string): DayConsolidatedRecord => {
    let day = bucket.byDate.get(date);
    if (!day) {
      day = {
        date,
        monthKey: date.slice(0, 7),
        utilities: new Map(),
      };
      bucket.byDate.set(date, day);
    }
    return day;
  };

  for (const entry of dedupedEntries) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) continue;
    const bucket = getOrCreateBucket(entry.company, entry.date);
    if (!bucket) continue;
    bucket.entryCount += 1;
    bucket.usedUtilityIds.add(entry.utilityId);
    const day = getOrCreateDay(bucket, entry.date);
    day.utilities.set(entry.utilityId, entry);
  }

  for (const gen of genEntries) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(gen.date)) continue;
    const bucket = getOrCreateBucket(gen.company, gen.date);
    if (!bucket) continue;
    bucket.entryCount += 1;
    if (
      gen.boilerCount > 0 ||
      gen.steamKg > 0 ||
      gen.boilerFuelQty > 0 ||
      gen.boilerFuelCost > 0 ||
      (gen.boilerOperatingHours ?? 0) > 0
    ) {
      bucket.hasBoilers = true;
    }
    if (
      gen.generatorCount > 0 ||
      gen.generatorKwh > 0 ||
      gen.generatorFuelQty > 0 ||
      gen.generatorFuelCost > 0 ||
      (gen.generatorOperatingHours ?? 0) > 0
    ) {
      bucket.hasGenerators = true;
    }
    if (
      gen.solarSystemCount > 0 ||
      gen.solarKwh > 0 ||
      gen.solarSavings > 0 ||
      (gen.solarOperatingHours ?? 0) > 0
    ) {
      bucket.hasSolar = true;
    }
    const day = getOrCreateDay(bucket, gen.date);
    day.generation = gen;
  }

  if (options?.ensureTabKeys) {
    for (const extra of options.ensureTabKeys) {
      if (extra.company && extra.monthKey) {
        getOrCreateBucket(extra.company, extra.monthKey);
      }
    }
  }

  const companyOrderMap = new Map<string, number>();
  (options?.companies || []).forEach((c, idx) => {
    companyOrderMap.set(c.name, c.order ?? idx);
  });

  const sortedBuckets = Array.from(buckets.values()).sort((a, b) => {
    const yrCmp = b.year.localeCompare(a.year);
    if (yrCmp !== 0) return yrCmp;
    const ordA = companyOrderMap.get(a.company) ?? 10000;
    const ordB = companyOrderMap.get(b.company) ?? 10000;
    if (ordA !== ordB) return ordA - ordB;
    return a.company.localeCompare(b.company);
  });

  const factoryTabs: SheetTabPayload[] = [];
  const summaryRowsData: {
    year: string;
    company: string;
    tabName: string;
    activeDays: number;
    totalHours: number;
    hrsCompletenessRatio: number;
    totalSpend: number;
    steamKg: number;
    genAndSolarKwh: number;
    solarSaved: number;
    flaggedDays: number;
    auditSummary: string;
    annualRow1: number;
    hrsColA1: string;
    spendColA1: string;
    steamColA1: string | null;
    genKwhColA1: string | null;
    solarKwhColA1: string | null;
    solarSavedColA1: string | null;
  }[] = [];

  const generatedStamp = new Date().toISOString().slice(0, 16).replace('T', ' ');

  for (const bucket of sortedBuckets) {
    const activeUtils: UtilityItem[] = [];
    const seenIds = new Set<string>();
    for (const u of orderedUtilities) {
      if (bucket.usedUtilityIds.has(u.id)) {
        activeUtils.push(u);
        seenIds.add(u.id);
      }
    }
    for (const uid of bucket.usedUtilityIds) {
      if (!seenIds.has(uid)) {
        const fallback = utilById.get(uid);
        if (fallback) {
          activeUtils.push(fallback);
        } else {
          activeUtils.push({
            id: uid,
            name: uid,
            unit: 'unit',
            color: '#0F766E',
            order: 999,
            createdBy: '',
            createdAt: null,
          });
        }
      }
    }
    if (activeUtils.length === 0 && orderedUtilities.length > 0) {
      activeUtils.push(...orderedUtilities);
    }

    const groupHeaderRow: string[] = ['Calendar', '', ''];
    const subHeaderRow: string[] = ['Date', 'Day', 'Month'];
    const merges: SheetMergeRange[] = [];
    const groupColors: SheetGroupHeaderColor[] = [
      { startCol: 0, endCol: 3, bgHex: '#1E293B' },
    ];
    merges.push({ startRow: 2, endRow: 3, startCol: 0, endCol: 3 });

    const qtyCols: number[] = [];
    const hrsCols: number[] = [];
    const currencyCols: number[] = [];
    const intCols: number[] = [];
    const colWidths: number[] = [104, 54, 86];

    const summedCols = new Set<number>();
    const ratioColPairs = new Map<number, { numCol: number; denCol: number }>();
    const dayHrsInputCols: number[] = [];
    const dayCostInputCols: number[] = [];

    let colCursor = 3;
    const utilPalette = ['#0F766E', '#115E59', '#0E7490', '#1D4ED8', '#4338CA', '#0369A1'];

    const compMeta = companyMap.get(bucket.company.trim().toLowerCase());
    const tariffOrder = resolveGridTariffOrder(compMeta);
    let hasSplitGridDays = Boolean(compMeta?.gridHasPeakOffPeak);
    let hasFlatGridOnlyDays = false;

    for (const day of bucket.byDate.values()) {
      const parsedGrid = parseGridBreakdownList(day.generation?.gridProviderBreakdown).filter(
        (r) => r.kwh > 0 || r.cost > 0 || (r.operatingHours ?? 0) > 0
      );
      if (parsedGrid.some((r) => r.tariff === 'peak' || r.tariff === 'offPeak')) {
        hasSplitGridDays = true;
      }
      if (parsedGrid.some((r) => (r.tariff || 'flat') === 'flat')) {
        hasFlatGridOnlyDays = true;
      }
      if (parsedGrid.length === 0) {
        const hasElecEntry = Array.from(day.utilities.values()).some(
          (e) =>
            isElectricityUtilityItem({ id: e.utilityId, name: e.utilityName }) &&
            (e.consumption > 0 || e.cost > 0 || (e.operatingHours ?? 0) > 0)
        );
        if (hasElecEntry) hasFlatGridOnlyDays = true;
      }
    }

    const utilBlocks: Array<{
      utilId: string;
      gridTariff?: GridTariffPeriod;
      consIdx: number;
      hrsIdx: number;
      rateHrIdx: number;
      costIdx: number;
    }> = [];

    const appendUtilBlock = (
      utilId: string,
      headerLabel: string,
      unit: string,
      bgHex: string,
      gridTariff?: GridTariffPeriod
    ) => {
      const startCol = colCursor;
      groupHeaderRow.push(headerLabel, '', '', '');
      subHeaderRow.push(
        `Cons (${unit})`,
        'Run Hrs',
        `${unit}/Hr`,
        'Cost (৳)'
      );
      qtyCols.push(startCol, startCol + 2);
      hrsCols.push(startCol + 1);
      currencyCols.push(startCol + 3);
      colWidths.push(102, 72, 86, 110);

      summedCols.add(startCol);
      summedCols.add(startCol + 1);
      summedCols.add(startCol + 3);
      ratioColPairs.set(startCol + 2, { numCol: startCol, denCol: startCol + 1 });
      dayHrsInputCols.push(startCol + 1);
      dayCostInputCols.push(startCol + 3);

      utilBlocks.push({
        utilId,
        gridTariff,
        consIdx: startCol,
        hrsIdx: startCol + 1,
        rateHrIdx: startCol + 2,
        costIdx: startCol + 3,
      });

      merges.push({
        startRow: 2,
        endRow: 3,
        startCol,
        endCol: startCol + 4,
      });
      groupColors.push({
        startCol,
        endCol: startCol + 4,
        bgHex,
      });
      colCursor += 4;
    };

    activeUtils.forEach((util, idx) => {
      if (isElectricityUtilityItem(util) && hasSplitGridDays) {
        const periods = getOrderedGridTariffPeriods(tariffOrder);
        for (const period of periods) {
          if (period === 'offPeak') {
            appendUtilBlock(
              util.id,
              `Grid Off-Peak (${util.unit})`,
              util.unit,
              '#0369A1',
              'offPeak'
            );
          } else {
            appendUtilBlock(
              util.id,
              `Grid Peak (${util.unit})`,
              util.unit,
              '#4338CA',
              'peak'
            );
          }
        }
        if (hasFlatGridOnlyDays) {
          appendUtilBlock(
            util.id,
            `Grid Flat (${util.unit})`,
            util.unit,
            '#1D4ED8',
            'flat'
          );
        }
        return;
      }

      appendUtilBlock(
        util.id,
        `${util.name} (${util.unit})`,
        util.unit,
        utilPalette[idx % utilPalette.length]
      );
    });

    let boilerCols: {
      hrsIdx: number;
      steamIdx: number;
      kgHrIdx: number;
      fuelQtyIdx: number;
      fuelCostIdx: number;
    } | null = null;

    if (bucket.hasBoilers) {
      const startCol = colCursor;
      groupHeaderRow.push('Boilers & Steam', '', '', '', '');
      subHeaderRow.push('Run Hrs', 'Steam (kg)', 'kg/Hr', 'Fuel Qty', 'Fuel Cost (৳)');
      hrsCols.push(startCol);
      qtyCols.push(startCol + 1, startCol + 2, startCol + 3);
      currencyCols.push(startCol + 4);
      colWidths.push(72, 102, 84, 96, 110);

      summedCols.add(startCol);
      summedCols.add(startCol + 1);
      summedCols.add(startCol + 3);
      summedCols.add(startCol + 4);
      ratioColPairs.set(startCol + 2, { numCol: startCol + 1, denCol: startCol });
      dayHrsInputCols.push(startCol);
      dayCostInputCols.push(startCol + 4);

      boilerCols = {
        hrsIdx: startCol,
        steamIdx: startCol + 1,
        kgHrIdx: startCol + 2,
        fuelQtyIdx: startCol + 3,
        fuelCostIdx: startCol + 4,
      };

      merges.push({ startRow: 2, endRow: 3, startCol, endCol: startCol + 5 });
      groupColors.push({ startCol, endCol: startCol + 5, bgHex: '#9A3412' });
      colCursor += 5;
    }

    let genCols: {
      hrsIdx: number;
      kwhIdx: number;
      avgKwIdx: number;
      fuelQtyIdx: number;
      fuelCostIdx: number;
    } | null = null;

    if (bucket.hasGenerators) {
      const startCol = colCursor;
      groupHeaderRow.push('Captive Generators', '', '', '', '');
      subHeaderRow.push('Run Hrs', 'Power (kWh)', 'Avg kW', 'Fuel Qty', 'Fuel Cost (৳)');
      hrsCols.push(startCol);
      qtyCols.push(startCol + 1, startCol + 2, startCol + 3);
      currencyCols.push(startCol + 4);
      colWidths.push(72, 104, 84, 96, 110);

      summedCols.add(startCol);
      summedCols.add(startCol + 1);
      summedCols.add(startCol + 3);
      summedCols.add(startCol + 4);
      ratioColPairs.set(startCol + 2, { numCol: startCol + 1, denCol: startCol });
      dayHrsInputCols.push(startCol);
      dayCostInputCols.push(startCol + 4);

      genCols = {
        hrsIdx: startCol,
        kwhIdx: startCol + 1,
        avgKwIdx: startCol + 2,
        fuelQtyIdx: startCol + 3,
        fuelCostIdx: startCol + 4,
      };

      merges.push({ startRow: 2, endRow: 3, startCol, endCol: startCol + 5 });
      groupColors.push({ startCol, endCol: startCol + 5, bgHex: '#1E40AF' });
      colCursor += 5;
    }

    let solarCols: {
      hrsIdx: number;
      kwhIdx: number;
      savedIdx: number;
    } | null = null;

    if (bucket.hasSolar) {
      const startCol = colCursor;
      groupHeaderRow.push('Solar PV', '', '');
      subHeaderRow.push('Run Hrs', 'Solar (kWh)', 'Saved (৳)');
      hrsCols.push(startCol);
      qtyCols.push(startCol + 1);
      currencyCols.push(startCol + 2);
      colWidths.push(72, 100, 105);

      summedCols.add(startCol);
      summedCols.add(startCol + 1);
      summedCols.add(startCol + 2);
      dayHrsInputCols.push(startCol);

      solarCols = {
        hrsIdx: startCol,
        kwhIdx: startCol + 1,
        savedIdx: startCol + 2,
      };

      merges.push({ startRow: 2, endRow: 3, startCol, endCol: startCol + 3 });
      groupColors.push({ startCol, endCol: startCol + 3, bgHex: '#047857' });
      colCursor += 3;
    }

    // Daily Totals & Audit (6 columns including Audit Flag)
    const summaryStart = colCursor;
    const assetHrsIdx = summaryStart;
    const totalSpendIdx = summaryStart + 1;
    const spendPerHrIdx = summaryStart + 2;
    const auditColIdx = summaryStart + 3;

    groupHeaderRow.push('Daily Summary & Audit', '', '', '', '', '');
    subHeaderRow.push('Asset Hrs', 'Total Spend (৳)', '৳ / Hr', 'Audit Flag', 'Note', 'Entered By');
    hrsCols.push(assetHrsIdx);
    currencyCols.push(totalSpendIdx, spendPerHrIdx);
    colWidths.push(84, 122, 92, 165, 210, 130);
    summedCols.add(assetHrsIdx);
    summedCols.add(totalSpendIdx);
    ratioColPairs.set(spendPerHrIdx, { numCol: totalSpendIdx, denCol: assetHrsIdx });
    merges.push({ startRow: 2, endRow: 3, startCol: summaryStart, endCol: summaryStart + 6 });
    groupColors.push({ startCol: summaryStart, endCol: summaryStart + 6, bgHex: '#0F172A' });
    colCursor += 6;

    const totalCols = colCursor;
    merges.unshift(
      { startRow: 0, endRow: 1, startCol: 0, endCol: totalCols },
      { startRow: 1, endRow: 2, startCol: 0, endCol: totalCols }
    );

    const padRow = (cells: (string | number)[]): (string | number)[] => {
      const out = [...cells];
      while (out.length < totalCols) out.push('');
      return out;
    };

    const sortedDays = Array.from(bucket.byDate.values()).sort((a, b) =>
      a.date.localeCompare(b.date)
    );

    const buildFormulaTotalsRow = (
      label: string,
      daysCount: number,
      subLabel: string,
      targetRow1: number,
      sumSource: { startRow1: number; endRow1: number } | number[],
      auditLabel: string
    ): (string | number)[] => {
      const row: (string | number)[] = [label, `${daysCount}d`, subLabel];
      for (let c = 3; c < totalCols; c++) {
        const colA1 = columnIndexToA1(c);
        if (summedCols.has(c)) {
          if (Array.isArray(sumSource)) {
            row.push(
              sumSource.length > 0
                ? `=SUM(${sumSource.map((sr) => `${colA1}${sr}`).join(',')})`
                : 0
            );
          } else {
            row.push(`=SUM(${colA1}${sumSource.startRow1}:${colA1}${sumSource.endRow1})`);
          }
        } else if (ratioColPairs.has(c)) {
          const pair = ratioColPairs.get(c)!;
          row.push(
            `=IFERROR(${columnIndexToA1(pair.numCol)}${targetRow1}/${columnIndexToA1(
              pair.denCol
            )}${targetRow1},"")`
          );
        } else if (c === auditColIdx) {
          row.push(auditLabel);
        } else {
          row.push('');
        }
      }
      return row;
    };

    const bodyRows: (string | number)[][] = [];
    const subtotalRows: number[] = [];
    const monthSubtotalExcelRows: number[] = [];
    const annualTotalRows: number[] = [];

    let annualDays = 0;
    let annualHrs = 0;
    let annualSpend = 0;
    let annualSteamKg = 0;
    let annualGenKwh = 0;
    let annualSolarKwh = 0;
    let annualSolarSavings = 0;
    let annualFlaggedDays = 0;
    let annualHrsEligible = 0;
    let annualHrsLogged = 0;

    let currentMonth = '';
    let monthDays = 0;
    let monthStartRow1 = 0;
    let monthEndRow1 = 0;
    let monthFlaggedDays = 0;

    const flushMonthSubtotal = () => {
      if (!currentMonth || monthDays === 0) return;
      const rowIdx0 = 4 + bodyRows.length;
      const rowExcel1 = rowIdx0 + 1;
      subtotalRows.push(rowIdx0);
      monthSubtotalExcelRows.push(rowExcel1);
      bodyRows.push(
        buildFormulaTotalsRow(
          `SUBTOTAL · ${formatMonthYearLabel(currentMonth)}`,
          monthDays,
          formatMonthYearLabel(currentMonth),
          rowExcel1,
          { startRow1: monthStartRow1, endRow1: monthEndRow1 },
          monthFlaggedDays > 0 ? `${monthFlaggedDays} flagged` : 'Verified'
        )
      );
      monthDays = 0;
      monthStartRow1 = 0;
      monthEndRow1 = 0;
      monthFlaggedDays = 0;
    };

    for (const day of sortedDays) {
      if (currentMonth && day.monthKey !== currentMonth) {
        flushMonthSubtotal();
      }
      currentMonth = day.monthKey;

      const rowExcel1 = 5 + bodyRows.length; // 4 header rows precede body
      if (monthStartRow1 === 0) monthStartRow1 = rowExcel1;
      monthEndRow1 = rowExcel1;

      const row: (string | number)[] = [
        day.date,
        formatWeekdayShort(day.date),
        formatMonthYearLabel(day.monthKey),
      ];

      let daySpend = 0;
      let dayHours = 0;
      const notes: string[] = [];
      const users = new Set<string>();

      const dayGridBreakdown = parseGridBreakdownList(
        day.generation?.gridProviderBreakdown
      ).filter((r) => r.kwh > 0 || r.cost > 0 || (r.operatingHours ?? 0) > 0);
      const emittedUtilNoteIds = new Set<string>();

      utilBlocks.forEach((blk) => {
        const entry = day.utilities.get(blk.utilId);

        if (blk.gridTariff) {
          let cons = 0;
          let hrs = 0;
          let cost = 0;
          let hasData = false;

          if (dayGridBreakdown.length > 0) {
            for (const gp of dayGridBreakdown) {
              const t: GridTariffPeriod = gp.tariff || 'flat';
              if (t === blk.gridTariff) {
                cons += gp.kwh;
                hrs += Number(gp.operatingHours ?? 0);
                cost += gp.cost;
                hasData = true;
              }
            }
          } else if (blk.gridTariff === 'flat' && entry) {
            cons = entry.consumption;
            hrs = Number(entry.operatingHours ?? 0);
            cost = entry.cost;
            hasData = true;
          }

          if (!hasData) {
            row.push('', '', '', '');
            return;
          }

          const rCons = roundNum(cons, 2);
          const rHrs = roundNum(Math.min(24, hrs), 2);
          const rCost = roundNum(cost, 2);
          const consA1 = `${columnIndexToA1(blk.consIdx)}${rowExcel1}`;
          const hrsA1 = `${columnIndexToA1(blk.hrsIdx)}${rowExcel1}`;
          const rateFormula = `=IF(AND(${hrsA1}>0,${consA1}>0),${consA1}/${hrsA1},"")`;
          row.push(rCons, rHrs > 0 ? rHrs : '', rateFormula, rCost);

          if (rCons > 0) {
            annualHrsEligible += 1;
            if (rHrs > 0 && rHrs <= 24) annualHrsLogged += 1;
          }
          daySpend += rCost;
          dayHours += rHrs;
          if (entry && !emittedUtilNoteIds.has(entry.utilityId)) {
            emittedUtilNoteIds.add(entry.utilityId);
            const utilMeta = utilById.get(blk.utilId);
            if (entry.note.trim()) {
              notes.push(`${utilMeta?.name || entry.utilityName}: ${entry.note.trim()}`);
            }
            if (entry.enteredByName.trim()) users.add(entry.enteredByName.trim());
          }
          return;
        }

        if (!entry) {
          row.push('', '', '', '');
          return;
        }
        const cons = roundNum(entry.consumption, 2);
        const hrs = roundNum(Number(entry.operatingHours ?? 0), 2);
        const cost = roundNum(entry.cost, 2);
        const consA1 = `${columnIndexToA1(blk.consIdx)}${rowExcel1}`;
        const hrsA1 = `${columnIndexToA1(blk.hrsIdx)}${rowExcel1}`;
        const rateFormula = `=IF(AND(${hrsA1}>0,${consA1}>0),${consA1}/${hrsA1},"")`;

        row.push(cons, hrs > 0 ? hrs : '', rateFormula, cost);

        if (entry.consumption > 0) {
          annualHrsEligible += 1;
          if (hrs > 0 && hrs <= 24) annualHrsLogged += 1;
        }
        daySpend += entry.cost;
        dayHours += hrs;
        const utilMeta = utilById.get(blk.utilId);
        if (entry.note.trim()) notes.push(`${utilMeta?.name || entry.utilityName}: ${entry.note.trim()}`);
        if (entry.enteredByName.trim()) users.add(entry.enteredByName.trim());
      });

      const gen = day.generation;
      if (boilerCols) {
        if (gen) {
          const bh = roundNum(Number(gen.boilerOperatingHours ?? 0), 2);
          const sk = roundNum(gen.steamKg, 2);
          const fq = roundNum(gen.boilerFuelQty, 2);
          const fc = roundNum(gen.boilerFuelCost, 2);
          const bhA1 = `${columnIndexToA1(boilerCols.hrsIdx)}${rowExcel1}`;
          const skA1 = `${columnIndexToA1(boilerCols.steamIdx)}${rowExcel1}`;
          row.push(
            bh > 0 ? bh : '',
            sk || '',
            `=IF(AND(${bhA1}>0,${skA1}>0),${skA1}/${bhA1},"")`,
            fq || '',
            fc || ''
          );
          if (gen.steamKg > 0) {
            annualHrsEligible += 1;
            if (bh > 0 && bh <= 24) annualHrsLogged += 1;
          }
          annualSteamKg += gen.steamKg;
          daySpend += gen.boilerFuelCost;
          dayHours += bh;
        } else {
          row.push('', '', '', '', '');
        }
      }

      if (genCols) {
        if (gen) {
          const gh = roundNum(Number(gen.generatorOperatingHours ?? 0), 2);
          const gk = roundNum(gen.generatorKwh, 2);
          const fq = roundNum(gen.generatorFuelQty, 2);
          const fc = roundNum(gen.generatorFuelCost, 2);
          const ghA1 = `${columnIndexToA1(genCols.hrsIdx)}${rowExcel1}`;
          const gkA1 = `${columnIndexToA1(genCols.kwhIdx)}${rowExcel1}`;
          row.push(
            gh > 0 ? gh : '',
            gk || '',
            `=IF(AND(${ghA1}>0,${gkA1}>0),${gkA1}/${ghA1},"")`,
            fq || '',
            fc || ''
          );
          if (gen.generatorKwh > 0) {
            annualHrsEligible += 1;
            if (gh > 0 && gh <= 24) annualHrsLogged += 1;
          }
          annualGenKwh += gen.generatorKwh;
          daySpend += gen.generatorFuelCost;
          dayHours += gh;
        } else {
          row.push('', '', '', '', '');
        }
      }

      if (solarCols) {
        if (gen) {
          const sh = roundNum(Number(gen.solarOperatingHours ?? 0), 2);
          const skwh = roundNum(gen.solarKwh, 2);
          const ssav = roundNum(gen.solarSavings, 2);
          row.push(sh > 0 ? sh : '', skwh || '', ssav || '');
          annualSolarKwh += gen.solarKwh;
          annualSolarSavings += gen.solarSavings;
          dayHours += sh;
        } else {
          row.push('', '', '');
        }
      }

      if (gen) {
        if (gen.note.trim()) notes.push(`Plant: ${gen.note.trim()}`);
        if (gen.enteredByName.trim()) users.add(gen.enteredByName.trim());
      }

      const hrsRefs = dayHrsInputCols.map((c) => `${columnIndexToA1(c)}${rowExcel1}`);
      const costRefs = dayCostInputCols.map((c) => `${columnIndexToA1(c)}${rowExcel1}`);
      const assetHrsA1 = `${columnIndexToA1(assetHrsIdx)}${rowExcel1}`;
      const spendA1 = `${columnIndexToA1(totalSpendIdx)}${rowExcel1}`;

      const assetHrsFormula =
        hrsRefs.length > 0 ? `=IF(SUM(${hrsRefs.join(',')})>0,SUM(${hrsRefs.join(',')}),"")` : '';
      const spendFormula = costRefs.length > 0 ? `=SUM(${costRefs.join(',')})` : 0;
      const spendPerHrFormula = `=IF(AND(${assetHrsA1}>0,${spendA1}>0),${spendA1}/${assetHrsA1},"")`;

      const flagLabel = issueLookup.get(`${bucket.company}|||${day.date}`) || 'Verified';
      if (flagLabel !== 'Verified') {
        monthFlaggedDays += 1;
        annualFlaggedDays += 1;
      }

      row.push(
        assetHrsFormula,
        spendFormula,
        spendPerHrFormula,
        flagLabel,
        escapeSheetTextCell(notes.join(' | ').slice(0, 300)),
        escapeSheetTextCell(Array.from(users).join(', '))
      );

      monthDays += 1;
      annualDays += 1;
      annualHrs += dayHours;
      annualSpend += daySpend;

      bodyRows.push(row);
    }

    flushMonthSubtotal();

    let annualRow1 = 0;
    if (annualDays > 0) {
      const annualIdx0 = 4 + bodyRows.length;
      annualRow1 = annualIdx0 + 1;
      annualTotalRows.push(annualIdx0);
      bodyRows.push(
        buildFormulaTotalsRow(
          `ANNUAL TOTAL · ${bucket.year}`,
          annualDays,
          bucket.year,
          annualRow1,
          monthSubtotalExcelRows,
          annualFlaggedDays > 0 ? `${annualFlaggedDays} flagged` : 'Verified'
        )
      );
    }

    const blendedPerHr = annualHrs > 0 ? roundNum(annualSpend / annualHrs, 2) : 0;
    const hrsCompletenessRatio =
      annualHrsEligible > 0 ? Math.min(1, annualHrsLogged / annualHrsEligible) : 1;

    const bannerRow = padRow([
      `${bucket.company} — Annual Utility, Operating Hours & Plant Energy Report (${bucket.year})`,
    ]);
    const subtitleRow = padRow([
      `Active Days: ${annualDays}   |   Total Spend: ৳${roundNum(annualSpend, 2).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}   |   Total Asset Hrs: ${roundNum(annualHrs, 1)} hrs (${Math.round(hrsCompletenessRatio * 100)}% logged)   |   Blended Rate: ৳${blendedPerHr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/hr   |   Audit Alerts: ${annualFlaggedDays}   |   Synced: ${generatedStamp}`,
    ]);

    const allRows = normalizeRowsMatrix([
      bannerRow,
      subtitleRow,
      padRow(groupHeaderRow),
      padRow(subHeaderRow),
      ...bodyRows.map(padRow),
    ]);

    factoryTabs.push({
      tabName: bucket.tabName,
      kind: 'factoryYear',
      tabColorHex: '#0F766E',
      rows: allRows,
      freezeRows: 4,
      freezeCols: 2,
      headerRowIndex: 3,
      groupHeaderRowIndex: 2,
      merges,
      groupColors,
      subtotalRows,
      annualTotalRows,
      intCols,
      qtyCols,
      hrsCols,
      currencyCols,
      centerCols: [0, 1, 2, auditColIdx],
      wrapCols: [auditColIdx + 1],
      auditColIndex: auditColIdx,
      colWidths,
    });

    if (annualDays > 0) {
      summaryRowsData.push({
        year: bucket.year,
        company: bucket.company,
        tabName: bucket.tabName,
        activeDays: annualDays,
        totalHours: roundNum(annualHrs, 2),
        hrsCompletenessRatio: roundNum(hrsCompletenessRatio, 4),
        totalSpend: roundNum(annualSpend, 2),
        steamKg: roundNum(annualSteamKg, 2),
        genAndSolarKwh: roundNum(annualGenKwh + annualSolarKwh, 2),
        solarSaved: roundNum(annualSolarSavings, 2),
        flaggedDays: annualFlaggedDays,
        auditSummary:
          annualFlaggedDays > 0 ? `${annualFlaggedDays} flagged` : 'Verified',
        annualRow1,
        hrsColA1: columnIndexToA1(assetHrsIdx),
        spendColA1: columnIndexToA1(totalSpendIdx),
        steamColA1: boilerCols ? columnIndexToA1(boilerCols.steamIdx) : null,
        genKwhColA1: genCols ? columnIndexToA1(genCols.kwhIdx) : null,
        solarKwhColA1: solarCols ? columnIndexToA1(solarCols.kwhIdx) : null,
        solarSavedColA1: solarCols ? columnIndexToA1(solarCols.savedIdx) : null,
      });
    }
  }

  // Build Executive_Summary Tab (live cross-tab formulas referencing each Factory - YYYY tab)
  const summaryRows: (string | number)[][] = [];
  const grandTotal = summaryRowsData.reduce(
    (acc, r) => ({
      activeDays: acc.activeDays + r.activeDays,
      totalHours: acc.totalHours + r.totalHours,
      totalSpend: acc.totalSpend + r.totalSpend,
      flaggedDays: acc.flaggedDays + r.flaggedDays,
    }),
    {
      activeDays: 0,
      totalHours: 0,
      totalSpend: 0,
      flaggedDays: 0,
    }
  );

  const summaryBanner = [
    'Utility Hub — Executive Factory & Annual Performance Summary',
    ...Array(EXECUTIVE_SUMMARY_HEADER_ROW.length - 1).fill(''),
  ];
  const summarySubtitle = [
    `Factories & Annual Tabs: ${summaryRowsData.length}   |   Consolidated Spend: ৳${roundNum(grandTotal.totalSpend, 2).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}   |   Total Asset Hrs: ${roundNum(grandTotal.totalHours, 1)} hrs   |   Flagged Days: ${grandTotal.flaggedDays}   |   Synced: ${generatedStamp}`,
    ...Array(EXECUTIVE_SUMMARY_HEADER_ROW.length - 1).fill(''),
  ];

  summaryRows.push(summaryBanner, summarySubtitle, EXECUTIVE_SUMMARY_HEADER_ROW);

  summaryRowsData.forEach((r, idx) => {
    const rowExcel1 = 4 + idx; // Banner=1, Subtitle=2, Header=3, Data=4..
    const tabPrefix = `'${r.tabName.replace(/'/g, "''")}'!`;
    const kwhParts: string[] = [];
    if (r.genKwhColA1) kwhParts.push(`${tabPrefix}${r.genKwhColA1}${r.annualRow1}`);
    if (r.solarKwhColA1) kwhParts.push(`${tabPrefix}${r.solarKwhColA1}${r.annualRow1}`);

    summaryRows.push([
      r.year,
      r.company,
      r.tabName,
      r.activeDays,
      `=${tabPrefix}${r.hrsColA1}${r.annualRow1}`,
      r.hrsCompletenessRatio,
      `=${tabPrefix}${r.spendColA1}${r.annualRow1}`,
      `=IFERROR(G${rowExcel1}/D${rowExcel1},0)`,
      `=IFERROR(G${rowExcel1}/E${rowExcel1},0)`,
      r.steamColA1 ? `=${tabPrefix}${r.steamColA1}${r.annualRow1}` : 0,
      kwhParts.length > 0 ? `=${kwhParts.join('+')}` : 0,
      r.solarSavedColA1 ? `=${tabPrefix}${r.solarSavedColA1}${r.annualRow1}` : 0,
      r.auditSummary,
    ]);
  });

  const summaryAnnualRows: number[] = [];
  if (summaryRowsData.length > 0) {
    const firstSumRow1 = 4;
    const lastSumRow1 = 3 + summaryRowsData.length;
    const gtRow1 = summaryRows.length + 1;
    summaryAnnualRows.push(summaryRows.length);
    summaryRows.push([
      'ALL',
      'Group Grand Total',
      `${summaryRowsData.length} tabs`,
      `=SUM(D${firstSumRow1}:D${lastSumRow1})`,
      `=SUM(E${firstSumRow1}:E${lastSumRow1})`,
      `=IFERROR(AVERAGE(F${firstSumRow1}:F${lastSumRow1}),1)`,
      `=SUM(G${firstSumRow1}:G${lastSumRow1})`,
      `=IFERROR(G${gtRow1}/D${gtRow1},0)`,
      `=IFERROR(G${gtRow1}/E${gtRow1},0)`,
      `=SUM(J${firstSumRow1}:J${lastSumRow1})`,
      `=SUM(K${firstSumRow1}:K${lastSumRow1})`,
      `=SUM(L${firstSumRow1}:L${lastSumRow1})`,
      grandTotal.flaggedDays > 0 ? `${grandTotal.flaggedDays} flagged` : 'All Verified',
    ]);
  }

  const executiveSummaryTab: SheetTabPayload = {
    tabName: SUMMARY_TAB_NAME,
    kind: 'summary',
    tabColorHex: '#0F172A',
    rows: summaryRows,
    freezeRows: 3,
    freezeCols: 2,
    headerRowIndex: 2,
    merges: [
      { startRow: 0, endRow: 1, startCol: 0, endCol: EXECUTIVE_SUMMARY_HEADER_ROW.length },
      { startRow: 1, endRow: 2, startCol: 0, endCol: EXECUTIVE_SUMMARY_HEADER_ROW.length },
    ],
    groupColors: [],
    subtotalRows: [],
    annualTotalRows: summaryAnnualRows,
    intCols: [3],
    hrsCols: [4],
    pctCols: [5],
    currencyCols: [6, 7, 8, 11],
    qtyCols: [9, 10],
    centerCols: [0, 12],
    auditColIndex: 12,
    basicFilterRange:
      summaryRowsData.length > 0
        ? {
            startRow: 2,
            endRow: 3 + summaryRowsData.length,
            startCol: 0,
            endCol: EXECUTIVE_SUMMARY_HEADER_ROW.length,
          }
        : undefined,
    colWidths: [70, 175, 195, 92, 108, 102, 138, 138, 138, 125, 128, 125, 135],
  };

  const masterBackupTab = buildMasterBackupPayload(
    dedupedEntries,
    utilities,
    genEntries,
    options?.companies || []
  );

  const tabs: SheetTabPayload[] = [
    {
      ...executiveSummaryTab,
      rows: normalizeRowsMatrix(executiveSummaryTab.rows),
    },
    ...factoryTabs,
    masterBackupTab,
  ];

  return {
    tabs,
    totalRows: dedupedEntries.length + genEntries.length,
  };
}

const appsScriptVersionCache = new Map<string, number>();

export interface AppsScriptPingResult {
  version: number;
  spreadsheetId: string;
  spreadsheetUrl: string;
  spreadsheetTitle: string;
  tabsCount: number;
  sheetNames: string[];
}

export async function pingAppsScriptWebhook(
  webhookUrl: string,
  spreadsheetId?: string
): Promise<AppsScriptPingResult> {
  const trimmed = webhookUrl.trim();
  if (!isValidAppsScriptUrl(trimmed)) {
    throw new Error(
      'Invalid Google Apps Script Web App URL. It must end with /exec.'
    );
  }

  const params = new URLSearchParams({ mode: 'ping' });
  if (spreadsheetId && spreadsheetId !== 'apps-script' && spreadsheetId.length >= 10) {
    params.set('spreadsheetId', spreadsheetId);
  }

  const res = await fetch(`${trimmed}?${params.toString()}`, { method: 'GET' });
  const payload = await parseAppsScriptJsonResponse<{
    ok?: boolean;
    version?: number;
    spreadsheetId?: string;
    spreadsheetUrl?: string;
    spreadsheetTitle?: string;
    tabsCount?: number;
    sheetNames?: string[];
    error?: string;
  }>(res, 'connection test');

  const ver = Number(payload.version ?? 0);
  if (ver > 0) {
    appsScriptVersionCache.set(trimmed, ver);
  }

  return {
    version: ver,
    spreadsheetId: String(payload.spreadsheetId || ''),
    spreadsheetUrl: String(payload.spreadsheetUrl || ''),
    spreadsheetTitle: String(payload.spreadsheetTitle || ''),
    tabsCount: Number(payload.tabsCount ?? (Array.isArray(payload.sheetNames) ? payload.sheetNames.length : 0)),
    sheetNames: Array.isArray(payload.sheetNames) ? payload.sheetNames.map(String) : [],
  };
}

function mergeMasterBackupRowsPreservingOtherCompanies(
  masterTab: SheetTabPayload,
  existingMasterRows: string[][],
  scopedLowerSet: Set<string>
): SheetTabPayload {
  if (!existingMasterRows || existingMasterRows.length <= 1) return masterTab;
  const header = masterTab.rows[0] || MASTER_BACKUP_HEADER_ROW;
  const numCols = header.length;
  const keptRows: (string | number)[][] = [];

  for (let r = 1; r < existingMasterRows.length; r++) {
    const raw = existingMasterRows[r];
    if (!raw || raw.length < 4) continue;
    const comp = String(raw[3] || '').trim().toLowerCase();
    if (!comp || scopedLowerSet.has(comp)) continue;

    const cons = roundNum(parseNumberString(raw[5] || '') ?? 0, 2);
    const hrs = roundNum(parseNumberString(raw[7] || '') ?? 0, 2);
    const unitRate = roundNum(parseNumberString(raw[9] || '') ?? 0, 4);
    const cost = roundNum(parseNumberString(raw[10] || '') ?? 0, 2);
    const fallbackRate = cons > 0 && cost > 0 ? roundNum(cost / cons, 4) : unitRate;

    const rowOut: (string | number)[] = [
      String(raw[0] || '').trim(),
      String(raw[1] || '').trim(),
      normalizeImportedDate(String(raw[2] || '')) || String(raw[2] || '').trim(),
      String(raw[3] || '').trim(),
      String(raw[4] || '').trim(),
      cons,
      String(raw[6] || '').trim(),
      hrs,
      fallbackRate,
      fallbackRate,
      cost,
      escapeSheetTextCell(String(raw[11] || '')),
      escapeSheetTextCell(String(raw[12] || '')),
      String(raw[13] || '').trim(),
    ];
    while (rowOut.length < numCols) rowOut.push('');
    keptRows.push(rowOut.slice(0, numCols));
  }

  if (keptRows.length === 0) return masterTab;

  const mergedData = [...keptRows, ...masterTab.rows.slice(1)];
  mergedData.sort((a, b) => {
    const dateCmp = String(b[2] || '').localeCompare(String(a[2] || ''));
    if (dateCmp !== 0) return dateCmp;
    const compCmp = String(a[3] || '').localeCompare(String(b[3] || ''));
    if (compCmp !== 0) return compCmp;
    return String(a[4] || '').localeCompare(String(b[4] || ''));
  });

  const reindexed = mergedData.map((row, idx) => {
    const r1 = idx + 2;
    const copy = [...row];
    let fb = 0;
    const rawJ = String(copy[9] ?? '');
    if (rawJ.startsWith('=')) {
      const m = rawJ.match(/,([^,)]+)\)$/);
      if (m && Number.isFinite(Number(m[1]))) fb = Number(m[1]);
    } else if (Number.isFinite(Number(copy[9]))) {
      fb = Number(copy[9]);
    }
    copy[8] = `=IF(AND(H${r1}>0,F${r1}>0),F${r1}/H${r1},0)`;
    copy[9] = `=IF(F${r1}>0,K${r1}/F${r1},${fb})`;
    return copy;
  });

  const rows = normalizeRowsMatrix([header, ...reindexed]);
  return {
    ...masterTab,
    rows,
    basicFilterRange:
      rows.length > 1
        ? {
            startRow: 0,
            endRow: rows.length,
            startCol: 0,
            endCol: numCols,
          }
        : undefined,
  };
}

export async function syncViaAppsScriptWebhook(
  webhookUrl: string,
  _sheetName: string,
  entries: UtilityEntry[],
  utilities: UtilityItem[],
  options?: {
    generationEntries?: GenerationEntry[];
    companies?: CompanyItem[];
    ensureTabKeys?: Array<{ company: string; monthKey: string }>;
    pruneStaleTabs?: boolean;
    spreadsheetId?: string;
    scopedCompanies?: string[];
    existingMasterRows?: string[][];
  }
): Promise<number> {
  const trimmed = webhookUrl.trim();
  if (!isValidAppsScriptUrl(trimmed)) {
    throw new Error(
      'Invalid Google Apps Script Web App URL. It must end with /exec.'
    );
  }

  const scopedCompanies = Array.from(
    new Set((options?.scopedCompanies || []).map((c) => c.trim()).filter(Boolean))
  );
  const isScoped = scopedCompanies.length > 0;
  const scopedLowerSet = new Set(scopedCompanies.map((c) => c.toLowerCase()));

  const built = buildFactoryYearReportSheetsPayload(
    entries,
    utilities,
    {
      generationEntries: options?.generationEntries,
      companies: options?.companies,
      ensureTabKeys: options?.ensureTabKeys,
    }
  );

  let tabsToSend = built.tabs;
  const totalRows = built.totalRows;

  const validSheetId =
    options?.spreadsheetId &&
    options.spreadsheetId !== 'apps-script' &&
    options.spreadsheetId.length >= 10
      ? options.spreadsheetId
      : undefined;

  if (isScoped) {
    let scriptVersion = appsScriptVersionCache.get(trimmed) ?? 0;
    if (scriptVersion === 0) {
      try {
        const ping = await pingAppsScriptWebhook(trimmed, validSheetId);
        scriptVersion = ping.version;
      } catch {
        scriptVersion = 0;
      }
    }

    // Legacy v7 or older scripts overwrite any tab included in data.sheets without merging.
    // Protect other factories by merging Master_Backup client-side and omitting cross-factory Executive_Summary on legacy scripts.
    if (scriptVersion < 8) {
      let existingMaster = options?.existingMasterRows || [];
      if (existingMaster.length === 0) {
        try {
          const masterFetch = await fetchRowsFromAppsScriptWebhook(
            trimmed,
            MASTER_BACKUP_TAB_NAME,
            validSheetId
          );
          existingMaster = masterFetch.rows;
        } catch {
          existingMaster = [];
        }
      }

      tabsToSend = built.tabs
        .filter((t) => {
          if (t.kind === 'summary') return false;
          if (t.kind === 'masterBackup') {
            return (
              existingMaster.length > 0 ||
              entries.some((e) => scopedLowerSet.has(e.company.trim().toLowerCase()))
            );
          }
          return true;
        })
        .map((t) =>
          t.kind === 'masterBackup' && existingMaster.length > 0
            ? mergeMasterBackupRowsPreservingOtherCompanies(
                t,
                existingMaster,
                scopedLowerSet
              )
            : t
        );
    }
  }

  const res = await fetch(trimmed, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify({
      ...(validSheetId ? { spreadsheetId: validSheetId } : {}),
      sheets: tabsToSend,
      totalRows,
      masterTabName: MASTER_BACKUP_TAB_NAME,
      summaryTabName: SUMMARY_TAB_NAME,
      pruneStaleTabs: isScoped ? false : Boolean(options?.pruneStaleTabs),
      ...(isScoped ? { scopedCompanies } : {}),
    }),
  });

  const payload = await parseAppsScriptJsonResponse<{
    ok?: boolean;
    version?: number;
    count?: number;
    error?: string;
  }>(res, 'sync');

  if (typeof payload.version === 'number' && payload.version > 0) {
    appsScriptVersionCache.set(trimmed, payload.version);
  }

  if (payload.ok !== true) {
    throw new Error(payload.error || 'Apps Script sync did not confirm completion.');
  }

  return totalRows;
}



export async function fetchRowsFromAppsScriptWebhook(
  webhookUrl: string,
  tabName?: string,
  spreadsheetId?: string
): Promise<{ sheetName: string; rows: string[][] }> {
  const trimmed = webhookUrl.trim();
  if (!isValidAppsScriptUrl(trimmed)) {
    throw new Error(
      'Invalid Google Apps Script Web App URL. It must end with /exec.'
    );
  }

  const params = new URLSearchParams();
  if (tabName) params.set('tab', tabName);
  if (spreadsheetId && spreadsheetId !== 'apps-script' && spreadsheetId.length >= 10) {
    params.set('spreadsheetId', spreadsheetId);
  }
  const qs = params.toString();
  const url = qs ? `${trimmed}?${qs}` : trimmed;

  const res = await fetch(url, { method: 'GET' });
  const payload = await parseAppsScriptJsonResponse<{
    ok?: boolean;
    sheetName?: string;
    rows?: string[][];
    error?: string;
  }>(res, 'read');

  if (!Array.isArray(payload.rows)) {
    throw new Error(
      'Apps Script did not return sheet rows. Update your Apps Script with the latest v8 code (including doGet) and deploy a New version.'
    );
  }

  return {
    sheetName: String(payload.sheetName || tabName || MASTER_BACKUP_TAB_NAME),
    rows: payload.rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '')) : [])),
  };
}



const isValidCalendarDate = (y: number, m: number, d: number): boolean => {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
};

export function normalizeImportedDate(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const slashMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (slashMatch) {
    const first = Number(slashMatch[1]);
    const second = Number(slashMatch[2]);
    const y = Number(slashMatch[3]);
    if (y >= 2000 && y <= 2100) {
      let m = first;
      let d = second;
      if (first > 12 && second <= 12) {
        d = first;
        m = second;
      }
      if (isValidCalendarDate(y, m, d)) {
        return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      }
    }
  }

  const textMonthIdx = (tok: string) =>
    MONTH_SHORT_NAMES.findIndex((m) => tok.toLowerCase().startsWith(m.toLowerCase()));

  const dmyText = trimmed.match(/^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s,-]+(\d{4})$/);
  if (dmyText) {
    const d = Number(dmyText[1]);
    const m = textMonthIdx(dmyText[2]) + 1;
    const y = Number(dmyText[3]);
    if (isValidCalendarDate(y, m, d)) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const mdyText = trimmed.match(/^([A-Za-z]{3,9})[\s-]+(\d{1,2})[\s,-]+(\d{4})$/);
  if (mdyText) {
    const m = textMonthIdx(mdyText[1]) + 1;
    const d = Number(mdyText[2]);
    const y = Number(mdyText[3]);
    if (isValidCalendarDate(y, m, d)) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  return null;
}

export function parseNumberString(raw: string): number | null {
  const cleaned = String(raw || '')
    .replace(/BDT|৳|,|\s+/gi, '')
    .trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

export interface ImportedSheetRow {
  entryId: string;
  date: string;
  company: string;
  utilityId: string;
  utilityName: string;
  unit: string;
  consumption: number;
  operatingHours: number;
  cost: number;
  unitCost?: number;
  note: string;
  enteredByName: string;
}

export interface ImportedGridTariffRow {
  date: string;
  company: string;
  provider: string;
  tariff: GridTariffPeriod;
  kwh: number;
  operatingHours: number;
  cost: number;
  unitCost?: number;
  note: string;
  enteredByName: string;
}

function resolveUtilityOrSplitGridLabel(
  rawLabel: string,
  existingUtilities: UtilityItem[],
  utilityByLower: Map<string, UtilityItem>
): {
  util: UtilityItem;
  gridTariff?: GridTariffPeriod;
  gridProvider?: string;
} | null {
  const clean = rawLabel.trim();
  const lower = clean.toLowerCase();

  const direct = utilityByLower.get(lower);
  if (direct) return { util: direct };

  const elecUtil =
    existingUtilities.find((u) => isElectricityUtilityItem(u)) ||
    utilityByLower.get('electricity');

  let gridTariff: GridTariffPeriod | undefined;
  let stripped = clean;

  if (/\(off-?peak\)\s*$/i.test(stripped) || /\boff-?peak\b/i.test(stripped)) {
    gridTariff = 'offPeak';
    stripped = stripped.replace(/\s*\(off-?peak\)\s*$/i, '').trim();
  } else if (/\(peak\)\s*$/i.test(stripped) || /\bpeak\b/i.test(stripped)) {
    gridTariff = 'peak';
    stripped = stripped.replace(/\s*\(peak\)\s*$/i, '').trim();
  } else if (/\(flat\)\s*$/i.test(stripped)) {
    gridTariff = 'flat';
    stripped = stripped.replace(/\s*\(flat\)\s*$/i, '').trim();
  }

  let gridProvider: string | undefined;
  const dashSplit = stripped.split(/\s*[—–-]\s*/);
  if (dashSplit.length >= 2) {
    const basePart = dashSplit[0].trim().toLowerCase();
    const tailPart = dashSplit.slice(1).join(' - ').trim();
    if (
      elecUtil &&
      (basePart === elecUtil.name.trim().toLowerCase() ||
        basePart === 'electricity' ||
        basePart === 'grid electricity')
    ) {
      gridProvider = tailPart || 'Grid';
      return {
        util: elecUtil,
        gridTariff: gridTariff || 'flat',
        gridProvider,
      };
    }
  }

  if (gridTariff && elecUtil) {
    const baseLower = stripped.toLowerCase();
    if (
      baseLower === elecUtil.name.trim().toLowerCase() ||
      baseLower === 'electricity' ||
      baseLower === 'grid' ||
      baseLower === 'grid electricity' ||
      baseLower.startsWith('grid ')
    ) {
      return {
        util: elecUtil,
        gridTariff,
        gridProvider: gridProvider || 'Grid',
      };
    }
  }

  return null;
}

export function parseImportedSheetRows(
  rawRows: string[][],
  existingCompanies: CompanyItem[],
  existingUtilities: UtilityItem[]
): {
  items: ImportedSheetRow[];
  gridSlices: ImportedGridTariffRow[];
  newCompanies: string[];
  skipped: number;
} {
  if (!rawRows || rawRows.length === 0) {
    return { items: [], gridSlices: [], newCompanies: [], skipped: 0 };
  }

  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(rawRows.length, 6); i++) {
    const normalized = rawRows[i].map((c) => String(c || '').trim().toLowerCase());
    const hasDate = normalized.some((c) => c === 'date');
    const hasCompany = normalized.some((c) => c === 'factory' || c === 'company');
    const hasUtility = normalized.some((c) => c === 'utility' || c === 'utility name');
    if (hasDate && hasCompany && hasUtility) {
      headerRowIdx = i;
      break;
    }
  }

  if (headerRowIdx === -1) {
    throw new Error(
      'Could not find Master_Backup columns (Date, Factory, Utility) in the selected Google Sheet.'
    );
  }

  const headers = rawRows[headerRowIdx].map((c) =>
    String(c || '').trim().toLowerCase()
  );

  const findCol = (candidates: string[], excludeSubstr?: string) =>
    headers.findIndex((h) => {
      if (excludeSubstr && h.includes(excludeSubstr)) return false;
      return candidates.some((cand) => h === cand || h.startsWith(cand));
    });

  const dateIdx = findCol(['date']);
  const companyIdx = findCol(['factory', 'company']);
  const utilityIdx = findCol(['utility name', 'utility']);
  const consumptionIdx = findCol(['consumption']);
  const hoursIdx = findCol(['operating hours', 'run hrs', 'hours']);
  const unitIdx = findCol(['unit'], 'cost');
  const costIdx = findCol(['total cost', 'cost (bdt)', 'cost'], 'unit cost');
  const unitCostIdx = findCol(['unit cost']);
  const noteIdx = findCol(['note']);
  const enteredByIdx = findCol(['entered by']);
  const entryIdIdx = findCol(['entry id', 'id']);

  const companyByLower = new Map<string, string>();
  for (const c of existingCompanies) {
    companyByLower.set(c.name.trim().toLowerCase(), c.name);
  }

  const utilityByLower = new Map<string, UtilityItem>();
  for (const u of existingUtilities) {
    utilityByLower.set(u.name.trim().toLowerCase(), u);
    utilityByLower.set(u.id.trim().toLowerCase(), u);
  }

  const items: ImportedSheetRow[] = [];
  const gridSlices: ImportedGridTariffRow[] = [];
  const mergedSplitElecMap = new Map<string, ImportedSheetRow>();
  const newCompanySet = new Set<string>();
  let skipped = 0;

  for (let r = headerRowIdx + 1; r < rawRows.length; r++) {
    const row = rawRows[r];
    if (!row || row.every((c) => !String(c || '').trim())) continue;

    const rawDate = String(row[dateIdx] || '').trim();
    const lowerDate = rawDate.toLowerCase();
    if (
      lowerDate === 'monthly total' ||
      lowerDate.startsWith('subtotal') ||
      lowerDate.startsWith('annual total')
    ) {
      continue;
    }

    const normalizedDate = normalizeImportedDate(rawDate);
    const rawCompany = String(row[companyIdx] || '').trim();
    const rawUtility = String(row[utilityIdx] || '').trim();

    if (!normalizedDate || !rawCompany || !rawUtility) {
      skipped += 1;
      continue;
    }

    const resolvedUtil = resolveUtilityOrSplitGridLabel(
      rawUtility,
      existingUtilities,
      utilityByLower
    );
    if (!resolvedUtil) {
      skipped += 1;
      continue;
    }
    const utilMeta = resolvedUtil.util;

    const canonicalCompany =
      companyByLower.get(rawCompany.toLowerCase()) || rawCompany.slice(0, 100);
    if (!companyByLower.has(canonicalCompany.toLowerCase())) {
      companyByLower.set(canonicalCompany.toLowerCase(), canonicalCompany);
      newCompanySet.add(canonicalCompany);
    }

    const consumption =
      consumptionIdx >= 0 ? parseNumberString(row[consumptionIdx] || '') ?? 0 : 0;
    const rawHours =
      hoursIdx >= 0 ? parseNumberString(row[hoursIdx] || '') ?? 0 : 0;
    const operatingHours = Math.min(24, Math.max(0, rawHours));
    let cost = costIdx >= 0 ? parseNumberString(row[costIdx] || '') : null;
    const unitCost =
      unitCostIdx >= 0 ? parseNumberString(row[unitCostIdx] || '') : null;

    if (cost === null) {
      if (unitCost !== null && consumption > 0) {
        cost = Number((consumption * unitCost).toFixed(2));
      } else {
        cost = 0;
      }
    }

    const rawUnit = unitIdx >= 0 ? String(row[unitIdx] || '').trim() : '';
    const note = noteIdx >= 0 ? String(row[noteIdx] || '').trim().slice(0, 300) : '';
    const enteredByName =
      enteredByIdx >= 0 ? String(row[enteredByIdx] || '').trim().slice(0, 100) : '';
    const rawEntryId =
      entryIdIdx >= 0 ? String(row[entryIdIdx] || '').trim() : '';
    const baseEntryId = rawEntryId.replace(/__grid_.*$/, '');

    const resolvedRowUnitCost =
      unitCost !== null
        ? roundNum(unitCost, 4)
        : consumption > 0
        ? roundNum(cost / consumption, 4)
        : undefined;

    if (resolvedUtil.gridTariff) {
      const sliceProvider = resolvedUtil.gridProvider || 'Grid';
      gridSlices.push({
        date: normalizedDate,
        company: canonicalCompany,
        provider: sliceProvider,
        tariff: resolvedUtil.gridTariff,
        kwh: roundNum(consumption, 2),
        operatingHours,
        cost: roundNum(cost, 2),
        ...(resolvedRowUnitCost !== undefined ? { unitCost: resolvedRowUnitCost } : {}),
        note,
        enteredByName,
      });

      const aggKey = makeUtilityCompositeKey(normalizedDate, canonicalCompany, utilMeta.id);
      const prev = mergedSplitElecMap.get(aggKey);
      if (prev) {
        prev.consumption = roundNum(prev.consumption + consumption, 2);
        prev.operatingHours = Math.min(24, roundNum(prev.operatingHours + operatingHours, 2));
        prev.cost = roundNum(prev.cost + cost, 2);
        prev.unitCost =
          prev.consumption > 0
            ? roundNum(prev.cost / prev.consumption, 4)
            : prev.unitCost ?? resolvedRowUnitCost;
        if (!prev.note && note) prev.note = note;
        if (!prev.enteredByName && enteredByName) prev.enteredByName = enteredByName;
        if (!prev.entryId && baseEntryId) prev.entryId = baseEntryId;
      } else {
        mergedSplitElecMap.set(aggKey, {
          entryId: baseEntryId,
          date: normalizedDate,
          company: canonicalCompany,
          utilityId: utilMeta.id,
          utilityName: utilMeta.name,
          unit: rawUnit || utilMeta.unit,
          consumption: roundNum(consumption, 2),
          operatingHours,
          cost: roundNum(cost, 2),
          ...(resolvedRowUnitCost !== undefined ? { unitCost: resolvedRowUnitCost } : {}),
          note,
          enteredByName,
        });
      }
      continue;
    }

    items.push({
      entryId: rawEntryId,
      date: normalizedDate,
      company: canonicalCompany,
      utilityId: utilMeta.id,
      utilityName: utilMeta.name,
      unit: rawUnit || utilMeta.unit,
      consumption,
      operatingHours,
      cost,
      ...(resolvedRowUnitCost !== undefined ? { unitCost: resolvedRowUnitCost } : {}),
      note,
      enteredByName,
    });
  }

  for (const agg of mergedSplitElecMap.values()) {
    items.push(agg);
  }

  return {
    items,
    gridSlices,
    newCompanies: Array.from(newCompanySet),
    skipped,
  };
}

export interface WorkbookTabSnapshot {
  tabName: string;
  rows: string[][];
}

export interface WorkbookReadResult {
  tabs: WorkbookTabSnapshot[];
  masterRows: string[][];
  factoryTabs: WorkbookTabSnapshot[];
}

export interface ImportedGenerationRow {
  date: string;
  company: string;
  boilerOperatingHours: number;
  steamKg: number;
  boilerFuelQty: number;
  boilerFuelCost: number;
  generatorOperatingHours: number;
  generatorKwh: number;
  generatorFuelQty: number;
  generatorFuelCost: number;
  solarOperatingHours: number;
  solarKwh: number;
  solarSavings: number;
  gridProviderBreakdown?: string;
  hasBoilerData: boolean;
  hasGeneratorData: boolean;
  hasSolarData: boolean;
  hasGridData?: boolean;
  note: string;
  enteredByName: string;
}

export interface RecordHashSnapshot {
  overallHash: string;
}

export interface ReconciledUtilityOp {
  mode: 'create' | 'update';
  targetId?: string;
  existingEnteredBy?: string;
  source: 'master' | 'factoryYear';
  item: ImportedSheetRow;
}

export interface ReconciledGenerationOp {
  mode: 'create' | 'update';
  targetId?: string;
  existingEnteredBy?: string;
  existingEntry?: GenerationEntry;
  item: ImportedGenerationRow;
}

export interface ReconciliationPlan {
  utilityOps: ReconciledUtilityOp[];
  generationOps: ReconciledGenerationOp[];
  newCompanies: string[];
  skipped: number;
}

function normDec(val: number | undefined | null): number {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100) / 100;
}

function normHours(val: number | undefined | null): number {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(24, Math.round(num * 100) / 100);
}

function stableHashString(input: string): string {
  // Fast deterministic 64-bit-like dual FNV-1a hex digest (16 chars)
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i * 31) & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function makeUtilityCompositeKey(
  date: string,
  company: string,
  utilityId: string
): string {
  return `${date.trim()}__${company.trim().toLowerCase()}__${utilityId.trim().toLowerCase()}`;
}

export function makeGenerationCompositeKey(date: string, company: string): string {
  return `${date.trim()}__${company.trim().toLowerCase()}`;
}

function hashUtilityFullFields(fields: {
  date: string;
  company: string;
  utilityId: string;
  consumption: number;
  operatingHours?: number;
  cost: number;
  note?: string;
}): string {
  return stableHashString(
    [
      fields.date.trim(),
      fields.company.trim().toLowerCase(),
      fields.utilityId.trim().toLowerCase(),
      normDec(fields.consumption).toFixed(2),
      normHours(fields.operatingHours).toFixed(2),
      normDec(fields.cost).toFixed(2),
      String(fields.note || '').trim().slice(0, 300),
    ].join('|')
  );
}

function hashUtilityCoreFields(fields: {
  date: string;
  company: string;
  utilityId: string;
  consumption: number;
  operatingHours?: number;
  cost: number;
}): string {
  return stableHashString(
    [
      fields.date.trim(),
      fields.company.trim().toLowerCase(),
      fields.utilityId.trim().toLowerCase(),
      normDec(fields.consumption).toFixed(2),
      normHours(fields.operatingHours).toFixed(2),
      normDec(fields.cost).toFixed(2),
    ].join('|')
  );
}

function normalizeGridBreakdownHashStr(raw?: string): string {
  const list = parseGridBreakdownList(raw).filter(
    (r) => r.kwh > 0 || r.cost > 0 || (r.operatingHours ?? 0) > 0
  );
  if (list.length === 0) return '';
  return list
    .map((r) => ({
      p: r.provider.trim().toLowerCase(),
      t: r.tariff || 'flat',
      k: normDec(r.kwh).toFixed(2),
      h: normHours(r.operatingHours).toFixed(2),
      c: normDec(r.cost).toFixed(2),
    }))
    .sort((a, b) => a.p.localeCompare(b.p) || a.t.localeCompare(b.t))
    .map((r) => `${r.p}:${r.t}=${r.k}/${r.h}/${r.c}`)
    .join(',');
}

function hashGenerationCoreFields(fields: {
  date: string;
  company: string;
  boilerOperatingHours?: number;
  steamKg: number;
  boilerFuelQty: number;
  boilerFuelCost: number;
  generatorOperatingHours?: number;
  generatorKwh: number;
  generatorFuelQty: number;
  generatorFuelCost: number;
  solarOperatingHours?: number;
  solarKwh: number;
  solarSavings: number;
  gridProviderBreakdown?: string;
}): string {
  return stableHashString(
    [
      fields.date.trim(),
      fields.company.trim().toLowerCase(),
      normHours(fields.boilerOperatingHours).toFixed(2),
      normDec(fields.steamKg).toFixed(2),
      normDec(fields.boilerFuelQty).toFixed(2),
      normDec(fields.boilerFuelCost).toFixed(2),
      normHours(fields.generatorOperatingHours).toFixed(2),
      normDec(fields.generatorKwh).toFixed(2),
      normDec(fields.generatorFuelQty).toFixed(2),
      normDec(fields.generatorFuelCost).toFixed(2),
      normHours(fields.solarOperatingHours).toFixed(2),
      normDec(fields.solarKwh).toFixed(2),
      normDec(fields.solarSavings).toFixed(2),
      normalizeGridBreakdownHashStr(fields.gridProviderBreakdown),
    ].join('|')
  );
}

export function computeRecordHashSnapshot(
  entries: UtilityEntry[],
  generationEntries: GenerationEntry[],
  utilities: UtilityItem[] = [],
  companies: CompanyItem[] = []
): RecordHashSnapshot {
  const utilityFullHashes: Record<string, string> = {};
  const generationCoreHashes: Record<string, string> = {};

  for (const e of deduplicateUtilityEntriesForSheets(entries)) {
    const key = makeUtilityCompositeKey(e.date, e.company, e.utilityId);
    utilityFullHashes[key] = hashUtilityFullFields(e);
  }

  for (const g of deduplicateGenerationEntriesForSheets(generationEntries)) {
    const key = makeGenerationCompositeKey(g.date, g.company);
    generationCoreHashes[key] = hashGenerationCoreFields(g);
  }

  const utilSig = [...utilities]
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
    .map((u) => `${u.order}:${u.id}:${u.name}:${u.unit}`)
    .join(',');
  const compSig = [...companies]
    .map((c, idx) => `${c.order ?? idx}:${c.name.trim()}:${resolveGridTariffOrder(c)}`)
    .join(',');

  const sortedUtilKeys = Object.keys(utilityFullHashes).sort();
  const sortedGenKeys = Object.keys(generationCoreHashes).sort();

  const overallHash = stableHashString(
    [
      `C:${compSig}`,
      `U:${utilSig}`,
      ...sortedUtilKeys.map((k) => `E:${k}=${utilityFullHashes[k]}`),
      ...sortedGenKeys.map((k) => `G:${k}=${generationCoreHashes[k]}`),
    ].join('\n')
  );

  return {
    overallHash,
  };
}

export function scopeRecordsByCompanies(
  entries: UtilityEntry[],
  generationEntries: GenerationEntry[],
  companies: CompanyItem[],
  allowedCompanies: string[]
): {
  entries: UtilityEntry[];
  generationEntries: GenerationEntry[];
  companies: CompanyItem[];
  scopedCompanies: string[];
} {
  const scopedCompanies = Array.from(
    new Set(allowedCompanies.map((c) => c.trim()).filter(Boolean))
  );
  const allowedLower = new Set(scopedCompanies.map((c) => c.toLowerCase()));
  return {
    entries: entries.filter((e) => allowedLower.has(e.company.trim().toLowerCase())),
    generationEntries: generationEntries.filter((g) =>
      allowedLower.has(g.company.trim().toLowerCase())
    ),
    companies: companies.filter((c) => allowedLower.has(c.name.trim().toLowerCase())),
    scopedCompanies,
  };
}

function isFactoryYearTabTitle(title: string): boolean {
  return /^.+\s+-\s+\d{4}$/.test(title.trim());
}



export async function fetchWorkbookTabsFromAppsScript(
  webhookUrl: string,
  fallbackTabName?: string,
  spreadsheetId?: string
): Promise<WorkbookReadResult> {
  const trimmed = webhookUrl.trim();
  if (!isValidAppsScriptUrl(trimmed)) {
    throw new Error(
      'Invalid Google Apps Script Web App URL. It must end with /exec.'
    );
  }

  const params = new URLSearchParams({ mode: 'workbook' });
  if (spreadsheetId && spreadsheetId !== 'apps-script' && spreadsheetId.length >= 10) {
    params.set('spreadsheetId', spreadsheetId);
  }

  const url = `${trimmed}?${params.toString()}`;
  const res = await fetch(url, { method: 'GET' });
  const payload = await parseAppsScriptJsonResponse<{
    ok?: boolean;
    version?: number;
    tabs?: Array<{ tabName?: string; rows?: unknown[][] }>;
    sheetName?: string;
    rows?: unknown[][];
    error?: string;
  }>(res, 'workbook read');

  if (typeof payload.version === 'number' && payload.version > 0) {
    appsScriptVersionCache.set(trimmed, payload.version);
  }

  if (Array.isArray(payload.tabs)) {
    const tabs: WorkbookTabSnapshot[] = payload.tabs
      .filter((t) => t && typeof t.tabName === 'string' && Array.isArray(t.rows))
      .map((t) => ({
        tabName: String(t.tabName || ''),
        rows: (t.rows || []).map((r) =>
          Array.isArray(r) ? r.map((c) => String(c ?? '')) : []
        ),
      }));

    const masterTab =
      tabs.find((t) => t.tabName === MASTER_BACKUP_TAB_NAME) ||
      (fallbackTabName ? tabs.find((t) => t.tabName === fallbackTabName) : undefined);

    return {
      tabs,
      masterRows: masterTab?.rows || [],
      factoryTabs: tabs.filter((t) => isFactoryYearTabTitle(t.tabName)),
    };
  }

  // Legacy v4/v5 single-tab response fallback
  if (Array.isArray(payload.rows)) {
    const tabName = String(payload.sheetName || fallbackTabName || MASTER_BACKUP_TAB_NAME);
    const rows = payload.rows.map((r) =>
      Array.isArray(r) ? r.map((c) => String(c ?? '')) : []
    );
    return {
      tabs: [{ tabName, rows }],
      masterRows: tabName === MASTER_BACKUP_TAB_NAME || !isFactoryYearTabTitle(tabName) ? rows : [],
      factoryTabs: isFactoryYearTabTitle(tabName) ? [{ tabName, rows }] : [],
    };
  }

  throw new Error(
    'Apps Script did not return sheet rows. Update your Apps Script to v8 and deploy a New version.'
  );
}

export function parseFactoryYearSheetRows(
  tabName: string,
  rawRows: string[][],
  existingCompanies: CompanyItem[],
  existingUtilities: UtilityItem[]
): {
  company: string;
  utilityItems: ImportedSheetRow[];
  generationItems: ImportedGenerationRow[];
  isNewCompany: boolean;
  skipped: number;
} {
  const companyByLower = new Map<string, string>();
  for (const c of existingCompanies) {
    companyByLower.set(c.name.trim().toLowerCase(), c.name);
  }

  let inferredCompany = '';
  const tabMatch = tabName.trim().match(/^(.+?)\s+-\s+\d{4}$/);
  if (tabMatch) {
    inferredCompany = tabMatch[1].trim();
  }
  const bannerText = String(rawRows[0]?.[0] || '').trim();
  if (bannerText.includes(' — ')) {
    const fromBanner = bannerText.split(' — ')[0].trim();
    if (fromBanner && (!inferredCompany || fromBanner.toLowerCase().startsWith(inferredCompany.toLowerCase()))) {
      inferredCompany = fromBanner;
    }
  }

  if (!inferredCompany || !rawRows || rawRows.length < 4) {
    return {
      company: inferredCompany,
      utilityItems: [],
      generationItems: [],
      isNewCompany: false,
      skipped: 0,
    };
  }

  const matchedExisting =
    companyByLower.get(inferredCompany.toLowerCase()) ||
    existingCompanies.find((c) => c.name.slice(0, 88).toLowerCase() === inferredCompany.toLowerCase())?.name;
  const canonicalCompany = (matchedExisting || inferredCompany).slice(0, 100);
  const isNewCompany = !matchedExisting;

  let subHeaderIdx = -1;
  for (let i = 0; i < Math.min(rawRows.length, 8); i++) {
    const c0 = String(rawRows[i]?.[0] || '').trim().toLowerCase();
    const c1 = String(rawRows[i]?.[1] || '').trim().toLowerCase();
    const c2 = String(rawRows[i]?.[2] || '').trim().toLowerCase();
    if (c0 === 'date' && c1 === 'day' && c2 === 'month') {
      subHeaderIdx = i;
      break;
    }
  }

  if (subHeaderIdx === -1) {
    return {
      company: canonicalCompany,
      utilityItems: [],
      generationItems: [],
      isNewCompany: false,
      skipped: 0,
    };
  }

  const groupRow = subHeaderIdx > 0 ? rawRows[subHeaderIdx - 1] || [] : [];
  const subRow = rawRows[subHeaderIdx] || [];
  const totalCols = Math.max(subRow.length, groupRow.length);

  // Propagate merged group header labels horizontally
  const groupLabels: string[] = [];
  let activeGroup = '';
  for (let c = 0; c < totalCols; c++) {
    const rawG = String(groupRow[c] || '').trim();
    if (rawG) activeGroup = rawG;
    groupLabels.push(activeGroup);
  }

  const utilByLower = new Map<string, UtilityItem>();
  for (const u of existingUtilities) {
    utilByLower.set(u.name.trim().toLowerCase(), u);
    utilByLower.set(`${u.name.trim()} (${u.unit.trim()})`.toLowerCase(), u);
    utilByLower.set(u.id.trim().toLowerCase(), u);
  }

  interface ParsedUtilBlock {
    util: UtilityItem;
    gridTariff?: GridTariffPeriod;
    consIdx: number;
    hrsIdx: number;
    costIdx: number;
  }

  const elecUtil =
    existingUtilities.find((u) => isElectricityUtilityItem(u)) ||
    utilByLower.get('electricity');

  const utilBlocks: ParsedUtilBlock[] = [];
  let boilerCols: { hrsIdx: number; steamIdx: number; fuelQtyIdx: number; fuelCostIdx: number } | null = null;
  let genCols: { hrsIdx: number; kwhIdx: number; fuelQtyIdx: number; fuelCostIdx: number } | null = null;
  let solarCols: { hrsIdx: number; kwhIdx: number; savedIdx: number } | null = null;
  let noteIdx = -1;
  let enteredByIdx = -1;

  for (let c = 0; c < totalCols; c++) {
    const gLabel = groupLabels[c] || '';
    const gLower = gLabel.toLowerCase();
    const sLabel = String(subRow[c] || '').trim();
    const sLower = sLabel.toLowerCase();

    if (sLower === 'note') {
      noteIdx = c;
      continue;
    }
    if (sLower === 'entered by') {
      enteredByIdx = c;
      continue;
    }

    if (gLower.includes('boiler')) {
      if (!boilerCols) {
        boilerCols = { hrsIdx: -1, steamIdx: -1, fuelQtyIdx: -1, fuelCostIdx: -1 };
      }
      if (sLower === 'run hrs') boilerCols.hrsIdx = c;
      else if (sLower.startsWith('steam')) boilerCols.steamIdx = c;
      else if (sLower.startsWith('fuel qty')) boilerCols.fuelQtyIdx = c;
      else if (sLower.startsWith('fuel cost')) boilerCols.fuelCostIdx = c;
      continue;
    }

    if (gLower.includes('generator')) {
      if (!genCols) {
        genCols = { hrsIdx: -1, kwhIdx: -1, fuelQtyIdx: -1, fuelCostIdx: -1 };
      }
      if (sLower === 'run hrs') genCols.hrsIdx = c;
      else if (sLower.startsWith('power')) genCols.kwhIdx = c;
      else if (sLower.startsWith('fuel qty')) genCols.fuelQtyIdx = c;
      else if (sLower.startsWith('fuel cost')) genCols.fuelCostIdx = c;
      continue;
    }

    if (gLower.includes('solar')) {
      if (!solarCols) {
        solarCols = { hrsIdx: -1, kwhIdx: -1, savedIdx: -1 };
      }
      if (sLower === 'run hrs') solarCols.hrsIdx = c;
      else if (sLower.startsWith('solar')) solarCols.kwhIdx = c;
      else if (sLower.startsWith('saved')) solarCols.savedIdx = c;
      continue;
    }

    if (sLower.startsWith('cons (')) {
      const next1 = String(subRow[c + 1] || '').trim().toLowerCase();
      const next2 = String(subRow[c + 2] || '').trim().toLowerCase();
      const next3 = String(subRow[c + 3] || '').trim().toLowerCase();
      const hrsIdx = next1 === 'run hrs' ? c + 1 : -1;
      const costIdx = next3.startsWith('cost')
        ? c + 3
        : next2.startsWith('cost')
        ? c + 2
        : -1;

      if (gLower.startsWith('grid off-peak') && elecUtil) {
        utilBlocks.push({
          util: elecUtil,
          gridTariff: 'offPeak',
          consIdx: c,
          hrsIdx,
          costIdx,
        });
        continue;
      }
      if (gLower.startsWith('grid peak') && elecUtil) {
        utilBlocks.push({
          util: elecUtil,
          gridTariff: 'peak',
          consIdx: c,
          hrsIdx,
          costIdx,
        });
        continue;
      }
      if (gLower.startsWith('grid flat') && elecUtil) {
        utilBlocks.push({
          util: elecUtil,
          gridTariff: 'flat',
          consIdx: c,
          hrsIdx,
          costIdx,
        });
        continue;
      }

      const groupNameOnly = gLabel.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
      const matchedUtil =
        utilByLower.get(gLower) ||
        utilByLower.get(groupNameOnly) ||
        existingUtilities.find((u) => gLower.startsWith(u.name.trim().toLowerCase()));
      if (matchedUtil) {
        utilBlocks.push({
          util: matchedUtil,
          consIdx: c,
          hrsIdx,
          costIdx,
        });
      }
    }
  }

  const utilityItems: ImportedSheetRow[] = [];
  const generationItems: ImportedGenerationRow[] = [];
  let skipped = 0;

  const compMetaForSort = existingCompanies.find(
    (c) => c.name.trim().toLowerCase() === canonicalCompany.toLowerCase()
  );
  const compTariffOrder = resolveGridTariffOrder(compMetaForSort);

  for (let r = subHeaderIdx + 1; r < rawRows.length; r++) {
    const row = rawRows[r];
    if (!row || row.every((cell) => !String(cell || '').trim())) continue;

    const rawDate = String(row[0] || '').trim();
    const lowerDate = rawDate.toLowerCase();
    if (
      !rawDate ||
      lowerDate.startsWith('subtotal') ||
      lowerDate.startsWith('annual total') ||
      lowerDate === 'monthly total'
    ) {
      continue;
    }

    const normalizedDate = normalizeImportedDate(rawDate);
    if (!normalizedDate) {
      skipped += 1;
      continue;
    }

    const rowNote =
      noteIdx >= 0 ? String(row[noteIdx] || '').trim().slice(0, 300) : '';
    const enteredByName =
      enteredByIdx >= 0 ? String(row[enteredByIdx] || '').trim().slice(0, 100) : '';

    const splitGridSlicesForDay: GridProviderReading[] = [];
    let splitElecAggregate: ImportedSheetRow | null = null;

    for (const blk of utilBlocks) {
      const consVal = parseNumberString(row[blk.consIdx] || '');
      const hrsVal = blk.hrsIdx >= 0 ? parseNumberString(row[blk.hrsIdx] || '') : null;
      const costVal = blk.costIdx >= 0 ? parseNumberString(row[blk.costIdx] || '') : null;

      if (consVal === null && hrsVal === null && costVal === null) {
        continue;
      }

      const cleanCons = roundNum(consVal ?? 0, 2);
      const cleanHrs = Math.min(24, Math.max(0, roundNum(hrsVal ?? 0, 2)));
      const cleanCost = roundNum(costVal ?? 0, 2);

      if (blk.gridTariff) {
        splitGridSlicesForDay.push({
          provider: compMetaForSort?.gridProviders?.[0] || 'Grid',
          tariff: blk.gridTariff,
          kwh: cleanCons,
          operatingHours: cleanHrs,
          unitCost: cleanCons > 0 ? roundNum(cleanCost / cleanCons, 4) : 0,
          cost: cleanCost,
        });

        if (splitElecAggregate) {
          splitElecAggregate.consumption = roundNum(splitElecAggregate.consumption + cleanCons, 2);
          splitElecAggregate.operatingHours = Math.min(
            24,
            roundNum(splitElecAggregate.operatingHours + cleanHrs, 2)
          );
          splitElecAggregate.cost = roundNum(splitElecAggregate.cost + cleanCost, 2);
        } else {
          splitElecAggregate = {
            entryId: '',
            date: normalizedDate,
            company: canonicalCompany,
            utilityId: blk.util.id,
            utilityName: blk.util.name,
            unit: blk.util.unit,
            consumption: cleanCons,
            operatingHours: cleanHrs,
            cost: cleanCost,
            note: rowNote,
            enteredByName,
          };
        }
        continue;
      }

      utilityItems.push({
        entryId: '',
        date: normalizedDate,
        company: canonicalCompany,
        utilityId: blk.util.id,
        utilityName: blk.util.name,
        unit: blk.util.unit,
        consumption: cleanCons,
        operatingHours: cleanHrs,
        cost: cleanCost,
        note: rowNote,
        enteredByName,
      });
    }

    if (splitElecAggregate) {
      utilityItems.push(splitElecAggregate);
    }

    const bHrs = boilerCols && boilerCols.hrsIdx >= 0 ? parseNumberString(row[boilerCols.hrsIdx] || '') : null;
    const bSteam = boilerCols && boilerCols.steamIdx >= 0 ? parseNumberString(row[boilerCols.steamIdx] || '') : null;
    const bQty = boilerCols && boilerCols.fuelQtyIdx >= 0 ? parseNumberString(row[boilerCols.fuelQtyIdx] || '') : null;
    const bCost = boilerCols && boilerCols.fuelCostIdx >= 0 ? parseNumberString(row[boilerCols.fuelCostIdx] || '') : null;
    const hasBoilerData =
      bHrs !== null || bSteam !== null || bQty !== null || bCost !== null;

    const gHrs = genCols && genCols.hrsIdx >= 0 ? parseNumberString(row[genCols.hrsIdx] || '') : null;
    const gKwh = genCols && genCols.kwhIdx >= 0 ? parseNumberString(row[genCols.kwhIdx] || '') : null;
    const gQty = genCols && genCols.fuelQtyIdx >= 0 ? parseNumberString(row[genCols.fuelQtyIdx] || '') : null;
    const gCost = genCols && genCols.fuelCostIdx >= 0 ? parseNumberString(row[genCols.fuelCostIdx] || '') : null;
    const hasGeneratorData =
      gHrs !== null || gKwh !== null || gQty !== null || gCost !== null;

    const sHrs = solarCols && solarCols.hrsIdx >= 0 ? parseNumberString(row[solarCols.hrsIdx] || '') : null;
    const sKwh = solarCols && solarCols.kwhIdx >= 0 ? parseNumberString(row[solarCols.kwhIdx] || '') : null;
    const sSav = solarCols && solarCols.savedIdx >= 0 ? parseNumberString(row[solarCols.savedIdx] || '') : null;
    const hasSolarData = sHrs !== null || sKwh !== null || sSav !== null;
    const hasGridData = splitGridSlicesForDay.length > 0;

    if (hasBoilerData || hasGeneratorData || hasSolarData || hasGridData) {
      const sortedSlices = sortGridReadingsByTariffOrder(
        splitGridSlicesForDay,
        compTariffOrder,
        compMetaForSort?.gridProviders || []
      );
      generationItems.push({
        date: normalizedDate,
        company: canonicalCompany,
        boilerOperatingHours: Math.min(24, Math.max(0, roundNum(bHrs ?? 0, 2))),
        steamKg: roundNum(bSteam ?? 0, 2),
        boilerFuelQty: roundNum(bQty ?? 0, 2),
        boilerFuelCost: roundNum(bCost ?? 0, 2),
        generatorOperatingHours: Math.min(24, Math.max(0, roundNum(gHrs ?? 0, 2))),
        generatorKwh: roundNum(gKwh ?? 0, 2),
        generatorFuelQty: roundNum(gQty ?? 0, 2),
        generatorFuelCost: roundNum(gCost ?? 0, 2),
        solarOperatingHours: Math.min(24, Math.max(0, roundNum(sHrs ?? 0, 2))),
        solarKwh: roundNum(sKwh ?? 0, 2),
        solarSavings: roundNum(sSav ?? 0, 2),
        ...(hasGridData
          ? { gridProviderBreakdown: JSON.stringify(sortedSlices).slice(0, 2500) }
          : {}),
        hasBoilerData,
        hasGeneratorData,
        hasSolarData,
        hasGridData,
        note: rowNote,
        enteredByName,
      });
    }
  }

  return {
    company: canonicalCompany,
    utilityItems,
    generationItems,
    isNewCompany,
    skipped,
  };
}

export function buildRestorePlanFromWorkbook(params: {
  workbook: WorkbookReadResult;
  entries: UtilityEntry[];
  generationEntries: GenerationEntry[];
  companies: CompanyItem[];
  utilities: UtilityItem[];
}): ReconciliationPlan {
  const { workbook, entries, generationEntries, companies, utilities } = params;

  const entryByComposite = new Map<string, UtilityEntry>();
  const entryById = new Map<string, UtilityEntry>();
  for (const e of entries) {
    entryById.set(e.id, e);
    entryByComposite.set(makeUtilityCompositeKey(e.date, e.company, e.utilityId), e);
  }

  const genByComposite = new Map<string, GenerationEntry>();
  for (const g of generationEntries) {
    genByComposite.set(makeGenerationCompositeKey(g.date, g.company), g);
  }

  const newCompanySet = new Set<string>();
  let skipped = 0;

  // 1. Parse Master_Backup
  const masterMap = new Map<string, ImportedSheetRow>();
  const masterGridSlicesByDay = new Map<string, ImportedGridTariffRow[]>();
  if (workbook.masterRows.length > 0) {
    try {
      const parsedMaster = parseImportedSheetRows(
        workbook.masterRows,
        companies,
        utilities
      );
      skipped += parsedMaster.skipped;
      for (const comp of parsedMaster.newCompanies) {
        newCompanySet.add(comp);
      }
      for (const item of parsedMaster.items) {
        masterMap.set(
          makeUtilityCompositeKey(item.date, item.company, item.utilityId),
          item
        );
      }
      for (const slice of parsedMaster.gridSlices) {
        const gKey = makeGenerationCompositeKey(slice.date, slice.company);
        const list = masterGridSlicesByDay.get(gKey) || [];
        list.push(slice);
        masterGridSlicesByDay.set(gKey, list);
      }
    } catch {
      // Master_Backup may be empty if only Factory - YYYY tabs exist
    }
  }

  // 2. Parse Factory - YYYY tabs
  const factoryUtilMap = new Map<string, ImportedSheetRow>();
  const factoryGenMap = new Map<string, ImportedGenerationRow>();
  for (const tab of workbook.factoryTabs) {
    const parsedTab = parseFactoryYearSheetRows(
      tab.tabName,
      tab.rows,
      companies,
      utilities
    );
    skipped += parsedTab.skipped;
    if (parsedTab.isNewCompany && parsedTab.company) {
      newCompanySet.add(parsedTab.company);
    }
    for (const item of parsedTab.utilityItems) {
      factoryUtilMap.set(
        makeUtilityCompositeKey(item.date, item.company, item.utilityId),
        item
      );
    }
    for (const gen of parsedTab.generationItems) {
      factoryGenMap.set(makeGenerationCompositeKey(gen.date, gen.company), gen);
    }
  }

  const companyMetaByLower = new Map(
    companies.map((c) => [c.name.trim().toLowerCase(), c])
  );
  for (const [gKey, slices] of masterGridSlicesByDay.entries()) {
    const sample = slices[0];
    if (!sample) continue;
    const cMeta = companyMetaByLower.get(sample.company.trim().toLowerCase());
    const readings: GridProviderReading[] = sortGridReadingsByTariffOrder(
      slices.map((s) => ({
        provider: s.provider,
        tariff: s.tariff,
        kwh: s.kwh,
        operatingHours: s.operatingHours,
        unitCost: s.unitCost ?? (s.kwh > 0 ? roundNum(s.cost / s.kwh, 4) : 0),
        cost: s.cost,
      })),
      resolveGridTariffOrder(cMeta),
      cMeta?.gridProviders || []
    );
    const masterGridJson = JSON.stringify(readings).slice(0, 2500);
    const existingFactoryGen = factoryGenMap.get(gKey);
    if (existingFactoryGen) {
      existingFactoryGen.gridProviderBreakdown = masterGridJson;
      existingFactoryGen.hasGridData = true;
    } else {
      factoryGenMap.set(gKey, {
        date: sample.date,
        company: sample.company,
        boilerOperatingHours: 0,
        steamKg: 0,
        boilerFuelQty: 0,
        boilerFuelCost: 0,
        generatorOperatingHours: 0,
        generatorKwh: 0,
        generatorFuelQty: 0,
        generatorFuelCost: 0,
        solarOperatingHours: 0,
        solarKwh: 0,
        solarSavings: 0,
        gridProviderBreakdown: masterGridJson,
        hasBoilerData: false,
        hasGeneratorData: false,
        hasSolarData: false,
        hasGridData: true,
        note: sample.note,
        enteredByName: sample.enteredByName,
      });
    }
  }

  const utilityOps: ReconciledUtilityOp[] = [];
  const allUtilKeys = new Set<string>([
    ...masterMap.keys(),
    ...factoryUtilMap.keys(),
  ]);

  for (const key of allUtilKeys) {
    const masterItem = masterMap.get(key);
    const factoryItem = factoryUtilMap.get(key);
    const existing =
      (masterItem?.entryId ? entryById.get(masterItem.entryId) : undefined) ||
      entryByComposite.get(key);

    if (!existing) {
      const chosen = masterItem || factoryItem;
      if (!chosen) continue;
      const mergedItem: ImportedSheetRow =
        factoryItem && masterItem
          ? {
              ...masterItem,
              unit: masterItem.unit || factoryItem.unit,
              ...(masterItem.unitCost !== undefined || factoryItem.unitCost !== undefined
                ? { unitCost: masterItem.unitCost ?? factoryItem.unitCost }
                : {}),
              note: masterItem.note || factoryItem.note,
              enteredByName: masterItem.enteredByName || factoryItem.enteredByName,
            }
          : chosen;

      utilityOps.push({
        mode: 'create',
        targetId:
          mergedItem.entryId && /^[a-zA-Z0-9_-]{1,128}$/.test(mergedItem.entryId)
            ? mergedItem.entryId
            : undefined,
        source: masterItem ? 'master' : 'factoryYear',
        item: mergedItem,
      });
      continue;
    }

    const chosen = masterItem || factoryItem;
    if (!chosen) continue;

    const appFullHash = hashUtilityFullFields(existing);
    const appCoreHash = hashUtilityCoreFields(existing);

    if (masterItem) {
      const masterFullHash = hashUtilityFullFields(masterItem);
      if (masterFullHash !== appFullHash) {
        utilityOps.push({
          mode: 'update',
          targetId: existing.id,
          existingEnteredBy: existing.enteredBy,
          source: 'master',
          item: {
            ...masterItem,
            entryId: existing.id,
          },
        });
      }
    } else if (factoryItem) {
      const factoryCoreHash = hashUtilityCoreFields(factoryItem);
      if (factoryCoreHash !== appCoreHash) {
        utilityOps.push({
          mode: 'update',
          targetId: existing.id,
          existingEnteredBy: existing.enteredBy,
          source: 'factoryYear',
          item: {
            ...factoryItem,
            entryId: existing.id,
            unit: existing.unit || factoryItem.unit,
            note: existing.note,
            enteredByName: existing.enteredByName || factoryItem.enteredByName,
          },
        });
      }
    }
  }

  const generationOps: ReconciledGenerationOp[] = [];
  for (const [key, sheetGen] of factoryGenMap.entries()) {
    const existingGen = genByComposite.get(key);
    const sheetGenHash = hashGenerationCoreFields({
      date: sheetGen.date,
      company: sheetGen.company,
      boilerOperatingHours: sheetGen.boilerOperatingHours,
      steamKg: sheetGen.steamKg,
      boilerFuelQty: sheetGen.boilerFuelQty,
      boilerFuelCost: sheetGen.boilerFuelCost,
      generatorOperatingHours: sheetGen.generatorOperatingHours,
      generatorKwh: sheetGen.generatorKwh,
      generatorFuelQty: sheetGen.generatorFuelQty,
      generatorFuelCost: sheetGen.generatorFuelCost,
      solarOperatingHours: sheetGen.solarOperatingHours,
      solarKwh: sheetGen.solarKwh,
      solarSavings: sheetGen.solarSavings,
      gridProviderBreakdown: sheetGen.gridProviderBreakdown ?? existingGen?.gridProviderBreakdown,
    });

    if (!existingGen) {
      generationOps.push({
        mode: 'create',
        item: sheetGen,
      });
      continue;
    }

    const appGenHash = hashGenerationCoreFields(existingGen);
    if (sheetGenHash !== appGenHash) {
      generationOps.push({
        mode: 'update',
        targetId: existingGen.id,
        existingEnteredBy: existingGen.enteredBy,
        existingEntry: existingGen,
        item: sheetGen,
      });
    }
  }

  return {
    utilityOps,
    generationOps,
    newCompanies: Array.from(newCompanySet),
    skipped,
  };
}
