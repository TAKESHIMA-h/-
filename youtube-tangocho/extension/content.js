// YouTube 単語帳 ― YouTube のページの中で動く部分
// 選んだ単語・動画の中の文・場面の時間・動画のタイトルを集めて、裏方（background.js）に渡す。
(() => {
  if (window.__ytTangochoLoaded) return;
  window.__ytTangochoLoaded = true;

  const MAX_WORDS = 6;
  const MAX_CHARS = 60;
  const TIME_AT_START = /^\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?!\d)/;

  // ---------- きっかけ：Alt + E と 右クリックメニュー ----------

  window.addEventListener(
    'keydown',
    (e) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.code !== 'KeyE') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) saveSelection('');
    },
    true
  );

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'saveSelection') saveSelection(msg.selectionText || '');
  });

  // ---------- 保存 ----------

  function saveSelection(fallbackText) {
    const sel = window.getSelection();
    const word = cleanWord((sel && sel.toString()) || fallbackText || '');
    if (!word) {
      toast('error', '単語が選ばれていません', '文字起こしの単語をダブルクリックで選んでから、Alt + E を押してください。');
      return;
    }
    if (!/[A-Za-z]/.test(word)) {
      toast('error', '英語の単語を選んでください', '');
      return;
    }
    if (word.length > MAX_CHARS || word.split(' ').length > MAX_WORDS) {
      toast('error', '選んだところが長すぎます', MAX_WORDS + '語までにしてください。');
      return;
    }
    const videoId = getVideoId();
    if (!videoId) {
      toast('error', '動画のページで使ってください', '');
      return;
    }

    const context = getContext(sel, word);
    const data = {
      word,
      sentence: context.sentence,
      seconds: context.seconds,
      videoId,
      title: getTitle(),
      channel: getChannel(),
    };

    toast('loading', '保存中…', word);
    try {
      chrome.runtime.sendMessage({ type: 'save', data }, (res) => {
        if (chrome.runtime.lastError) {
          toast('error', '拡張機能とつながりませんでした', 'このページを再読み込み（F5）してから、もう一度試してください。');
          return;
        }
        showResult(res);
      });
    } catch (err) {
      toast('error', '拡張機能が新しくなりました', 'このページを再読み込み（F5）してから、もう一度試してください。');
    }
  }

  function showResult(res) {
    if (!res || !res.ok) {
      const openSettings = res && res.error === 'no_url' ? () => chrome.runtime.sendMessage({ type: 'openOptions' }) : null;
      toast('error', '保存できませんでした', (res && res.message) || '原因がわかりませんでした。', openSettings);
      return;
    }
    const lines = [res.word + ' ＝ ' + res.meaning];
    if (res.slang && res.slang.length) lines.push('💬スラング：' + res.slang.join(' ／ '));
    toast('success', res.duplicate ? '前にも調べた単語です（' + res.count + '回目）' : '✓ 保存しました', lines.join('\n'));
  }

  // ---------- 選んだ文字・動画の情報を読む ----------

  function cleanWord(raw) {
    return String(raw)
      .replace(/[‘’ʼ`´]/g, "'")
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
  }

  function getVideoId() {
    try {
      const url = new URL(location.href);
      const v = url.searchParams.get('v');
      if (v && /^[\w-]{6,20}$/.test(v)) return v;
      const m = url.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{6,20})/);
      return m ? m[1] : '';
    } catch (err) {
      return '';
    }
  }

  function getTitle() {
    if (!location.pathname.startsWith('/shorts/')) {
      for (const selector of ['ytd-watch-metadata h1', 'h1.ytd-watch-metadata', '#title h1', 'h1.title']) {
        const el = document.querySelector(selector);
        const text = el && el.textContent.replace(/\s+/g, ' ').trim();
        if (text) return text;
      }
    }
    return document.title.replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube\s*$/, '').trim();
  }

  function getChannel() {
    const selectors = [
      'ytd-watch-metadata ytd-channel-name a',
      '#owner ytd-channel-name a',
      'ytd-video-owner-renderer ytd-channel-name a',
      'ytd-channel-name a',
    ];
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      const text = el && el.textContent.replace(/\s+/g, ' ').trim();
      if (text) return text;
    }
    return '';
  }

  /** 単語が出てきた文と、その場面の時間（秒）を探す。 */
  function getContext(sel, word) {
    const video = document.querySelector('video');
    const now = video && isFinite(video.currentTime) ? Math.max(0, Math.floor(video.currentTime) - 2) : 0;
    let el = null;
    if (sel && sel.rangeCount) {
      const node = sel.getRangeAt(0).commonAncestorContainer;
      el = node && (node.nodeType === 1 ? node : node.parentElement);
    }
    if (!el) return { sentence: '', seconds: now };

    // ① 右側の「文字起こし」の中で選んだとき
    const segment = findSegment(el);
    if (segment) {
      // 字幕の1行が短くて文の途中なら、前後の行とつなげる（「.」などで終わっている行とはつなげない）
      let text = segmentText(segment);
      const next = siblingSegment(segment, 1);
      if (wordCount(text) < 8 && next && !endsSentence(text)) text = text + ' ' + segmentText(next);
      const prev = siblingSegment(segment, -1);
      const prevText = prev ? segmentText(prev) : '';
      if (wordCount(text) < 8 && prevText && !endsSentence(prevText)) text = prevText + ' ' + text;
      const seconds = segmentSeconds(segment);
      return { sentence: pickSentence(text, word), seconds: seconds === null ? now : seconds };
    }

    // ② 動画の上の字幕で選んだとき
    const caption = el.closest('.ytp-caption-window-container, .caption-window');
    if (caption) return { sentence: pickSentence(caption.innerText || caption.textContent, word), seconds: now };

    // ③ そのほか（説明欄など）
    const block = el.closest('p, li, yt-formatted-string, yt-attributed-string, span, div') || el;
    return { sentence: pickSentence(block.innerText || block.textContent || '', word), seconds: now };
  }

  function findSegment(el) {
    const direct = el.closest('ytd-transcript-segment-renderer, transcript-segment-view-model');
    if (direct) return direct;
    // YouTube の画面の作りが変わったとき用：先頭に「0:12」のような時間が付いたまとまりを探す
    const panel = el.closest('ytd-engagement-panel-section-list-renderer, [target-id*="transcript"], [class*="transcript" i]');
    if (!panel) return null;
    let cur = el;
    for (let i = 0; i < 6 && cur && cur !== panel; i++, cur = cur.parentElement) {
      const text = (cur.innerText || cur.textContent || '').trim();
      if (TIME_AT_START.test(text) && text.length < 500) return cur;
    }
    return null;
  }

  function segmentSeconds(segment) {
    const stamp = segment.querySelector('.segment-timestamp, [class*="timestamp" i]');
    const text = (stamp && stamp.textContent) || segment.innerText || segment.textContent || '';
    const m = text.match(TIME_AT_START);
    if (!m) return null;
    return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }

  function segmentText(segment) {
    const body = segment.querySelector('.segment-text, [class*="segment-text" i]');
    const text = (body && body.textContent) || segment.innerText || segment.textContent || '';
    return text.replace(TIME_AT_START, '').replace(/\s+/g, ' ').trim();
  }

  function siblingSegment(segment, dir) {
    let cur = segment;
    for (let i = 0; i < 5; i++) {
      cur = dir > 0 ? cur.nextElementSibling : cur.previousElementSibling;
      if (!cur) return null;
      if (cur.tagName === segment.tagName) return cur;
    }
    return null;
  }

  function endsSentence(text) {
    return /[.!?]["'”’)\]]?$/.test(text.trim());
  }

  function wordCount(text) {
    return text ? text.split(/\s+/).filter(Boolean).length : 0;
  }

  /** 文がいくつかあるときは、単語が入っている1文だけを取り出す。 */
  function pickSentence(text, word) {
    text = String(text || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    const lower = word.toLowerCase();
    const sentences = text.match(/[^.!?]+[.!?]*["'”’)\]]?/g) || [text];
    if (sentences.length > 1) {
      const hit = sentences.find((s) => s.toLowerCase().includes(lower));
      if (hit && hit.trim().length <= 300 && wordCount(hit) >= 3) return hit.trim();
    }
    if (text.length <= 220) return text;
    const i = text.toLowerCase().indexOf(lower);
    if (i < 0) return text.slice(0, 220).trim() + '…';
    const start = Math.max(0, i - 100);
    const end = Math.min(text.length, i + lower.length + 100);
    return (start > 0 ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '');
  }

  // ---------- 右下に出るお知らせ ----------

  let toastEl = null;
  let hideTimer = null;

  function toast(kind, title, body, onClick) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.id = 'yt-tangocho-toast';
      toastEl.setAttribute('role', 'status');
    }
    const parent = document.fullscreenElement || document.body || document.documentElement;
    if (toastEl.parentNode !== parent) parent.appendChild(toastEl);

    toastEl.className = 'yt-tangocho-' + kind;
    toastEl.textContent = '';
    const titleEl = document.createElement('div');
    titleEl.className = 'yt-tangocho-title';
    titleEl.textContent = title;
    toastEl.appendChild(titleEl);
    if (body) {
      const bodyEl = document.createElement('div');
      bodyEl.className = 'yt-tangocho-body';
      bodyEl.textContent = body;
      toastEl.appendChild(bodyEl);
    }
    toastEl.onclick = () => {
      if (onClick) onClick();
      hide();
    };
    void toastEl.offsetWidth; // アニメーションをやり直すため
    toastEl.classList.add('yt-tangocho-show');

    clearTimeout(hideTimer);
    if (kind !== 'loading') hideTimer = setTimeout(hide, kind === 'error' ? 8000 : 5000);
  }

  function hide() {
    if (toastEl) toastEl.classList.remove('yt-tangocho-show');
  }
})();
