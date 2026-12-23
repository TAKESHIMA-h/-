#!/usr/bin/env python3
"""株価とニュースを取り直し、採点して index.html を作る。標準ライブラリだけで動く。

使い方: python3 update.py            … 取得して作り直す
        python3 update.py --no-fetch … 前回の data.json の株価を使って画面だけ作り直す
"""
import bisect, datetime as dt, json, statistics, sys
import urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
JST = dt.timezone(dt.timedelta(hours=9))
BENCH = "1348.T"  # TOPIX連動ETF。1306と1475はYahoo側の分割調整が壊れている日があるので使わない
YEAR = 245        # 東証の1年の営業日数の目安


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def parse_yahoo(raw, today):
    """[(日付, 配当込みの調整後終値)] と [(日付, 画面に出す終値)] を返す。取引中の値は使わない。"""
    res = json.loads(raw)["chart"]["result"][0]
    ind = res["indicators"]
    close = ind["quote"][0]["close"]
    adj = ind.get("adjclose", [{}])[0].get("adjclose") or close
    off = res["meta"].get("gmtoffset", 32400)
    rows = {}
    for t, a, c in zip(res["timestamp"], adj, close):
        d = dt.datetime.fromtimestamp(t + off, dt.timezone.utc).date().isoformat()
        if a and c and d <= today:
            rows[d] = (a, c)
    days = sorted(rows)
    # 値幅制限があるので1日でこれほど動くことはまずない。分割調整の誤りとみなして使わない
    for a, b in zip(days, days[1:]):
        if not .6 < rows[b][0] / rows[a][0] < 1.67:
            raise ValueError(f"{b} の値が不自然に飛んでいる")
    return [(d, rows[d][0]) for d in days], [(d, rows[d][1]) for d in days]


def fetch_series(sym, today):
    q = urllib.parse.quote(sym)
    return parse_yahoo(get(f"https://query1.finance.yahoo.com/v8/finance/chart/{q}?range=10y&interval=1d"), today)


def parse_live(raw):
    """今の値段、前の日の終値、今日の5分ごとの値動き。worker.src.js の live() と同じ形にする。"""
    res = json.loads(raw)["chart"]["result"][0]
    m = res["meta"]
    ps = res["indicators"]["quote"][0].get("close") or []
    return {"p": m["regularMarketPrice"], "prev": m["previousClose"], "t": m["regularMarketTime"],
            "pts": [[t, x] for t, x in zip(res.get("timestamp") or [], ps) if x]}


def fetch_live(sym):
    q = urllib.parse.quote(sym)
    return parse_live(get(f"https://query1.finance.yahoo.com/v8/finance/chart/{q}?range=1d&interval=5m"))


def chart_points(c):
    """折れ線グラフ用。直近1年は毎日、それより前は5営業日ごと。日付は1970年からの日数。"""
    old, new = c[:-YEAR], c[-YEAR:]
    pts = old[::5] + new
    epoch = dt.date(1970, 1, 1)
    return {"d": [(dt.date.fromisoformat(d) - epoch).days for d, _ in pts], "p": [round(x, 1) for _, x in pts]}


def fetch_news(q, n=3):
    url = "https://news.google.com/rss/search?" + urllib.parse.urlencode(
        {"q": q + " when:7d", "hl": "ja", "gl": "JP", "ceid": "JP:ja"})
    out = []
    for it in ET.fromstring(get(url)).iter("item"):
        link = it.findtext("link", "")
        if link.startswith("https://"):
            out.append({"t": it.findtext("title", ""), "u": link, "d": it.findtext("pubDate", "")[5:16]})
        if len(out) == n:
            break
    return out


