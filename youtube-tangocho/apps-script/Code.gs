/**
 * YouTube 単語帳 ― スプレッドシート側のプログラム
 *
 * Chrome 拡張機能から送られてきた単語を受け取って、
 *   1. Google 翻訳で「単語」と「動画の中の文」を日本語に訳す
 *   2. 英語の辞書（Wiktionary）からスラングの意味を探す
 *   3. 動画ごとのシートに 1 行書き込む
 * ところまでを担当します。
 *
 * 最初に一度だけ、上の「▷ 実行」で setup を動かしてください。
 *
 * @OnlyCurrentDoc
 */

/** 最初の準備（目次シートを作り、必要な許可をもらう）。 */
function setup() {
  ensureIndexSheet_();
  console.log('翻訳のテスト：hello → ' + translate_('hello'));
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast('準備ができました。次は「デプロイ」に進んでください。', 'YouTube 単語帳', 10);
  } catch (err) {
    // エディタから動かしたときに通知が出せなくても問題ありません。
  }
  console.log('準備ができました。次は右上の「デプロイ」→「新しいデプロイ」に進んでください。');
}

/** スプレッドシートを開いたときに、上のメニューに「単語帳」を出す。 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('単語帳')
    .addItem('拡張機能とつなぎ直す', 'resetConnection')
    .addToUi();
}

/** 拡張機能を入れ直したときなどに、つながりをリセットする。 */
function resetConnection() {
  PropertiesService.getScriptProperties().deleteProperty('TOKEN');
  const message = 'リセットしました。拡張機能の設定画面で「保存してテスト」を押すと、つなぎ直せます。';
  try {
    SpreadsheetApp.getUi().alert(message);
  } catch (err) {
    console.log(message);
  }
}

// ===================== 設定 =====================

const INDEX_SHEET_NAME = '目次';
const INDEX_HEADER_ROW = 3;
const INDEX_FIRST_ROW = 4;
const INDEX_COLS = 5; // 動画 / チャンネル / 単語数 / 最後に保存した日 / videoId（非表示）

const HEADER_ROW = 4;
const FIRST_DATA_ROW = 5;
const COL = { WORD: 1, MEANING: 2, SENTENCE: 3, SCENE: 4, COUNT: 5, SEARCH: 6, SECONDS: 7, KEY: 8 };
const VISIBLE_COLS = 6;
const VIDEO_COLS = 8; // 7・8列目は並べ替え用の秒数と単語（非表示）

const MAX_SLANG = 2;
const CACHE_SECONDS = 21600; // 6 時間
const WIKT_USER_AGENT = 'YouTubeTangocho/1.0 (personal English-study spreadsheet; Google Apps Script)';

const COLORS = {
  header: '#3c4043',
  headerText: '#ffffff',
  sub: '#5f6368',
  slang: '#8e24aa',
  link: '#1a73e8',
  border: '#dadce0',
  accent: '#d93025',
};

// ===================== 拡張機能との窓口 =====================

/** ブラウザでURLを開いたとき用（動いているかの確認）。 */
function doGet() {
  return ContentService.createTextOutput('YouTube 単語帳：動いています。このURLを拡張機能の設定画面に貼り付けてください。');
}

/** 拡張機能から呼ばれる入口。 */
function doPost(e) {
  let req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return jsonOut_({ ok: false, message: '送られてきたデータを読めませんでした。' });
  }
  try {
    const auth = withLock_(() => checkToken_(req.token));
    if (!auth.ok) return jsonOut_(auth);

    if (req.action === 'ping') {
      withLock_(() => ensureIndexSheet_());
      return jsonOut_({ ok: true, spreadsheetName: SpreadsheetApp.getActiveSpreadsheet().getName() });
    }
    if (req.action === 'save') return jsonOut_(saveWord_(req));
    return jsonOut_({ ok: false, message: '知らない操作です。' });
  } catch (err) {
    console.error((err && err.stack) || err);
    return jsonOut_({ ok: false, message: 'スプレッドシート側でエラーが起きました：' + ((err && err.message) || err) });
  }
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** 同時に2つ書き込んで表が崩れないように、順番待ちをする。 */
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/**
 * 最初につないできた拡張機能の「合言葉」を覚えて、それ以外からの書き込みを断る。
 * （URLが誰かに知られても、勝手に書き込まれないようにするため）
 */
