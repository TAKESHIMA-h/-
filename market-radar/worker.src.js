// 画面と、株価の取り次ぎ(/api/live)だけを返す Cloudflare Worker。銘柄は固定で、外から指定できない。
const SYMS = /*SYMS*/[];
const PAGE = /*PAGE*/"";

async function live(sym) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=5m`,
    { headers: { "User-Agent": "Mozilla/5.0" }, cf: { cacheTtl: 15, cacheEverything: true } });
  if (!r.ok) throw new Error(`${sym} ${r.status}`);
  const x = (await r.json()).chart.result[0], ps = x.indicators.quote[0].close || [];
  return { p: x.meta.regularMarketPrice, prev: x.meta.previousClose, t: x.meta.regularMarketTime,
    pts: (x.timestamp || []).map((t, i) => [t, ps[i]]).filter(a => a[1]) };
}

export default {
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/api/live") {
      const got = await Promise.allSettled(SYMS.map(live)), out = {};
      got.forEach((g, i) => { if (g.status === "fulfilled") out[SYMS[i]] = g.value; });
      const ok = Object.keys(out).length > 0;
      return Response.json(out, { status: ok ? 200 : 502, headers: { "Cache-Control": ok ? "public, max-age=10" : "no-store" } });
    }
    if (path !== "/") return new Response("Not found", { status: 404 });
    return new Response(PAGE, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Robots-Tag": "noindex" } });
  },
};
