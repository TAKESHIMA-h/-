// スプレッドシート側のプログラム（Code.gs）のテスト。
//   node youtube-tangocho/tools/test-code-gs.mjs
import assert from 'node:assert/strict';
import { createGas, post, fixturePages } from './fake-gas.mjs';

// Code.gs は別の「世界」（vm）で動くので、配列などは JSON にしてから比べる
const deepEqual = (a, b, m) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), m);

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (err) {
    console.error('  ✗ ' + name);
    throw err;
  }
}

const TOKEN = 'test-token-0123456789abcdef';
const pages = fixturePages();

console.log('辞書（スラング）の読み取り');
{
  const { ctx } = createGas();

  test('salty のスラングの意味が取れる', () => {
    const defs = ctx.pickSlang_(ctx.parseEnglishSenses_(pages.salty));
    assert.equal(defs.length, 1);
    assert.match(defs[0], /^Irritated, annoyed, angry, bitter/);
    assert.doesNotMatch(defs[0], /[\[\]{}]/);
  });

  test('ghost では新しいネットスラングが先に来る', () => {
    const defs = ctx.pickSlang_(ctx.parseEnglishSenses_(pages.ghost));
    assert.equal(defs.length, 2);
    assert.ok(defs.some((d) => /stop communicating/.test(d)), defs.join(' | '));
    assert.ok(!defs.some((d) => /graffiti/i.test(d)), 'graffiti slang should rank low');
  });

  test('ghosted（過去形）は ghost の動詞のスラングを探す', () => {
    const result = ctx.slangFromPages_('ghosted', { ghosted: pages.ghosted, ghost: pages.ghost });
    assert.equal(result.defs.length, 2);
    assert.match(result.defs[0], /^To stop communicating with \(someone\) on social media/);
    assert.match(result.defs[1], /^To kill \(someone\)/);
  });

  test('元の形の記事がまだないときは、もう一度取りにいく合図を出す', () => {
    const result = ctx.slangFromPages_('ghosted', { ghosted: pages.ghosted });
    assert.equal(result.needLemma, 'ghost');
  });

  test('スラングのない言葉では何も出さない', () => {
    deepEqual(ctx.pickSlang_(ctx.parseEnglishSenses_('==English==\n===Adjective===\n# Not [[willing]].\n')), []);
    deepEqual(ctx.pickSlang_(ctx.parseEnglishSenses_('')), []);
  });

  test('ほかの言語の欄は読まない', () => {
    const text = '==English==\n===Noun===\n# A cat.\n\n==French==\n===Noun===\n# {{lb|fr|slang}} A dog.\n';
    deepEqual(ctx.pickSlang_(ctx.parseEnglishSenses_(text)), []);
  });

  test('テンプレートとリンクをふつうの文字にする', () => {
    assert.equal(
      ctx.cleanWikitext_(ctx.stripLinks_("{{lb|en|slang}} [[irritated|Irritated]], {{l|en|annoyed}} {{gl|see {{m|en|ghosting}}}}<!-- x -->")),
      'Irritated, annoyed (see ghosting)'
    );
    assert.equal(ctx.cleanWikitext_("{{cap|coarse}}; ''very'' '''rude'''"), 'Coarse; very rude');
  });

  test('元の形の候補（ghosted → ghost など）', () => {
    assert.ok(ctx.lemmaCandidates_('ghosted').includes('ghost'));
    assert.ok(ctx.lemmaCandidates_('stopped').includes('stop'));
    assert.ok(ctx.lemmaCandidates_('vibes').includes('vibe'));
    assert.ok(ctx.lemmaCandidates_('making').includes('make'));
    assert.ok(ctx.lemmaCandidates_('cries').includes('cry'));
    deepEqual(ctx.lemmaCandidates_('no cap'), ['no cap']);
    assert.ok(ctx.lemmaCandidates_('unbelievably').length <= 8);
  });
}

console.log('選んだ文字の整え方');
{
  const { ctx } = createGas();
  test('前後の記号を取り、小文字にそろえる', () => {
    assert.equal(ctx.normalizeWord_('  Salty, '), 'salty');
    assert.equal(ctx.normalizeWord_('“Figure   it out!”'), 'figure it out');
    assert.equal(ctx.normalizeWord_('ain’t'), "ain't");
    assert.equal(ctx.normalizeWord_('NASA'), 'NASA');
    assert.equal(ctx.normalizeWord_('123'), '');
    assert.equal(ctx.normalizeWord_('=HYPERLINK("x")'), 'hyperlink("x');
  });
  test('時間の表し方', () => {
    assert.equal(ctx.formatTime_(5), '0:05');
    assert.equal(ctx.formatTime_(302), '5:02');
    assert.equal(ctx.formatTime_(3725), '1:02:05');
  });
  test('翻訳の文字化け（&#39; など）を直す', () => {
    assert.equal(ctx.decodeEntities_('it&#39;s &quot;ok&quot; &amp; fine'), 'it\'s "ok" & fine');
  });
}

