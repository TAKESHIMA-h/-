import datetime as dt, json, unittest
import update as u


def series(f, n=1300):
    d0 = dt.date(2020, 1, 1)
    return [((d0 + dt.timedelta(days=i)).isoformat(), f(i)) for i in range(n)]


class T(unittest.TestCase):
    def test_steady_growth(self):
        m = u.metrics(series(lambda i: 100 * 1.1 ** (i / u.YEAR)))
        self.assertAlmostEqual(m["r1"], .1, 6)
        self.assertAlmostEqual(m["cagr5"], .1, 6)
        self.assertEqual(m["maxdd"], 0)
        self.assertEqual(m["hold"]["loss"], 0)

    def test_crash_is_seen(self):
        m = u.metrics(series(lambda i: 100 if i < 900 else 40))
        self.assertAlmostEqual(m["maxdd"], -.6)
        self.assertAlmostEqual(m["hold"]["worst"], -.6)

    def test_score_bounds(self):
        good = {"cagr5": 9, "r1": 9, "vs200": 9, "maxdd": 0}
        bad = {"cagr5": -1, "r1": -1, "vs200": -1, "maxdd": -1}
        self.assertEqual((u.trend_score(good, 0), u.trend_score(bad, 0)), (40, 0))

    def test_grade(self):
        s = {"1": series(lambda i: 100 + i), u.BENCH: series(lambda i: 100)}
        g = u.grade([{"date": s["1"][-30][0], "codes": ["1"]}], s)
        self.assertEqual([x["n"] for x in g], [1, 1, 0, 0])
        self.assertEqual(g[0]["win"], 1)

    def test_future_not_graded(self):
        s = series(lambda i: 100)
        self.assertIsNone(u.ret_after(s, s[-1][0], None))

    def test_yahoo_skips_gaps_and_unfinished_day(self):
        t = int(dt.datetime(2026, 12, 21, tzinfo=dt.timezone.utc).timestamp())
        raw = json.dumps({"chart": {"result": [{"meta": {"gmtoffset": 32400}, "timestamp": [t - 86400, t, t + 86400],
            "indicators": {"quote": [{"close": [10, None, 11]}], "adjclose": [{"adjclose": [5, None, 6]}]}}]}})
        self.assertEqual(u.parse_yahoo(raw, "2026-12-21"), ([("2026-12-20", 5)], [("2026-12-20", 10)]))

    def test_chart_keeps_first_and_last(self):
        c = series(lambda i: i + 1)
        g = u.chart_points(c)
        self.assertEqual((g["p"][0], g["p"][-1], len(g["d"])), (1, 1300, 211 + u.YEAR))

    def test_broken_split_rejected(self):
        t = 1700000000
        raw = json.dumps({"chart": {"result": [{"meta": {}, "timestamp": [t, t + 86400],
            "indicators": {"quote": [{"close": [375, 36.9]}]}}]}})
        with self.assertRaises(ValueError):
            u.parse_yahoo(raw, "2026-12-21")


if __name__ == "__main__":
    unittest.main()
