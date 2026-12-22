/**
 * 試算表存取層：每個實體對應一個工作表，第一列是欄位名稱。
 */

function getSpreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function openTable_(def) {
  const ss = getSpreadsheet_();
  let sheet = ss.getSheetByName(def.name);
  if (!sheet) {
    sheet = ss.insertSheet(def.name);
    sheet.getRange(1, 1, sheet.getMaxRows(), def.headers.length).setNumberFormat('@');
    sheet.getRange(1, 1, 1, def.headers.length).setValues([def.headers]);
  }
  return new Table_(sheet, def.headers);
}

class Table_ {
  constructor(sheet, headers) {
    this.sheet = sheet;
    this.headers = headers;
  }

  /** 讀出所有資料列，每列轉成物件並帶 _row（工作表列號）。 */
  all() {
    const last = this.sheet.getLastRow();
    if (last < 2) return [];
    const values = this.sheet.getRange(2, 1, last - 1, this.headers.length).getValues();
    return values.map((row, i) => {
      const obj = { _row: i + 2 };
      this.headers.forEach((h, c) => { obj[h] = normalizeCell_(row[c]); });
      return obj;
    });
  }

  append(obj) {
    this.sheet.appendRow(this.headers.map((h) => safeCell_(obj[h])));
  }

  update(rowNum, patch) {
    Object.keys(patch).forEach((key) => {
      const col = this.headers.indexOf(key);
      if (col < 0) return;
      this.sheet.getRange(rowNum, col + 1).setValue(safeCell_(patch[key]));
    });
  }

  /** 整批換成新資料。先覆寫再清掉多的列，同時在讀的人才不會讀到空名單。 */
  replaceAll(rows) {
    const last = this.sheet.getLastRow();
    if (rows.length) {
      const values = rows.map((obj) => this.headers.map((h) => safeCell_(obj[h])));
      this.sheet.getRange(2, 1, values.length, this.headers.length).setValues(values);
    }
    const extra = last - 1 - rows.length;
    if (extra > 0) {
      this.sheet.getRange(rows.length + 2, 1, extra, this.headers.length).clearContent();
    }
  }
}

/** 試算表可能把字串自動轉成日期；統一轉回 ISO 字串。 */
function normalizeCell_(v) {
  if (v instanceof Date) return v.toISOString();
  return v;
}

/** 避免使用者輸入被試算表當成公式執行。 */
function safeCell_(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
  return v;
}

function toBool_(v) {
  if (typeof v === 'boolean') return v;
  return String(v).trim().toLowerCase() === 'true';
}