function checkToken_(token) {
  if (typeof token !== 'string' || token.length < 16 || token.length > 200) {
    return { ok: false, message: '拡張機能からの合言葉がありません。拡張機能を入れ直してください。' };
  }
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('TOKEN');
  if (!saved) {
    props.setProperty('TOKEN', token);
    return { ok: true };
  }
  if (saved !== token) {
    return {
      ok: false,
      error: 'token_mismatch',
      message: 'このスプレッドシートは、別の拡張機能とつながっています。スプレッドシート上部のメニュー「単語帳」→「拡張機能とつなぎ直す」を押してから、もう一度お試しください。',
    };
  }
  return { ok: true };
}

// ===================== 単語の保存 =====================

function saveWord_(req) {
  const word = normalizeWord_(req.word);
  if (!word) return { ok: false, message: '英語の単語が見つかりませんでした。' };
  const videoId = String(req.videoId || '');
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) return { ok: false, message: '動画のIDが読み取れませんでした。' };

  const title = cleanText_(req.title, 200) || '（タイトル不明）' + videoId;
  const channel = cleanText_(req.channel, 100);
  const sentence = cleanText_(req.sentence, 500);
  let seconds = Math.floor(Number(req.seconds));
  if (!isFinite(seconds) || seconds < 0) seconds = 0;
  const key = word.toLowerCase();

  // 翻訳と辞書は時間がかかるので、書き込みの順番待ちに入る前にすませる。
  const meaning = translate_(word) || '（訳が見つかりませんでした）';
  const sentenceJa = sentence ? translate_(sentence) : '';
  let slang = [];
  try {
    slang = lookupSlang_(key).map(translate_).filter(String);
  } catch (err) {
    console.warn('スラングの検索に失敗：' + err);
  }

  return withLock_(() =>
    writeWord_({ word, key, meaning, slang, sentence, sentenceJa, seconds, videoId, title, channel })
  );
}

function writeWord_(w) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const index = ensureIndexSheet_();
  const sheet = getOrCreateVideoSheet_(ss, w.videoId, w.title, w.channel);

  const n = Math.max(0, sheet.getLastRow() - FIRST_DATA_ROW + 1);
  const meta = n ? sheet.getRange(FIRST_DATA_ROW, COL.SECONDS, n, 2).getValues() : [];

  // 同じ動画ですでに保存した単語なら、行は増やさずに「回数」を増やす。
  for (let i = 0; i < n; i++) {
    if (String(meta[i][1]) === w.key) {
      const cell = sheet.getRange(FIRST_DATA_ROW + i, COL.COUNT);
      const count = (Number(cell.getValue()) || 1) + 1;
      cell.setValue(count);
      updateIndexRow_(index, w.videoId, sheet, n);
      return { ok: true, duplicate: true, count, word: w.word, meaning: w.meaning, slang: w.slang, sheetName: sheet.getName() };
    }
  }

  // 動画の流れの順番（場面の時間が早い順）になる位置に入れる。
  let row = FIRST_DATA_ROW + n;
  for (let i = 0; i < n; i++) {
    if (Number(meta[i][0]) > w.seconds) {
      row = FIRST_DATA_ROW + i;
      break;
    }
  }
  if (row < FIRST_DATA_ROW + n) {
    sheet.insertRowBefore(row);
  } else if (sheet.getMaxRows() < row) {
    sheet.insertRowAfter(sheet.getMaxRows());
  }
  writeWordRow_(sheet, row, w);

  const count = n + 1;
  writeVideoHeader_(sheet, w.videoId, count);
  updateIndexRow_(index, w.videoId, sheet, count);
  return { ok: true, duplicate: false, count: 1, word: w.word, meaning: w.meaning, slang: w.slang, sheetName: sheet.getName() };
}

