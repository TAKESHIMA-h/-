// YouTube 単語帳 ― 裏方（スプレッドシートとのやりとり担当）

const TIMEOUT_MS = 45000;
const MENU_ID = 'tangocho-save';

chrome.runtime.onInstalled.addListener((details) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: '単語帳に保存：「%s」',
      contexts: ['selection'],
      documentUrlPatterns: ['https://www.youtube.com/*', 'https://m.youtube.com/*'],
    });
  });
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
});

// ツールバーのアイコンを押したら設定画面を開く
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

// 右クリックメニュー「単語帳に保存」
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab || tab.id === undefined) return;
  chrome.tabs.sendMessage(tab.id, { type: 'saveSelection', selectionText: info.selectionText || '' }, () => {
    void chrome.runtime.lastError; // ページを再読み込みする前は届かないことがある
  });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;
  if (msg.type === 'save') {
    saveWord(msg.data).then(sendResponse);
    return true;
  }
  if (msg.type === 'test') {
    testConnection().then(sendResponse);
    return true;
  }
  if (msg.type === 'openOptions') {
    chrome.runtime.openOptionsPage();
  }
  return false;
});

/** 設定（スプレッドシートのURL）と、このパソコン専用の合言葉を読む。 */
async function getSettings() {
  const settings = await chrome.storage.local.get(['scriptUrl', 'token']);
  if (!settings.token) {
    settings.token = crypto.randomUUID() + '-' + crypto.randomUUID();
    await chrome.storage.local.set({ token: settings.token });
  }
  return settings;
}

async function saveWord(data) {
  const { scriptUrl, token } = await getSettings();
  if (!scriptUrl) {
    return {
      ok: false,
      error: 'no_url',
      message: 'まだ設定が終わっていません。ここをクリックして、スプレッドシートのURLを入れてください。',
    };
  }
  return post(scriptUrl, { ...data, action: 'save', token });
}

async function testConnection() {
  const { scriptUrl, token } = await getSettings();
  if (!scriptUrl) return { ok: false, message: 'URLが入っていません。' };
  return post(scriptUrl, { action: 'ping', token });
}

async function post(url, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow',
      credentials: 'omit',
      signal: controller.signal,
    });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch (err) {
      return explainBadReply(res, text);
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { ok: false, message: '時間がかかりすぎました。少し待ってから、もう一度試してください。' };
    }
    return { ok: false, message: 'スプレッドシートにつながりませんでした。インターネットとURLを確認してください。（' + err.message + '）' };
  } finally {
    clearTimeout(timer);
  }
}

/** スプレッドシートからJSON以外の返事が来たときに、よくある原因を伝える。 */
function explainBadReply(res, text) {
  if (/accounts\.google\.com|ServiceLogin|signin/i.test(res.url + ' ' + text.slice(0, 3000))) {
    return {
      ok: false,
      message: 'スプレッドシートに入れませんでした。デプロイの「アクセスできるユーザー」が「全員」になっているか確認してください。',
    };
  }
  if (res.status === 404) {
    return { ok: false, message: 'URLが見つかりませんでした。最後が「/exec」のURLを、そのまま貼り付けているか確認してください。' };
  }
  if (/doPost/.test(text)) {
    return { ok: false, message: 'スプレッドシートのプログラムが古いようです。コードを貼り直して、もう一度デプロイしてください。' };
  }
  return { ok: false, message: 'スプレッドシートから思わぬ返事が来ました（' + res.status + '）。URLとデプロイの設定を確認してください。' };
}
