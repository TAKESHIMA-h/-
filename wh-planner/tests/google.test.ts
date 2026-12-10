import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchCalendarData, fetchCalendarList, syncRange, toCalendarEvent } from "@/lib/google/calendar";
import { forecastMonth } from "@/lib/calc/forecast";
import { plannedCoveredByActual } from "@/lib/calc/match";
import { defaultGoogleSettings } from "@/lib/defaults";
import { accounts, appData, income, settingsFor } from "./helpers";

const ACC = accounts();
const NOW = "2026-12-10T00:00:00.000Z";

afterEach(() => vi.unstubAllGlobals());

function stubFetch(routes: Record<string, unknown[]>) {
  const calls: string[] = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(url);
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    const key = Object.keys(routes).find((k) => url.includes(k));
    const pages = key ? routes[key] : null;
    if (!pages) return new Response(JSON.stringify({ error: { message: "not found" } }), { status: 404 });
    const u = new URL(url);
    const page = Number(u.searchParams.get("pageToken") ?? 0);
    const body = { ...(pages[page] as object), ...(page + 1 < pages.length ? { nextPageToken: String(page + 1) } : {}) };
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

describe("google calendar events", () => {
  it("converts timed and all-day events to JST dates and skips cancelled ones", () => {
    const timed = toCalendarEvent(
      { id: "e1", summary: "漁港", start: { dateTime: "2026-12-11T21:30:00Z" }, end: { dateTime: "2026-12-12T05:30:00Z" }, updated: "x" },
      "primary",
      NOW,
    );
    // 日本時間では12/12 6:30〜14:30
    expect(timed).toMatchObject({ id: "primary::e1", startDate: "2026-12-12", allDay: false, start: "2026-12-11T21:30:00Z" });
    const allDay = toCalendarEvent({ id: "e2", summary: "旅行", start: { date: "2026-12-20" }, end: { date: "2026-12-21" } }, "primary", NOW);
    expect(allDay).toMatchObject({ startDate: "2026-12-20", allDay: true, start: null, end: null });
    expect(toCalendarEvent({ id: "e3", status: "cancelled", start: { date: "2026-12-20" } }, "primary", NOW)).toBeNull();
  });

  it("reads from two months before the start date to the end of the schedule window", () => {
    const s = settingsFor({ setupDate: "2026-12-01", departureDate: "2028-04-01" });
    expect(syncRange(s, "2026-12-10")).toEqual({ from: "2026-09-30", to: "2028-04-30" });
  });

  it("selects only the primary calendar the first time and keeps earlier choices later", async () => {
    stubFetch({
      "/users/me/calendarList": [
        { items: [{ id: "work", summary: "バイト" }] },
        { items: [{ id: "me@example.com", summary: "me@example.com", primary: true, backgroundColor: "#0b8043" }] },
      ],
    });
    const first = await fetchCalendarList("tok", []);
    expect(first.map((c) => [c.id, c.selected])).toEqual([
      ["me@example.com", true],
      ["work", false],
    ]);
    const again = await fetchCalendarList("tok", [{ ...first[1], selected: true }, { ...first[0], selected: false }]);
    expect(again.map((c) => [c.id, c.selected])).toEqual([
      ["me@example.com", false],
      ["work", true],
    ]);
  });

  it("reads every page of events for the selected calendars only, using read-only GET requests", async () => {
    const calls = stubFetch({
      "/users/me/calendarList": [{ items: [{ id: "a", summary: "A", primary: true }, { id: "b", summary: "B" }] }],
      "/calendars/a/events": [
        { items: [{ id: "1", summary: "漁港", start: { date: "2026-12-12" } }] },
        { items: [{ id: "2", summary: "漁港", start: { date: "2026-12-19" } }, { id: "3", status: "cancelled", start: { date: "2026-12-26" } }] },
      ],
    });
    const g = { ...defaultGoogleSettings(), connected: true };
    const r = await fetchCalendarData("tok", g, settingsFor({ departureDate: "2028-04-01" }), "2026-12-10");
    expect(r.calendarIds).toEqual(["a"]);
    expect(r.events.map((e) => e.id)).toEqual(["a::1", "a::2"]);
    expect(calls.some((u) => u.includes("/calendars/b/"))).toBe(false);
    const ev = new URL(calls.find((u) => u.includes("/events"))!);
    expect(ev.searchParams.get("singleEvents")).toBe("true");
    expect(ev.searchParams.get("timeMin")).toBe("2026-09-30T00:00:00+09:00");
  });
});

describe("double counting with manual entries", () => {
  it("does not count a planned shift again when the same income was entered by hand", () => {
    const settings = settingsFor({ setupDate: "2026-12-01" });
    const planned = [
      income("2026-12-05", 9600, ACC.cash.id, { status: "planned", calendarRuleId: "r", id: "p1" }),
      income("2026-12-06", 9600, ACC.cash.id, { status: "planned", calendarRuleId: "r", id: "p2" }),
    ];
    const manual = income("2026-12-05", 9600, ACC.cash.id, { id: "m1" });
    const txs = [...planned, manual];
    expect([...plannedCoveredByActual(txs, planned)]).toEqual(["p1"]);
    const f = forecastMonth(appData({ settings, transactions: txs }), "2026-12", "2026-12-10");
    // 手入力の9,600 ＋ まだの予定9,600（同じ日の予定は数えない）
    expect(f.bySource.fishing_port.amount).toBeGreaterThanOrEqual(19200);
    expect(f.bySource.fishing_port.actual).toBe(9600);
    expect(f.bySource.fishing_port.planned).toBe(9600);
  });
});