function writeWordRow_(sheet, row, w) {
  const whole = sheet.getRange(row, 1, 1, VIDEO_COLS);
  whole.clearFormat();

  const meaningText = w.slang.length ? w.meaning + '\n💬スラング：' + w.slang.join(' ／ ') : w.meaning;
  const sentenceText = w.sentence && w.sentenceJa ? w.sentence + '\n' + w.sentenceJa : w.sentence;
  const sceneUrl = 'https://www.youtube.com/watch?v=' + w.videoId + '&t=' + w.seconds + 's';
  const searchUrl = 'https://www.google.com/search?q=' + encodeURIComponent(w.word + ' スラング 意味');

  sheet.getRange(row, COL.WORD, 1, 4).setRichTextValues([[
    bold_(w.word),
    secondLine_(meaningText, w.meaning.length, COLORS.slang),
    secondLine_(sentenceText, w.sentence.length, COLORS.sub),
    link_('▶ ' + formatTime_(w.seconds), sceneUrl),
  ]]);
  sheet.getRange(row, COL.COUNT).setValue(1);
  sheet.getRange(row, COL.SEARCH).setRichTextValue(link_('🔍', searchUrl));
  sheet.getRange(row, COL.KEY).setNumberFormat('@'); // 単語を数字や式と取りちがえないように
  sheet.getRange(row, COL.SECONDS, 1, 2).setValues([[w.seconds, w.key]]);

  whole.setVerticalAlignment('middle').setFontSize(11);
  sheet.getRange(row, COL.MEANING, 1, 2).setWrap(true);
  sheet.getRange(row, COL.SCENE, 1, 3).setHorizontalAlignment('center');
  sheet.getRange(row, 1, 1, VISIBLE_COLS)
    .setBorder(null, null, true, null, null, null, COLORS.border, SpreadsheetApp.BorderStyle.SOLID);
}

// ===================== 動画ごとのシート =====================

function getOrCreateVideoSheet_(ss, videoId, title, channel) {
  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty('sheet:' + videoId);
  if (savedId) {
    const found = ss.getSheets().filter((s) => String(s.getSheetId()) === savedId)[0];
    if (found) return found;
  }
  const sheet = ss.insertSheet(uniqueSheetName_(ss, sheetNameFromTitle_(title)), 1);
  props.setProperty('sheet:' + videoId, String(sheet.getSheetId()));
  props.setProperty('info:' + videoId, JSON.stringify({ title, channel }));
  setupVideoSheet_(sheet, videoId, title);
  return sheet;
}

function setupVideoSheet_(sheet, videoId, title) {
  trimColumns_(sheet, VIDEO_COLS);
  [150, 240, 440, 80, 56, 52].forEach((width, i) => sheet.setColumnWidth(i + 1, width));
  sheet.hideColumns(COL.SECONDS, 2);

  sheet.getRange(1, 1, 1, VISIBLE_COLS).merge();
  sheet.getRange(1, 1)
    .setRichTextValue(
      SpreadsheetApp.newRichTextValue()
        .setText('🎬 ' + title)
        .setTextStyle(SpreadsheetApp.newTextStyle().setBold(true).setFontSize(15).build())
        .build()
    )
    .setVerticalAlignment('middle');
  sheet.getRange(2, 1, 1, VISIBLE_COLS).merge();
  sheet.setRowHeight(1, 42);
  sheet.setRowHeight(3, 8);

  sheet.getRange(HEADER_ROW, 1, 1, VISIBLE_COLS)
    .setValues([['単語', '意味', '動画の中の文と訳', '場面', '回数', '検索']])
    .setBackground(COLORS.header)
    .setFontColor(COLORS.headerText)
    .setFontWeight('bold')
    .setHorizontalAlignment('center');
  sheet.setFrozenRows(HEADER_ROW);
  sheet.setTabColor(COLORS.accent);
  sheet.addDeveloperMetadata('tangocho_video', videoId);
  writeVideoHeader_(sheet, videoId, 0);
}

