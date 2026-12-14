// 拡張機能を本物の Chromium に入れて、YouTube そっくりのページで Alt + E を押すテスト。
// スプレッドシートの代わりに、Code.gs を動かす小さなサーバーを立てる。
//   node youtube-tangocho/tools/test-extension.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createGas } from './fake-gas.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const here = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_SRC = path.join(here, '..', 'extension');
const SHOTS = process.env.SHOTS_DIR || '';

// ---------- スプレッドシートの代わり（Apps Script と同じく、POST のあと別のURLへ転送する） ----------
const gas = createGas();
const replies = new Map();
let replyId = 0;
let posts = 0;
const server = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*' };
  if (req.method === 'POST' && req.url.startsWith('/macros/s/TEST/exec')) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      posts++;
      const out = gas.ctx.doPost({ postData: { contents: body } });
      const id = String(++replyId);
      replies.set(id, out.getContent());
      res.writeHead(302, { ...cors, Location: '/echo?id=' + id });
      res.end();
    });
    return;
  }
  if (req.method === 'GET' && req.url.startsWith('/echo')) {
    const id = new URL(req.url, 'http://x').searchParams.get('id');
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(replies.get(id) || '{}');
    return;
  }
  res.writeHead(404, cors);
  res.end('not found');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const SCRIPT_URL = `http://127.0.0.1:${server.address().port}/macros/s/TEST/exec`;