def metrics(s):
    """調整後終値の列から長期の指標を出す。"""
    p = [x for _, x in s]
    if len(p) < YEAR * 2:
        raise ValueError("株価の履歴が2年未満")
    peak, dd = p[0], 0.0
    for x in p:
        peak = max(peak, x)
        dd = min(dd, x / peak - 1)
    hold = sorted(p[i + YEAR] / p[i] - 1 for i in range(len(p) - YEAR))
    q = lambda f: hold[round(f * (len(hold) - 1))]
    n = min(len(p) - 1, YEAR * 5)
    return {
        "r1": p[-1] / p[-1 - YEAR] - 1,
        "cagr5": (p[-1] / p[-1 - n]) ** (YEAR / n) - 1,
        "maxdd": dd,
        "vs200": p[-1] / statistics.fmean(p[-200:]) - 1,
        "from_high": p[-1] / max(p) - 1,
        "hold": {"worst": hold[0], "q1": q(.25), "med": q(.5), "q3": q(.75), "best": hold[-1],
                 "loss": sum(h < 0 for h in hold) / len(hold)},
        "years": round(len(p) / YEAR, 1),
    }


def clamp(x):
    return max(0.0, min(1.0, x))


def trend_score(m, bench_r1):
    """株価の40点。長期の伸び・市場より強いか・上向きか・暴落の浅さを10点ずつ。"""
    return round(10 * clamp(m["cagr5"] / .25)
                 + 10 * clamp((m["r1"] - bench_r1 + .2) / .4)
                 + 10 * clamp((m["vs200"] + .1) / .2)
                 + 10 * clamp((m["maxdd"] + .7) / .5), 1)


def rank(themes, prices, bench_r1):
    rows = []
    for t in themes:
        m = prices.get(t["code"])
        ts = trend_score(m, bench_r1) if m and bench_r1 is not None else None
        rows.append({**t, "evidence": sum(t["s"]), "trend": ts, "m": m,
                     "score": round(sum(t["s"]) + (ts or 0), 1)})
    rows.sort(key=lambda r: (-r["score"], r["code"]))
    return rows[:10]


def ret_after(s, day, n):
    """day以前で最後の終値から、n営業日後(Noneなら最新)までの上昇率。まだ来ていなければNone。"""
    i = bisect.bisect_right([d for d, _ in s], day) - 1
    if i < 0:
        return None
    j = len(s) - 1 if n is None else i + n
    return s[j][1] / s[i][1] - 1 if i < j < len(s) else None


def grade(log, series):
    """過去の予想を、同じ日に市場全体を買った場合と比べて答え合わせする。"""
    out = []
    bench = series.get(BENCH)
    if not bench:
        return None
    for label, n in (("最新まで", None), ("1か月後", 20), ("3か月後", 61), ("1年後", YEAR)):
        pairs = []
        for e in log:
            b = ret_after(bench, e["date"], n)
            for c in e["codes"]:
                r = ret_after(series[c], e["date"], n) if c in series else None
                if r is not None and b is not None:
                    pairs.append((r, b))
        out.append({"label": label, "n": len(pairs),
                    "avg": statistics.fmean(r for r, _ in pairs) if pairs else None,
                    "bench": statistics.fmean(b for _, b in pairs) if pairs else None,
                    "win": sum(r > b for r, b in pairs) / len(pairs) if pairs else None})
    return out


def load(name, default):
    f = HERE / name
    return json.loads(f.read_text("utf-8")) if f.exists() else default


def dump(name, obj):
    (HERE / name).write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n", "utf-8")


