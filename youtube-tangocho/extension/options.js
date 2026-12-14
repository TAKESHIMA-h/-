// YouTube 単語帳 ― 設定画面

const URL_PATTERN = /^https:\/\/script\.google\.com\/(?:a\/macros\/[^/]+|macros)\/s\/[\w-]+\/(exec|dev)\/?$/;

const urlInput = document.getElementById('url');
const saveButton = document.getElementById('save');
const statusEl = document.getElementById('status');

chrome.storage.local.get('scriptUrl').then(({ scriptUrl }) => {
  if (scriptUrl) urlInput.value = scriptUrl;
});

saveButton.addEventListener('click', saveAndTest);
urlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') saveAndTest();
});

async function saveAndTest() {
  const url = urlInput.value.trim();
  const m = url.match(URL_PATTERN);
  if (!m) {
    show('error', '✗ URLの形がちがうようです。「https://script.google.com/macros/s/」で始まり「/exec」で終わるURLを貼り付けてください。');
    return;
  }
  if (m[1] === 'dev') {
    show('error', '✗ 最後が「/dev」のURLは使えません。「デプロイ」→「新しいデプロイ」で出てくる、最後が「/exec」のURLを使ってください。');
    return;
  }

  await chrome.storage.local.set({ scriptUrl: url });
  saveButton.disabled = true;
  show('busy', 'テスト中…（10秒くらいかかることがあります）');
  try {
    const res = await chrome.runtime.sendMessage({ type: 'test' });
    if (res && res.ok) {
      show(
        'ok',
        '✓ つながりました！ スプレッドシート「' + res.spreadsheetName + '」に保存されます。\n' +
          'YouTube を開いて試してみてください（開いていた YouTube のページは再読み込みしてください）。'
      );
    } else {
      show('error', '✗ ' + ((res && res.message) || 'つながりませんでした。'));
    }
  } catch (err) {
    show('error', '✗ ' + err.message);
  } finally {
    saveButton.disabled = false;
  }
}

function show(kind, text) {
  statusEl.className = kind;
  statusEl.textContent = text;
}