console.log('スプレッドシートへの書き込み');
{
  const gas = createGas();
  const { ss, log } = gas;
  const video = { videoId: 'abcDEF12345', title: 'How I Learned English in 6 Months', channel: 'English with Kai' };

  test('合言葉がないと断る', () => {
    const res = post(gas, { action: 'ping' });
    assert.equal(res.ok, false);
  });

  test('最初のテストで目次ができ、空のシート1が消える', () => {
    const res = post(gas, { action: 'ping', token: TOKEN });
    assert.equal(res.ok, true);
    assert.equal(res.spreadsheetName, 'テストの単語帳');
    deepEqual(ss.getSheets().map((s) => s.getName()), ['目次']);
  });

  test('別の合言葉からの書き込みは断る', () => {
    const res = post(gas, { action: 'save', token: 'other-token-0123456789', word: 'x', ...video });
    assert.equal(res.ok, false);
    assert.equal(res.error, 'token_mismatch');
  });

  test('単語を保存すると、動画のシートができて1行入る', () => {
    const res = post(gas, { action: 'save', token: TOKEN, word: 'salty,', sentence: "He's still salty about losing the game.", seconds: 302, ...video });
    assert.equal(res.ok, true, res.message);
    assert.equal(res.duplicate, false);
    assert.equal(res.word, 'salty');
    assert.equal(res.meaning, '〔訳〕salty');
    assert.equal(res.slang.length, 1);
    assert.match(res.slang[0], /^〔訳〕Irritated/);
    deepEqual(ss.getSheets().map((s) => s.getName()), ['目次', 'How I Learned English in 6 Mon…']);

    const sheet = ss.getSheets()[1];
    const rows = sheet.dump();
    assert.equal(rows[0][0], '🎬 How I Learned English in 6 Months');
    assert.equal(rows[1][0], 'チャンネル：English with Kai　／　▶ 動画を開く　／　単語：1語');
    deepEqual(rows[3].slice(0, 6), ['単語', '意味', '動画の中の文と訳', '場面', '回数', '検索']);
    const row = rows[4];
    assert.equal(row[0], 'salty');
    assert.match(row[1], /^〔訳〕salty\n💬スラング：〔訳〕Irritated/);
    assert.equal(row[2], "He's still salty about losing the game.\n〔訳〕He's still salty about losing the game.");
    assert.equal(row[3], '▶ 5:02');
    assert.equal(row[4], 1);
    assert.equal(row[5], '🔍');
    assert.equal(row[6], 302);
    assert.equal(row[7], 'salty');
    assert.equal(sheet.peek(5, 4).rich.links[0].url, 'https://www.youtube.com/watch?v=abcDEF12345&t=302s');
    assert.equal(
      sheet.peek(5, 6).rich.links[0].url,
      'https://www.google.com/search?q=' + encodeURIComponent('salty スラング 意味')
    );
    assert.equal(sheet.peek(2, 1).rich.links[0].url, 'https://www.youtube.com/watch?v=abcDEF12345');

    const index = ss.getSheetByName('目次').dump();
    assert.equal(index[3][0], 'How I Learned English in 6 Months');
    assert.equal(index[3][1], 'English with Kai');
    assert.equal(index[3][2], 1);
    assert.equal(Object.prototype.toString.call(index[3][3]), '[object Date]');
    assert.equal(index[3][4], 'abcDEF12345');
    assert.equal(ss.getSheetByName('目次').peek(4, 1).rich.links[0].url, '#gid=' + sheet.getSheetId());
  });

  test('動画の流れの順（時間の早い順）に並ぶ', () => {
    post(gas, { action: 'save', token: TOKEN, word: 'ghosted', sentence: 'She ghosted me after our first date.', seconds: 70, ...video });
    post(gas, { action: 'save', token: TOKEN, word: 'reluctant', sentence: 'I was reluctant to tell him.', seconds: 400, ...video });
    post(gas, { action: 'save', token: TOKEN, word: 'Hello', sentence: 'Hello everyone!', seconds: 3, ...video });
    const rows = ss.getSheets()[1].dump();
    deepEqual(rows.slice(4).map((r) => r[0]), ['hello', 'ghosted', 'salty', 'reluctant']);
    deepEqual(rows.slice(4).map((r) => r[3]), ['▶ 0:03', '▶ 1:10', '▶ 5:02', '▶ 6:40']);
    assert.match(rows[1][0], /単語：4語$/);
    const ghosted = rows.find((r) => r[0] === 'ghosted');
    assert.match(ghosted[1], /💬スラング：〔訳〕To stop communicating.* ／ 〔訳〕To kill/);
    const reluctant = rows.find((r) => r[0] === 'reluctant');
    assert.equal(reluctant[1], '〔訳〕reluctant', 'no slang line when the dictionary has none');
  });

  test('同じ単語をもう一度調べると「回数」が増える（行は増えない）', () => {
    const res = post(gas, { action: 'save', token: TOKEN, word: 'Salty', sentence: 'so salty', seconds: 500, ...video });
    assert.equal(res.ok, true);
    assert.equal(res.duplicate, true);
    assert.equal(res.count, 2);
    const rows = ss.getSheets()[1].dump();
    assert.equal(rows.length, 8);
    assert.equal(rows.find((r) => r[0] === 'salty')[4], 2);
    assert.match(rows[1][0], /単語：4語$/);
  });

  test('2本目の動画は新しいシートになり、目次のいちばん上に来る', () => {
    const second = { videoId: 'zzzYYY98765', title: 'Slang: [Part 1] / Gen Z words?', channel: 'Daily English' };
    post(gas, { action: 'save', token: TOKEN, word: 'lit', sentence: 'That party was lit.', seconds: 12, ...second });
    deepEqual(ss.getSheets().map((s) => s.getName()), ['目次', 'Slang Part 1 Gen Z words', 'How I Learned English in 6 Mon…']);
    let index = ss.getSheetByName('目次').dump();
    deepEqual(index.slice(3).map((r) => r[4]), ['zzzYYY98765', 'abcDEF12345']);

    // 1本目にもう一度保存すると、1本目が上に戻る
    post(gas, { action: 'save', token: TOKEN, word: 'vibe', sentence: 'Good vibe.', seconds: 600, ...video });
    index = ss.getSheetByName('目次').dump();
    deepEqual(index.slice(3).map((r) => r[4]), ['abcDEF12345', 'zzzYYY98765']);
    deepEqual(index.slice(3).map((r) => r[2]), [5, 1]);
  });

  test('同じ単語でも、動画がちがえば別々に保存される', () => {
    const res = post(gas, { action: 'save', token: TOKEN, word: 'salty', sentence: 'salty again', seconds: 20, videoId: 'zzzYYY98765', title: 'x', channel: '' });
    assert.equal(res.duplicate, false);
  });

  test('辞書は単語ごとに1回まで（2回目以降は覚えておいた答えを使う）', () => {
    const before = log.fetches.length;
    post(gas, { action: 'save', token: TOKEN, word: 'ghosted', sentence: 'ghosted again', seconds: 30, videoId: 'zzzYYY98765', title: 'x', channel: '' });
    assert.equal(log.fetches.length, before);
  });

  test('動画のシートを消しても、次に保存したときに作り直す', () => {
    const sheet = ss.getSheetByName('Slang Part 1 Gen Z words');
    ss.deleteSheet(sheet);
    const res = post(gas, { action: 'save', token: TOKEN, word: 'sus', seconds: 40, videoId: 'zzzYYY98765', title: 'x', channel: '' });
    assert.equal(res.ok, true, res.message);
    const recreated = ss.getSheets()[1];
    assert.equal(recreated.dump()[4][0], 'sus');
    assert.equal(ss.getSheetByName('目次').peek(4, 1).rich.links[0].url, '#gid=' + recreated.getSheetId());
  });

  test('文がないときも保存できる', () => {
    const res = post(gas, { action: 'save', token: TOKEN, word: 'chill', sentence: '', seconds: 0, ...video });
    assert.equal(res.ok, true, res.message);
  });

  test('変なデータは断る', () => {
    assert.equal(post(gas, { action: 'save', token: TOKEN, word: '!!!', ...video }).ok, false);
    assert.equal(post(gas, { action: 'save', token: TOKEN, word: 'ok', videoId: '../../x' }).ok, false);
    const out = gas.ctx.doPost({ postData: { contents: 'not json' } });
    assert.equal(JSON.parse(out.getContent()).ok, false);
  });

  test('つなぎ直すと、新しい合言葉を受け付ける', () => {
    gas.ctx.resetConnection();
    assert.equal(post(gas, { action: 'ping', token: 'new-token-0123456789abc' }).ok, true);
    assert.equal(post(gas, { action: 'ping', token: TOKEN }).ok, false);
  });
}

console.log('辞書が混んでいるとき');
{
  const gas = createGas({ wiktionaryStatus: 429 });
  post(gas, { action: 'ping', token: TOKEN });
  test('スラングなしで、ふつうに保存できる', () => {
    const res = post(gas, { action: 'save', token: TOKEN, word: 'salty', sentence: 'so salty', seconds: 5, videoId: 'abcDEF12345', title: 't', channel: '' });
    assert.equal(res.ok, true, res.message);
    deepEqual(res.slang, []);
    assert.equal(gas.ss.getSheets()[1].dump()[4][1], '〔訳〕salty');
  });
  test('しばらくは辞書に聞きにいかない', () => {
    const before = gas.log.fetches.length;
    post(gas, { action: 'save', token: TOKEN, word: 'salty', seconds: 9, videoId: 'abcDEF12345', title: 't', channel: '' });
    assert.equal(gas.log.fetches.length, before);
  });
}

console.log(`\n${passed} 件のテストに通りました`);