def main():
    now = dt.datetime.now(JST)
    # 引け(15:30)前に動かしたときは、前日までの終値だけを使う
    today = (now.date() if now.hour >= 16 else now.date() - dt.timedelta(days=1)).isoformat()
    research, old = load("research.json", None), load("data.json", {})
    log = load("history.json", [])
    if "--no-fetch" in sys.argv:
        prices, bench, market = old.get("prices", {}), old.get("bench"), old.get("market", {})
        news, graded, errors = old.get("news", {}), old.get("graded"), old.get("errors", [])
        updated, charts, live = old.get("updated"), load("charts.json", {}), old.get("live", {})
    else:
        prices, market, news, series, errors, charts, live = {}, {}, {}, {}, [], {}, {}
        codes = {t["code"] for t in research["themes"]} | {c for e in log for c in e["codes"]}
        syms = [BENCH, "^N225", "JPY=X"] + [c + ".T" for c in sorted(codes)]
        pool = ThreadPoolExecutor(4)
        jobs = [(sym, pool.submit(fetch_series, sym, today)) for sym in syms]
        ljobs = [(sym, pool.submit(fetch_live, sym)) for sym in syms]
        njobs = [(t["id"], pool.submit(fetch_news, t["name"].split("(")[0])) for t in research["themes"]]
        for sym, job in jobs:
            try:
                s, closes = job.result()
                close = closes[-1][1]
                key = sym[:-2] if sym.endswith(".T") and sym != BENCH else sym
                series[key] = s
                if sym in ("^N225", "JPY=X"):
                    market[sym] = {"close": close, "date": s[-1][0], "r1": s[-1][1] / s[-1 - YEAR][1] - 1}
                else:
                    prices[key] = {**metrics(s), "close": close, "date": s[-1][0]}
                    if sym != BENCH:
                        charts[key] = chart_points(closes)
            except Exception as e:  # 1銘柄の失敗で全体を止めない。画面には「取得できず」と出す
                errors.append(f"{sym}: {type(e).__name__}: {e}")
        for sym, job in ljobs:
            try:
                live[sym] = job.result()
            except Exception as e:
                errors.append(f"live {sym}: {type(e).__name__}: {e}")
        for tid, job in njobs:
            try:
                news[tid] = job.result()
            except Exception as e:
                errors.append(f"news {tid}: {type(e).__name__}: {e}")
        bench = prices.pop(BENCH, None)
        graded = None
        updated = now.strftime("%Y-%m-%d %H:%M")
    top = rank(research["themes"], prices, bench["r1"] if bench else None)
    if "--no-fetch" not in sys.argv:
        # 全銘柄そろった日だけ予想を記録する。同じ日の記録は後から書き換えない
        day = bench["date"] if bench else None
        if day and all(r["m"] for r in top) and day not in {e["date"] for e in log}:
            log.append({"date": day, "codes": [r["code"] for r in top], "scores": [r["score"] for r in top]})
            dump("history.json", log)
        graded = grade(log, series)
    data = {"updated": updated, "prices": prices, "bench": bench, "market": market,
            "news": news, "graded": graded, "live": live, "errors": errors}
    dump("data.json", data)
    (HERE / "charts.json").write_text(json.dumps(charts, separators=(",", ":")) + "\n", "utf-8")
    view = {k: research[k] for k in ("researched_on", "summary", "macro", "events")}
    view.update(updated=updated, bench=bench, market=market, news=news, graded=graded, top=top, live=live, bsym=BENCH,
                charts={r["code"]: charts[r["code"]] for r in top if r["code"] in charts},
                log=[{"date": e["date"], "codes": e["codes"]} for e in log])
    blob = json.dumps(view, ensure_ascii=False).replace("<", "\\u003c")
    html = (HERE / "template.html").read_text("utf-8")
    assert html.count("/*DATA*/null") == 1
    page = html.replace("/*DATA*/null", blob)
    (HERE / "index.html").write_text(page, "utf-8")
    # Cloudflare Workersに置く版。同じ画面に、20秒ごとの株価の取り次ぎを足したもの
    syms = [r["code"] + ".T" for r in top] + ["^N225", "JPY=X", BENCH]
    src = (HERE / "worker.src.js").read_text("utf-8")
    (HERE / "worker.js").write_text(src.replace("/*SYMS*/[]", json.dumps(syms)).replace('/*PAGE*/""', json.dumps(page, ensure_ascii=False)), "utf-8")
    for i, r in enumerate(top, 1):
        print(i, r["code"], r["name"], r["score"], f"(根拠{r['evidence']} 株価{r['trend']})")
    print("取得エラー:", *(errors or ["なし"]), sep="\n  ")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