/** 2行目の「チャンネル ／ ▶ 動画を開く ／ 単語：○語」を書く。 */
function writeVideoHeader_(sheet, videoId, count) {
  const info = videoInfo_(videoId);
  const pieces = [
    { text: (info.channel ? 'チャンネル：' + info.channel : 'YouTube') + '　／　' },
    { text: '▶ 動画を開く', url: 'https://www.youtube.com/watch?v=' + videoId },
    { text: '　／　単語：' + count + '語' },
  ];
  const text = pieces.map((p) => p.text).join('');
  const builder = SpreadsheetApp.newRichTextValue()
    .setText(text)
    .setTextStyle(SpreadsheetApp.newTextStyle().setForegroundColor(COLORS.sub).setFontSize(10).build());
  let start = 0;
  pieces.forEach((p) => {
    const end = start + p.text.length;
    if (p.url) {
      builder.setTextStyle(start, end, SpreadsheetApp.newTextStyle().setForegroundColor(COLORS.link).setUnderline(true).setFontSize(10).build());
      builder.setLinkUrl(start, end, p.url);
    }
    start = end;
  });
  sheet.getRange(2, 1).setRichTextValue(builder.build());
}

function videoInfo_(videoId) {
  try {
    return JSON.parse(PropertiesService.getScriptProperties().getProperty('info:' + videoId) || '{}');
  } catch (err) {
    return {};
  }
}

// ===================== 目次シート =====================

function ensureIndexSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(INDEX_SHEET_NAME);
  if (sheet) return sheet;

  sheet = ss.insertSheet(INDEX_SHEET_NAME, 0);
  trimColumns_(sheet, INDEX_COLS);
  [430, 180, 70, 130].forEach((width, i) => sheet.setColumnWidth(i + 1, width));
  sheet.hideColumns(INDEX_COLS);

  sheet.getRange(1, 1, 1, 4).merge();
  sheet.getRange(1, 1).setValue('📚 YouTube 単語帳').setFontSize(16).setFontWeight('bold').setVerticalAlignment('middle');
  sheet.setRowHeight(1, 42);
  sheet.getRange(2, 1, 1, 4).merge();
  sheet.getRange(2, 1)
    .setValue('動画名をクリックすると、その動画の単語シートに移動します。最近保存した動画ほど上に来ます。')
    .setFontColor(COLORS.sub);
  sheet.getRange(INDEX_HEADER_ROW, 1, 1, INDEX_COLS).setValues([['動画', 'チャンネル', '単語数', '最後に保存した日', 'videoId']]);
  sheet.getRange(INDEX_HEADER_ROW, 1, 1, 4)
    .setBackground(COLORS.header)
    .setFontColor(COLORS.headerText)
    .setFontWeight('bold')
    .setHorizontalAlignment('center');
  sheet.setFrozenRows(INDEX_HEADER_ROW);
  sheet.setTabColor(COLORS.header);

  removeDefaultSheet_(ss);
  return sheet;
}

/** 目次の行を更新し、その動画をいちばん上に持ってくる。 */
function updateIndexRow_(index, videoId, sheet, count) {
  const n = Math.max(0, index.getLastRow() - INDEX_FIRST_ROW + 1);
  const ids = n ? index.getRange(INDEX_FIRST_ROW, INDEX_COLS, n, 1).getValues().map((r) => String(r[0])) : [];
  const found = ids.indexOf(videoId);
  if (found === -1) {
    index.insertRowBefore(INDEX_FIRST_ROW);
  } else if (found > 0) {
    index.moveRows(index.getRange(INDEX_FIRST_ROW + found, 1, 1, INDEX_COLS), INDEX_FIRST_ROW);
  }
  const row = INDEX_FIRST_ROW;
  const info = videoInfo_(videoId);
  const whole = index.getRange(row, 1, 1, INDEX_COLS);
  whole.clearFormat();
  index.getRange(row, 1, 1, 2).setRichTextValues([[
    link_(info.title || sheet.getName(), '#gid=' + sheet.getSheetId()),
    plain_(info.channel || ''),
  ]]);
  index.getRange(row, INDEX_COLS).setNumberFormat('@'); // 動画IDを数字と取りちがえないように
  index.getRange(row, 3, 1, 3).setValues([[count, new Date(), videoId]]);
  whole.setVerticalAlignment('middle').setFontSize(11);
  index.getRange(row, 1).setWrap(true);
  index.getRange(row, 3, 1, 2).setHorizontalAlignment('center');
  index.getRange(row, 4).setNumberFormat('yyyy/mm/dd');
  index.getRange(row, 1, 1, 4)
    .setBorder(null, null, true, null, null, null, COLORS.border, SpreadsheetApp.BorderStyle.SOLID);
}

