// テスト用：Google Apps Script（スプレッドシート・翻訳など）のにせものを用意して、
// Code.gs を Node.js の中で動かす。本物の見た目（色や太字）は再現せず、
// セルの中身・リンク・行の並び・シートの順番だけを記録する。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const CODE_PATH = path.join(here, '..', 'apps-script', 'Code.gs');
const FIXTURES = path.join(here, 'fixtures');

// 書式だけの操作は何もせずに自分自身を返す（メソッドをつなげて書けるように）
function makeChainable(obj) {
  const proxy = new Proxy(obj, {
    get(o, prop) {
      if (prop in o) return o[prop];
      if (typeof prop === 'symbol') return undefined;
      return () => proxy;
    },
  });
  return proxy;
}

class FakeRichText {
  constructor(text, links) {
    this.text = text;
    this.links = links;
  }
  getText() {
    return this.text;
  }
  getLinkUrl() {
    return this.links.length ? this.links[0].url : null;
  }
}

function newRichTextValue() {
  const state = { text: '', links: [] };
  const builder = makeChainable({
    setText(t) {
      if (typeof t !== 'string') throw new Error('setText needs a string');
      state.text = t;
      return builder;
    },
    setLinkUrl(a, b, c) {
      if (b === undefined) state.links.push({ start: 0, end: state.text.length, url: a });
      else {
        if (a < 0 || b > state.text.length || a > b) throw new Error('link range out of bounds');
        state.links.push({ start: a, end: b, url: c });
      }
      return builder;
    },
    setTextStyle(a, b, c) {
      if (c !== undefined && (a < 0 || b > state.text.length || a > b)) throw new Error('style range out of bounds');
      return builder;
    },
    build() {
      return new FakeRichText(state.text, state.links.slice());
    },
  });
  return builder;
}

function newTextStyle() {
  const builder = makeChainable({ build: () => ({}) });
  return builder;
}

class FakeSheet {
  constructor(ss, name, id) {
    this.ss = ss;
    this.name = name;
    this.id = id;
    this.rows = new Map(); // row -> Map(col -> {value, rich})
    this.maxRows = 1000;
    this.maxCols = 26;
    this.meta = [];
  }
  getName() { return this.name; }
  setName(n) { this.name = n; return this; }
  getSheetId() { return this.id; }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxCols; }
  cell(r, c) {
    if (r < 1 || c < 1 || r > this.maxRows || c > this.maxCols) throw new Error(`cell out of range: ${this.name} R${r}C${c}`);
    if (!this.rows.has(r)) this.rows.set(r, new Map());
    const row = this.rows.get(r);
    if (!row.has(c)) row.set(c, { value: '', rich: null });
    return row.get(c);
  }
  peek(r, c) {
    const row = this.rows.get(r);
    return row && row.get(c);
  }
  getLastRow() {
    let last = 0;
    for (const [r, row] of this.rows) {
      for (const cell of row.values()) if (cell.value !== '' && cell.value !== null) last = Math.max(last, r);
    }
    return last;
  }
  getRange(a, b, nr = 1, nc = 1) {
    if (typeof a === 'string') throw new Error('A1 notation is not supported in the fake');
    return new FakeRange(this, a, b, nr, nc);
  }
  shiftRows(from, by) {
    const next = new Map();
    for (const [r, row] of this.rows) next.set(r >= from ? r + by : r, row);
    this.rows = next;
  }
  insertRowBefore(r) { this.shiftRows(r, 1); this.maxRows++; return this; }
  insertRowAfter(r) { this.shiftRows(r + 1, 1); this.maxRows++; return this; }
  moveRows(range, dest) {
    if (range.nr !== 1) throw new Error('fake moveRows supports one row');
    const src = range.r;
    const moving = this.rows.get(src) || new Map();
    this.rows.delete(src);
    const next = new Map();
    for (const [r, row] of this.rows) {
      let nr = r;
      if (src > dest && r >= dest && r < src) nr = r + 1;
      if (src < dest && r > src && r < dest) nr = r - 1;
      next.set(nr, row);
    }
    next.set(src > dest ? dest : dest - 1, moving);
    this.rows = next;
  }
  deleteColumns(start, count) {
    if (start + count - 1 > this.maxCols) throw new Error('deleteColumns out of range');
    this.maxCols -= count;
    return this;
  }
  addDeveloperMetadata(k, v) { this.meta.push([k, v]); return this; }
  // 書式系（何もしない）
  setColumnWidth() { return this; }
  hideColumns() { return this; }
  setRowHeight() { return this; }
  setFrozenRows() { return this; }
  setTabColor() { return this; }
  /** テストで見やすいように、表を文字の配列にする */
  dump() {
    const last = this.getLastRow();
    const out = [];
    for (let r = 1; r <= last; r++) {
      const line = [];
      for (let c = 1; c <= this.maxCols; c++) {
        const cell = this.peek(r, c);
        line.push(cell ? (cell.rich ? cell.rich.text : cell.value) : '');
      }
      out.push(line);
    }
    return out;
  }
}

