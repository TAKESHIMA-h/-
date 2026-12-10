/*
 * ワーホリ資金プランナー サービスワーカー
 * - アプリ本体（HTML/JS/CSS/フォント）をキャッシュしてオフラインでも起動できるようにする
 * - 家計データは IndexedDB にあり、ここでは扱わない。外部への送信もしない
 * - Google カレンダー連携（別のサイトへのアクセス）はキャッシュせず、そのまま通す
 */
const VERSION = "v3.1";
const CACHE = `wh-planner-${VERSION}`;
const PAGES = [
  "/",
  "/add/",
  "/transactions/",
  "/budget/",
  "/goals/",
  "/analysis/",
  "/income/",
  "/assets/",
  "/simulation/",
  "/settings/",
  "/setup/",
  "/reconcile/",
  "/recurring/",
  "/subscriptions/",
  "/calendar/",
  "/import/",
  "/manifest.webmanifest",
  "/favicon.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => Promise.all(PAGES.map((p) => cache.add(p).catch(() => undefined))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("wh-planner-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // ハッシュ付きの静的ファイルはキャッシュ優先
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/") || /\.(woff2?|png|svg)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // ページ・RSC データはネットワーク優先（オフライン時はキャッシュ）
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: req.mode !== "navigate" ? false : true }).then(
          (hit) => hit || (req.mode === "navigate" ? caches.match("/") : Response.error()),
        ),
      ),
  );
});