// ---------- テスト用に、手元のサーバーにもつなげる拡張機能のコピーを作る ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tangocho-'));
const extDir = path.join(tmp, 'extension');
fs.cpSync(EXTENSION_SRC, extDir, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
manifest.host_permissions.push('http://127.0.0.1/*');
fs.writeFileSync(path.join(extDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

const YOUTUBE_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>(3) How I Learned English in 6 Months - YouTube</title>
<style>
  body { font: 16px/1.6 sans-serif; margin: 0; display: flex; gap: 24px; padding: 24px; background: #fff; }
  ytd-watch-metadata, ytd-engagement-panel-section-list-renderer, ytd-transcript-segment-renderer,
  ytd-channel-name, ytd-video-owner-renderer, yt-formatted-string { display: block; }
  #left { width: 640px; } video { width: 640px; height: 300px; background: #000; display: block; }
  ytd-engagement-panel-section-list-renderer { width: 420px; border: 1px solid #ddd; border-radius: 12px; padding: 8px 12px; }
  .segment { display: flex; gap: 16px; padding: 6px 0; } .segment-timestamp { color: #065fd4; width: 48px; }
</style></head>
<body>
  <div id="left">
    <video></video>
    <ytd-watch-metadata>
      <div id="title"><h1><yt-formatted-string>How I Learned English in 6 Months</yt-formatted-string></h1></div>
      <div id="owner"><ytd-video-owner-renderer><ytd-channel-name><yt-formatted-string id="text"><a href="/@kai">English with Kai</a></yt-formatted-string></ytd-channel-name></ytd-video-owner-renderer></div>
      <div id="description"><span id="desc">In this video I talk about how I learned English. It was not easy at all, honestly. Some idioms were really tricky, and I had to look up a lot of words while watching shows every single day for months.</span></div>
    </ytd-watch-metadata>
  </div>
  <ytd-engagement-panel-section-list-renderer target-id="engagement-panel-searchable-transcript">
    <div id="segments-container">
      <ytd-transcript-segment-renderer><div class="segment" role="button"><div class="segment-start-offset"><div class="segment-timestamp">1:10</div></div><yt-formatted-string class="segment-text">so she ghosted me</yt-formatted-string></div></ytd-transcript-segment-renderer>
      <ytd-transcript-segment-renderer><div class="segment" role="button"><div class="segment-start-offset"><div class="segment-timestamp">1:13</div></div><yt-formatted-string class="segment-text">after our first date.</yt-formatted-string></div></ytd-transcript-segment-renderer>
      <ytd-transcript-segment-renderer><div class="segment" role="button"><div class="segment-start-offset"><div class="segment-timestamp">5:02</div></div><yt-formatted-string class="segment-text">He's still salty about losing the game.</yt-formatted-string></div></ytd-transcript-segment-renderer>
    </div>
  </ytd-engagement-panel-section-list-renderer>
</body></html>`;

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (err) {
    console.error('  ✗ ' + name);
    throw err;
  }
}

const context = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1200, height: 760 },
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
});

try {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker');
  const extensionId = new URL(worker.url()).host;

  // インストール直後に設定画面が自動で開くはず
  await new Promise((r) => setTimeout(r, 800));
  const optionsUrl = `chrome-extension://${extensionId}/options.html`;

  console.log('設定画面');
  const options = context.pages().find((p) => p.url() === optionsUrl) || (await context.newPage());
  await test('インストールすると設定画面が開く', async () => {
    assert.equal(options.url(), optionsUrl);
  });
  await test('形のちがうURLには注意を出す', async () => {
    await options.fill('#url', 'https://example.com/hello');
    await options.click('#save');
    assert.match(await options.textContent('#status'), /URLの形がちがう/);
    await options.fill('#url', 'https://script.google.com/macros/s/AKfycbx123/dev');
    await options.click('#save');
    assert.match(await options.textContent('#status'), /「\/dev」のURLは使えません/);
  });
  if (SHOTS) await options.screenshot({ path: path.join(SHOTS, 'options.png') });

  await test('テストでスプレッドシートにつながる', async () => {
    await worker.evaluate((url) => chrome.storage.local.set({ scriptUrl: url }), SCRIPT_URL);
    const res = await options.evaluate(() => chrome.runtime.sendMessage({ type: 'test' }));
    assert.equal(res.ok, true, res.message);
    assert.equal(res.spreadsheetName, 'テストの単語帳');
    assert.deepEqual(gas.ss.getSheets().map((s) => s.getName()), ['目次']);
  });

  console.log('YouTube のページ');
  await context.route('https://www.youtube.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: YOUTUBE_PAGE })
  );
  const page = await context.newPage();
  await page.goto('https://www.youtube.com/watch?v=abcDEF12345&list=x');
  await page.waitForFunction(() => window.__ytTangochoLoaded === undefined || true);
  await page.waitForTimeout(500);

  const toastText = () => page.locator('#yt-tangocho-toast').innerText();
  const waitToast = (re) =>
    page.waitForFunction(
      (src) => {
        const el = document.querySelector('#yt-tangocho-toast.yt-tangocho-show');
        return el && new RegExp(src).test(el.innerText);
      },
      re.source,
      { timeout: 15000 }
    );
  const selectWord = (text, word) =>
    page.evaluate(
      ([t, w]) => {
        const el = [...document.querySelectorAll('.segment-text, #desc')].find((e) => e.textContent.includes(t));
        const node = el.firstChild;
        const i = node.textContent.indexOf(w);
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + w.length);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      },
      [text, word]
    );

  await test('単語を選ばずに Alt + E を押すと、選び方を教える', async () => {
    await page.evaluate(() => window.getSelection().removeAllRanges());
    await page.keyboard.press('Alt+KeyE');
    await waitToast(/単語が選ばれていません/);
  });

  await test('文字起こしの単語をダブルクリック → Alt + E で保存される', async () => {
    const box = await page.evaluate(() => {
      const node = [...document.querySelectorAll('.segment-text')].find((e) => e.textContent.includes('salty')).firstChild;
      const i = node.textContent.indexOf('salty');
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + 5);
      const r = range.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    await page.mouse.dblclick(box.x, box.y);
    assert.match(await page.evaluate(() => window.getSelection().toString()), /^salty\s*$/);
    await page.keyboard.press('Alt+KeyE');
    await waitToast(/保存しました/);
    const text = await toastText();
    assert.match(text, /salty ＝ 〔訳〕salty/);
    assert.match(text, /💬スラング：〔訳〕Irritated/);
    if (SHOTS) {
      await page.waitForTimeout(400); // 表示のアニメーションが終わるのを待つ
      await page.screenshot({ path: path.join(SHOTS, 'toast-salty.png') });
    }

    const sheet = gas.ss.getSheets()[1];
    const row = sheet.dump()[4];
    assert.equal(row[0], 'salty');
    assert.match(row[2], /^He's still salty about losing the game\.\n/);
    assert.equal(row[3], '▶ 5:02');
    assert.match(sheet.dump()[0][0], /How I Learned English in 6 Months/);
    assert.match(sheet.dump()[1][0], /English with Kai/);
  });

  await test('短い字幕は、次の字幕とつなげて文にする', async () => {
    await selectWord('so she ghosted me', 'ghosted');
    await page.keyboard.press('Alt+KeyE');
    await waitToast(/保存しました/);
    assert.match(await toastText(), /💬スラング：〔訳〕To stop communicating/);
    const rows = gas.ss.getSheets()[1].dump();
    const ghosted = rows.find((r) => r[0] === 'ghosted');
    assert.match(ghosted[2], /^so she ghosted me after our first date\.\n/);
    assert.equal(ghosted[3], '▶ 1:10');
    assert.deepEqual(rows.slice(4).map((r) => r[0]), ['ghosted', 'salty']);
  });

  await test('同じ単語をもう一度保存すると「○回目」と出る', async () => {
    await selectWord('salty', 'salty');
    await page.keyboard.press('Alt+KeyE');
    await waitToast(/前にも調べた単語です（2回目）/);
  });

  await test('説明欄で選んだ熟語も、その1文といっしょに保存される', async () => {
    await selectWord('Some idioms', 'look up');
    await page.keyboard.press('Alt+KeyE');
    await waitToast(/保存しました/);
    const row = gas.ss.getSheets()[1].dump().find((r) => r[0] === 'look up');
    assert.match(row[2], /^Some idioms were really tricky, and I had to look up a lot of words/);
    assert.doesNotMatch(row[2], /^In this video/);
  });

  await test('長すぎる選び方は断る（スプレッドシートには送らない）', async () => {
    const before = posts;
    await selectWord('Some idioms', 'Some idioms were really tricky, and I had');
    await page.keyboard.press('Alt+KeyE');
    await waitToast(/長すぎます/);
    assert.equal(posts, before);
  });

  await test('右クリックメニューからでも保存できる', async () => {
    await selectWord('after our first date', 'date');
    // 右クリックメニューを押したときと同じ知らせを、開いているタブに送る
    await worker.evaluate(async () => {
      for (const tab of await chrome.tabs.query({})) {
        chrome.tabs.sendMessage(tab.id, { type: 'saveSelection', selectionText: 'date' }, () => void chrome.runtime.lastError);
      }
    });
    await waitToast(/保存しました/);
    assert.ok(gas.ss.getSheets()[1].dump().some((r) => r[0] === 'date'));
  });

  await test('URLが未設定なら、お知らせを押すと設定画面が開く', async () => {
    await worker.evaluate(() => chrome.storage.local.remove('scriptUrl'));
    await selectWord('salty', 'game');
    await page.keyboard.press('Alt+KeyE');
    await waitToast(/まだ設定が終わっていません/);
    const before = context.pages().length;
    await page.click('#yt-tangocho-toast');
    await page.waitForTimeout(800);
    assert.ok(context.pages().length > before || context.pages().some((p) => p.url() === optionsUrl));
    await worker.evaluate((url) => chrome.storage.local.set({ scriptUrl: url }), SCRIPT_URL);
  });

  await test('YouTube のふつうの操作のじゃまをしない（Alt なしの E キー）', async () => {
    const seen = await page.evaluate(() => {
      let got = false;
      window.addEventListener('keydown', (e) => { if (e.code === 'KeyE') got = true; });
      return new Promise((r) => setTimeout(() => r(got), 50));
    });
    assert.equal(seen, false);
    await page.evaluate(() => {
      window.__eSeen = false;
      window.addEventListener('keydown', (e) => { if (e.code === 'KeyE' && !e.altKey) window.__eSeen = true; });
    });
    await page.keyboard.press('KeyE');
    assert.equal(await page.evaluate(() => window.__eSeen), true);
  });

  if (SHOTS) {
    fs.writeFileSync(path.join(SHOTS, 'sheet.json'), JSON.stringify(gas.ss.getSheets().map((s) => ({ name: s.getName(), rows: s.dump() })), null, 2));
  }
  console.log(`\n${passed} 件のテストに通りました`);
} finally {
  await context.close();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