/** 新しいスプレッドシートに最初からある空のシートを消す。 */
function removeDefaultSheet_(ss) {
  ['シート1', 'Sheet1'].forEach((name) => {
    const sheet = ss.getSheetByName(name);
    if (sheet && sheet.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sheet);
  });
}

function trimColumns_(sheet, keep) {
  const max = sheet.getMaxColumns();
  if (max > keep) sheet.deleteColumns(keep + 1, max - keep);
}

function sheetNameFromTitle_(title) {
  let name = String(title || '')
    .replace(/[\[\]*?\/\\:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^'+|'+$/g, '');
  if (name.length > 30) name = name.slice(0, 30).trim() + '…';
  return name || '動画';
}

function uniqueSheetName_(ss, base) {
  let name = base;
  for (let i = 2; ss.getSheetByName(name); i++) name = base + ' (' + i + ')';
  return name;
}

// ===================== 文字の飾り =====================

function plain_(text) {
  return SpreadsheetApp.newRichTextValue().setText(String(text)).build();
}

function bold_(text) {
  return SpreadsheetApp.newRichTextValue()
    .setText(String(text))
    .setTextStyle(SpreadsheetApp.newTextStyle().setBold(true).setFontSize(12).build())
    .build();
}

function link_(text, url) {
  return SpreadsheetApp.newRichTextValue().setText(String(text)).setLinkUrl(url).build();
}

/** 1行目はふつうの文字、2行目以降（訳やスラング）は小さめの色付き文字にする。 */
function secondLine_(text, firstLength, color) {
  const builder = SpreadsheetApp.newRichTextValue().setText(text);
  if (firstLength < text.length) {
    builder.setTextStyle(firstLength, text.length, SpreadsheetApp.newTextStyle().setForegroundColor(color).setFontSize(10).build());
  }
  return builder.build();
}

function formatTime_(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (x) => (x < 10 ? '0' : '') + x;
  return h ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s);
}

function cleanText_(value, max) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** 選んだ文字から前後の記号を取り、ふつうの単語は小文字にそろえる（NASA などの略語はそのまま）。 */
function normalizeWord_(value) {
  let w = String(value || '')
    .normalize('NFKC')
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
  if (!/[A-Za-z]/.test(w) || w.length > 60) return '';
  const isAcronym = w.length > 1 && !/\s/.test(w) && w === w.toUpperCase();
  return isAcronym ? w : w.toLowerCase();
}

// ===================== 翻訳 =====================

function translate_(text) {
  text = String(text || '').trim();
  if (!text) return '';
  const cache = CacheService.getScriptCache();
  const cacheKey = 'tr:' + digest_(text);
  const hit = cache.get(cacheKey);
  if (hit !== null) return hit;
  let out;
  try {
    out = decodeEntities_(LanguageApp.translate(text, 'en', 'ja', { contentType: 'text' })).trim();
  } catch (err) {
    console.warn('翻訳に失敗：' + err);
    return '';
  }
  cache.put(cacheKey, out, CACHE_SECONDS);
  return out;
}

function digest_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text, Utilities.Charset.UTF_8)
    .map((b) => ((b + 256) % 256).toString(16).padStart(2, '0'))
    .join('');
}