class FakeRange {
  constructor(sheet, r, c, nr, nc) {
    if (nr < 1 || nc < 1) throw new Error('range must have at least one row and column');
    Object.assign(this, { sheet, r, c, nr, nc });
    return makeChainable(this);
  }
  each(fn) {
    for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) fn(this.sheet.cell(this.r + i, this.c + j), i, j);
  }
  check(values) {
    if (!Array.isArray(values) || values.length !== this.nr || values.some((row) => row.length !== this.nc)) {
      throw new Error(`size mismatch: range ${this.nr}x${this.nc}`);
    }
  }
  getValue() { return this.sheet.cell(this.r, this.c).value; }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = [];
      for (let j = 0; j < this.nc; j++) row.push(this.sheet.cell(this.r + i, this.c + j).value);
      out.push(row);
    }
    return out;
  }
  setValue(v) {
    if (typeof v === 'string' && v.startsWith('=')) throw new Error('formula written by setValue: ' + v);
    this.each((cell) => { cell.value = v; cell.rich = null; });
    return this;
  }
  setValues(values) {
    this.check(values);
    this.each((cell, i, j) => { cell.value = values[i][j]; cell.rich = null; });
    return this;
  }
  setRichTextValue(rt) {
    if (!(rt instanceof FakeRichText)) throw new Error('not a RichTextValue');
    this.each((cell) => { cell.value = rt.text; cell.rich = rt; });
    return this;
  }
  setRichTextValues(values) {
    this.check(values);
    this.each((cell, i, j) => {
      const rt = values[i][j];
      if (!(rt instanceof FakeRichText)) throw new Error('not a RichTextValue');
      cell.value = rt.text;
      cell.rich = rt;
    });
    return this;
  }
  getRichTextValue() { return this.sheet.cell(this.r, this.c).rich; }
}

class FakeSpreadsheet {
  constructor() {
    this.sheets = [];
    this.nextId = 0;
    this.sheets.push(new FakeSheet(this, 'シート1', this.nextId++));
  }
  getName() { return 'テストの単語帳'; }
  getSheets() { return this.sheets.slice(); }
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  insertSheet(name, index) {
    if (this.getSheetByName(name)) throw new Error('duplicate sheet name ' + name);
    const sheet = new FakeSheet(this, name, 1000 + this.nextId++ * 37);
    this.sheets.splice(index === undefined ? this.sheets.length : index, 0, sheet);
    return sheet;
  }
  deleteSheet(sheet) { this.sheets = this.sheets.filter((s) => s !== sheet); }
  toast() {}
}

/** 辞書（Wiktionary）のにせもの：fixtures にある記事だけ返す */
export function fixturePages() {
  const pages = {};
  for (const f of fs.readdirSync(FIXTURES)) {
    if (f.endsWith('.wikitext')) pages[f.replace(/\.wikitext$/, '')] = fs.readFileSync(path.join(FIXTURES, f), 'utf8');
  }
  return pages;
}

export function createGas({ wiktionaryStatus = 200 } = {}) {
  const ss = new FakeSpreadsheet();
  const props = new Map();
  const cache = new Map();
  const pages = fixturePages();
  const log = { fetches: [], translations: [] };

  const ctx = {
    console: { log() {}, warn() {}, error: (...a) => console.error(...a) },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      newRichTextValue,
      newTextStyle,
      BorderStyle: { SOLID: 'SOLID' },
      getUi: () => { throw new Error('Cannot call SpreadsheetApp.getUi() from this context.'); },
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        setProperty: (k, v) => { props.set(k, String(v)); },
        deleteProperty: (k) => { props.delete(k); },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cache.has(k) ? cache.get(k) : null),
        put: (k, v) => {
          if (k.length > 250) throw new Error('cache key too long');
          cache.set(k, v);
        },
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    LanguageApp: {
      translate(text, from, to, opts) {
        if (from !== 'en' || to !== 'ja') throw new Error('unexpected languages');
        if (!opts || opts.contentType !== 'text') throw new Error('contentType should be text');
        log.translations.push(text);
        return '〔訳〕' + text.replace(/'/g, '&#39;');
      },
    },
    UrlFetchApp: {
      fetch(url, opts) {
        log.fetches.push(url);
        if (!opts || !opts.muteHttpExceptions) throw new Error('muteHttpExceptions should be set');
        if (wiktionaryStatus !== 200) {
          return { getResponseCode: () => wiktionaryStatus, getContentText: () => 'Too many requests' };
        }
        const titles = decodeURIComponent(new URL(url).searchParams.get('titles')).split('|');
        const body = {
          query: {
            pages: titles.map((t) =>
              pages[t] !== undefined
                ? { title: t, revisions: [{ slots: { main: { content: pages[t] } } }] }
                : { title: t, missing: true }
            ),
          },
        };
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(body) };
      },
    },
    Utilities: {
      DigestAlgorithm: { MD5: 'MD5' },
      Charset: { UTF_8: 'UTF_8' },
      computeDigest: (alg, text) =>
        Array.from(crypto.createHash('md5').update(text, 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b)),
    },
    ContentService: {
      MimeType: { JSON: 'JSON' },
      createTextOutput: (s) => {
        const out = { content: s, setMimeType: () => out, getContent: () => s };
        return out;
      },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(CODE_PATH, 'utf8'), ctx, { filename: 'Code.gs' });
  return { ctx, ss, props, cache, log };
}

/** 拡張機能と同じ形でデータを送って、返事（JSON）を受け取る */
export function post(gas, body) {
  const out = gas.ctx.doPost({ postData: { contents: JSON.stringify(body) } });
  return JSON.parse(out.getContent());
}
