// 在 Node 裡模擬 Apps Script 執行環境，載入 backend/src 的程式碼。
// 給單元測試與本機 dev server 共用。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_FILES = ['Config.js', 'Store.js', 'Service.js', 'Code.js'];

class FakeSheet {
  constructor(name, rows = [], onChange) {
    this.name = name;
    this.rows = rows; // rows[0] = 第 1 列
    this.onChange = onChange;
  }
  getName() { return this.name; }
  getMaxRows() { return Math.max(1000, this.rows.length); }
  getLastRow() {
    for (let i = this.rows.length - 1; i >= 0; i--) {
      if (this.rows[i].some((c) => c !== '' && c !== null && c !== undefined)) return i + 1;
    }
    return 0;
  }
  appendRow(values) {
    const at = this.getLastRow();
    this.rows.length = Math.max(this.rows.length, at);
    this.rows[at] = values.map(storeValue);
    this.onChange();
  }
  getRange(row, col, numRows = 1, numCols = 1) {
    const sheet = this;
    const ensure = (r) => {
      while (sheet.rows.length < r) sheet.rows.push([]);
    };
    return {
      getValues() {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const src = sheet.rows[row - 1 + r] || [];
          const line = [];
          for (let c = 0; c < numCols; c++) {
            const v = src[col - 1 + c];
            line.push(v === undefined || v === null ? '' : v);
          }
          out.push(line);
        }
        return out;
      },
      setValues(values) {
        ensure(row - 1 + numRows);
        values.forEach((line, r) => {
          const target = sheet.rows[row - 1 + r] || (sheet.rows[row - 1 + r] = []);
          line.forEach((v, c) => { target[col - 1 + c] = storeValue(v); });
        });
        sheet.onChange();
        return this;
      },
      setValue(v) { return this.setValues([[v]]); },
      clearContent() {
        for (let r = 0; r < numRows; r++) {
          const target = sheet.rows[row - 1 + r];
          if (!target) continue;
          for (let c = 0; c < numCols; c++) target[col - 1 + c] = '';
        }
        sheet.onChange();
        return this;
      },
      setNumberFormat() { return this; },
    };
  }
}

// 試算表會把開頭的 ' 當成「強制文字」而不存進值裡。
function storeValue(v) {
  if (typeof v === 'string' && v.startsWith("'")) return v.slice(1);
  return v;
}

/**
 * @param {object} opts
 * @param {string} [opts.persistPath] 有給就把試算表與屬性存成 JSON 檔
 * @param {object} [opts.properties] 初始 Script Properties
 */
export function createGasEnv(opts = {}) {
  const { persistPath } = opts;
  let state = { sheets: {}, properties: { ...(opts.properties || {}) } };
  if (persistPath && fs.existsSync(persistPath)) {
    state = JSON.parse(fs.readFileSync(persistPath, 'utf8'));
  }
  const save = () => {
    if (persistPath) fs.writeFileSync(persistPath, JSON.stringify(state, null, 1));
  };

  const sheets = {};
  const makeSheet = (name) => {
    state.sheets[name] = state.sheets[name] || [];
    sheets[name] = new FakeSheet(name, state.sheets[name], save);
    return sheets[name];
  };
  Object.keys(state.sheets).forEach(makeSheet);

  const spreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => { const s = makeSheet(name); save(); return s; },
  };

  const cache = new Map();
  const counters = { lockAcquired: 0, flushed: 0 };
  const lock = { busy: false, held: false, waitMs: 0, onAcquire: null }; // 測試用：busy 代表鎖被別人佔住

  const context = {
    console,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => spreadsheet,
      openById: () => spreadsheet,
      flush: () => { counters.flushed++; },
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in state.properties ? state.properties[k] : null),
        setProperty: (k, v) => { state.properties[k] = String(v); save(); },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cache.has(k) ? cache.get(k) : null),
        put: (k, v) => { cache.set(k, v); },
        remove: (k) => { cache.delete(k); },
        removeAll: (keys) => keys.forEach((k) => cache.delete(k)),
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: (ms) => {
          lock.waitMs = ms;
          if (lock.busy || lock.held) return false;
          counters.lockAcquired++;
          lock.held = true;
          if (lock.onAcquire) lock.onAcquire();
          return true;
        },
        waitLock: () => { counters.lockAcquired++; },
        releaseLock: () => { lock.held = false; },
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (content) => ({
        content,
        setMimeType() { return this; },
        getContent() { return content; },
      }),
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      // Apps Script 回傳的是有正負號的位元組
      computeDigest: (algorithm, value, charset) =>
        [...new Int8Array(crypto.createHash(algorithm).update(value, charset).digest())],
    },
  };
  vm.createContext(context);
  for (const file of SRC_FILES) {
    const code = fs.readFileSync(path.join(ROOT, 'backend/src', file), 'utf8');
    vm.runInContext(code, context, { filename: file });
  }

  const parse = (out) => JSON.parse(out.getContent());
  return {
    context,
    sheets,
    state,
    counters,
    lock,
    clearCache: () => cache.clear(),
    setNow: (iso) => { context.now_ = () => new Date(iso); },
    get: (params) => parse(context.doGet({ parameter: params })),
    post: (body) => parse(context.doPost({ postData: { contents: JSON.stringify(body) } })),
    postRaw: (contents) => parse(context.doPost({ postData: { contents } })),
  };
}