function decodeEntities_(s) {
  return String(s)
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

// ===================== スラング（Wiktionary） =====================

const POS_HEADINGS = [
  'Noun', 'Verb', 'Adjective', 'Adverb', 'Interjection', 'Phrase', 'Idiom', 'Pronoun', 'Preposition',
  'Conjunction', 'Prepositional phrase', 'Proverb', 'Contraction', 'Particle', 'Determiner', 'Numeral',
  'Abbreviation', 'Initialism', 'Acronym', 'Proper noun', 'Article', 'Prefix', 'Suffix', 'Symbol',
];

const FORM_OF_NAMES = [
  'infl', 'inflection', 'plural', 'past', 'past participle', 'present participle', 'simple past',
  'simple past and past participle', 'third-person singular', 'third person singular', 'ing form',
  'comparative', 'superlative', 'alternative form', 'alternative spelling', 'alt form', 'alt sp',
  'alt spelling', 'misspelling', 'nonstandard spelling', 'nonstandard form', 'pronunciation spelling',
  'eye dialect',
];

/**
 * 単語のスラング・くだけた意味（英語）を最大 2 つ返す。見つからなければ空の配列。
 * 辞書が混んでいて答えてくれないときも、空の配列を返してほかの保存は続ける。
 */
function lookupSlang_(word) {
  const cache = CacheService.getScriptCache();
  const cacheKey = 'wk:' + digest_(word);
  const hit = cache.get(cacheKey);
  if (hit !== null) return JSON.parse(hit);

  const pages = fetchWiktionary_(lemmaCandidates_(word));
  if (pages === null) {
    cache.put(cacheKey, '[]', 600); // 10 分はもう聞きにいかない
    return [];
  }
  let result = slangFromPages_(word, pages);
  if (result.needLemma) {
    const more = fetchWiktionary_([result.needLemma]);
    if (more) {
      Object.keys(more).forEach((k) => (pages[k] = more[k]));
      result = slangFromPages_(word, pages);
    }
  }
  const defs = result.defs || [];
  cache.put(cacheKey, JSON.stringify(defs), CACHE_SECONDS);
  return defs;
}

/** 「ghosted」なら「ghost」も一緒に調べられるように、元の形の候補を作る。 */
function lemmaCandidates_(word) {
  const list = [word];
  const add = (x) => {
    if (x && x.length > 1 && list.indexOf(x) === -1) list.push(x);
  };
  const undouble = (s) => (/([b-df-hj-np-tv-z])\1$/.test(s) ? s.slice(0, -1) : null);
  if (!/\s/.test(word) && word.length > 3) {
    if (/ies$/.test(word) || /ied$/.test(word)) add(word.slice(0, -3) + 'y');
    if (/es$/.test(word)) add(word.slice(0, -2));
    if (/s$/.test(word) && !/ss$/.test(word)) add(word.slice(0, -1));
    if (/ed$/.test(word)) {
      add(word.slice(0, -2));
      add(word.slice(0, -1));
      add(undouble(word.slice(0, -2)));
    }
    if (/ing$/.test(word)) {
      add(word.slice(0, -3));
      add(word.slice(0, -3) + 'e');
      add(undouble(word.slice(0, -3)));
    }
    if (/er$/.test(word)) add(word.slice(0, -2));
    if (/est$/.test(word)) add(word.slice(0, -3));
  }
  return list.slice(0, 8);
}

/** Wiktionary から複数のページの中身を 1 回でもらう。失敗したら null。 */
function fetchWiktionary_(titles) {
  const url =
    'https://en.wiktionary.org/w/api.php?action=query&prop=revisions&rvprop=content&rvslots=main' +
    '&format=json&formatversion=2&redirects=1&titles=' + encodeURIComponent(titles.join('|'));
  let res;
  try {
    res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { 'Api-User-Agent': WIKT_USER_AGENT } });
  } catch (err) {
    console.warn('Wiktionary につながりませんでした：' + err);
    return null;
  }
  if (res.getResponseCode() !== 200) {
    console.warn('Wiktionary の返事：' + res.getResponseCode());
    return null;
  }
  let data;
  try {
    data = JSON.parse(res.getContentText());
  } catch (err) {
    return null;
  }
  const query = data.query || {};
  const byTitle = {};
  (query.pages || []).forEach((p) => {
    const rev = p.revisions && p.revisions[0];
    const content = rev && ((rev.slots && rev.slots.main && rev.slots.main.content) || rev.content);
    byTitle[p.title] = p.missing || !content ? '' : content;
  });
  const hop = {};
  (query.normalized || []).concat(query.redirects || []).forEach((r) => (hop[r.from] = r.to));
  const out = {};
  titles.forEach((t) => {
    let cur = t;
    for (let i = 0; hop[cur] && i < 5; i++) cur = hop[cur];
    out[t] = byTitle[cur] !== undefined ? byTitle[cur] : '';
  });
  return out;
}

function slangFromPages_(word, pages) {
  const senses = parseEnglishSenses_(pages[word] || '');
  let defs = pickSlang_(senses);
  if (defs.length) return { defs };

  // 「ghosted は ghost の過去形」のように別の形のときは、元の形の意味から探す。
  const form = senses.filter((s) => s.formOf)[0];
  if (!form || form.formOf.lemma === word) return { defs: [] };
  const lemma = form.formOf.lemma;
  if (pages[lemma] === undefined) return { defs: [], needLemma: lemma };
  const lemmaSenses = parseEnglishSenses_(pages[lemma]);
  const samePos = lemmaSenses.filter((s) => s.pos === form.pos);
  return { defs: pickSlang_(samePos.length ? samePos : lemmaSenses) };
}

/** Wiktionary の記事から、英語の意味の一覧（品詞・ラベル・説明文）を取り出す。 */
function parseEnglishSenses_(wikitext) {
  const start = /^==\s*English\s*==[ \t]*$/m.exec(wikitext);
  if (!start) return [];
  let section = wikitext.slice(start.index + start[0].length);
  const end = /^==[^=].*==[ \t]*$/m.exec(section);
  if (end) section = section.slice(0, end.index);

  const senses = [];
  const stack = [];
  let pos = '';
  section.split('\n').forEach((line) => {
    const heading = /^(={3,6})\s*(.+?)\s*\1\s*$/.exec(line);
    if (heading) {
      pos = POS_HEADINGS.indexOf(heading[2]) !== -1 ? heading[2] : '';
      stack.length = 0;
      return;
    }
    if (!pos) return;
    const def = /^(#+)\s*(.*)$/.exec(line);
    if (!def || /^[*:]/.test(def[2])) return; // 「#*」「#:」は用例なので飛ばす
    const depth = def[1].length;
    const body = stripLinks_(def[2]);
    const labels = extractLabels_(body);
    stack.length = Math.min(stack.length, depth - 1);
    while (stack.length < depth - 1) stack.push([]);
    const inherited = [].concat.apply([], stack);
    stack.push(labels);
    senses.push({ pos, depth, labels, inherited, text: cleanWikitext_(body), formOf: detectFormOf_(body) });
  });
  return senses;
}

function stripLinks_(s) {
  return s
    .replace(/\[\[([^\[\]|]*)\|([^\[\]]*)\]\]/g, '$2')
    .replace(/\[\[([^\[\]|]*)\]\]/g, (m, target) => target.replace(/#.*$/, ''));
}

function extractLabels_(s) {
  const out = [];
  const re = /\{\{\s*(?:lb|lbl|label|tlb)\s*\|([^{}]*)\}\}/g;
  let m;
  while ((m = re.exec(s))) {
    m[1].split('|').slice(1).forEach((p) => {
      p = p.trim();
      if (p && p !== '_' && p.indexOf('=') === -1) out.push(p);
    });
  }
  return out;
}

function detectFormOf_(s) {
  const re = /\{\{\s*([^|{}]+?)\s*\|([^{}]*)\}\}/g;
  let m;
  while ((m = re.exec(s))) {
    const name = m[1].trim().toLowerCase();
    const base = name.replace(/^en-/, '').replace(/ of$/, '');
    if (FORM_OF_NAMES.indexOf(base) === -1) continue;
    const params = m[2].split('|').filter((p) => !/^\s*[\w-]+\s*=/.test(p)).map((p) => p.trim());
    const lemma = (/^en-/.test(name) ? params[0] : params[1]) || '';
    if (lemma) return { name, lemma: lemma.replace(/#.*$/, '') };
  }
  return null;
}

function cleanWikitext_(s) {
  s = s
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[\s\S]*?<\/ref>/gi, '');
  for (let i = 0; i < 10; i++) {
    const next = s.replace(/\{\{([^{}]*)\}\}/g, (m, inner) => renderTemplate_(inner));
    if (next === s) break;
    s = next;
  }
  s = decodeEntities_(s.replace(/'{2,}/g, '').replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .trim();
  return s.replace(/^[;:,.\s]+/, '');
}

/** よく使われる Wiktionary のテンプレート（{{...}}）を、ふつうの文字に置きかえる。 */
function renderTemplate_(inner) {
  const parts = inner.split('|');
  const name = parts[0].trim().toLowerCase();
  const pos = [];
  const named = {};
  parts.slice(1).forEach((p) => {
    const eq = /^\s*([\w-]+)\s*=([\s\S]*)$/.exec(p);
    if (eq) named[eq[1]] = eq[2].trim();
    else pos.push(p.trim());
  });
  switch (name) {
    case 'l': case 'll': case 'm': case 'l-self': case 'm-self': case 'mention': case 'link':
      return pos[2] || pos[1] || '';
    case 'w': case 'wikipedia': case 'pedia':
      return pos[1] || pos[0] || '';
    case 'n-g': case 'ng': case 'ngd': case 'non-gloss definition': case 'non-gloss': case 'non gloss':
    case 'taxlink': case 'taxfmt': case 'vern':
      return pos[0] || '';
    case 'gl': case 'gloss': case 'sense': case 's':
      return pos[0] ? '(' + pos[0] + ')' : '';
    case 'q': case 'qual': case 'qualifier': case 'i': case 'qf': case 'q-lite':
      return pos.length ? '(' + pos.join(', ') + ')' : '';
    case 'cap':
      return pos[0] ? pos[0].charAt(0).toUpperCase() + pos[0].slice(1) : '';
    case 'circa': case 'circa2': case 'c.': case 'ca':
      return pos[0] ? 'c. ' + pos[0] : '';
  }
  if (/ of$/.test(name)) {
    const lemma = ((/^en-/.test(name) ? pos[0] : pos[1]) || '').replace(/#.*$/, '');
    const label = name.replace(/^en-/, '');
    const gloss = named.t || named.gloss || '';
    return label.charAt(0).toUpperCase() + label.slice(1) + ' ' + lemma + (gloss ? ': ' + gloss : '');
  }
  return ''; // ラベルや注意書きなど、意味の説明に要らないもの
}

/** スラング・くだけた言い方の意味を選ぶ（新しいネットスラングを優先、古い・専門的なものは後回し）。 */
function pickSlang_(senses) {
  const scored = [];
  senses.forEach((s, i) => {
    const labels = s.labels.concat(s.inherited).join(' | ');
    if (!/\b(slang|informal|colloquial|vulgar)\b/i.test(labels)) return;
    if (/\b(obsolete|archaic)\b/i.test(labels)) return;
    if (s.formOf || !s.text || s.text.length < 3) return;
    let score = /\bslang\b/i.test(labels) ? 3 : 2;
    if (/Internet|social media|text messaging|youth|Gen Z|AAVE|MLE/i.test(labels)) score += 2;
    if (/dated|rare|historical|military|prison|police|law enforcement|nautical|graffiti|cleaning|Polari|Cockney|rhyming|criminal|gambling/i.test(labels)) score -= 2;
    scored.push({ score, i, text: s.text });
  });
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  const out = [];
  scored.forEach((x) => {
    let text = x.text;
    if (text.length > 160) {
      // 長い説明は、区切り（; や ,）のところで短くする
      text = text.slice(0, 157);
      const semicolon = text.lastIndexOf('; ');
      const cut = semicolon > 80 ? semicolon : text.lastIndexOf(', ');
      text = (cut > 80 ? text.slice(0, cut) : text).trim() + '…';
    }
    if (out.length < MAX_SLANG && out.indexOf(text) === -1) out.push(text);
  });
  return out;
}
