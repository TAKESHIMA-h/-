import { describe, expect, it } from "vitest";
import type { CalendarEvent, CalendarRule, FixedCost, Subscription } from "@/lib/types";
import {
  buildCalendarTxs,
  calendarItems,
  eventAmount,
  matchRule,
  monthlyEquivalent,
  payDateFor,
  planScheduleChanges,
  recurringOccurrences,
  subscriptionCharges,
} from "@/lib/calc/schedule";
import { makeDefaultCalendarRules } from "@/lib/defaults";
import { summarizeMonth } from "@/lib/calc/ledger";
import { accounts, appData, settingsFor } from "./helpers";

const T0 = "2026-12-01T00:00:00.000Z";

function recurring(p: Partial<FixedCost>): FixedCost {
  return {
    id: "fc1",
    createdAt: T0,
    updatedAt: T0,
    deletedAt: null,
    name: "家賃",
    category: "rent",
    amount: 26000,
    dayOfMonth: 25,
    accountId: "acc",
    startMonth: "2026-12",
    endMonth: null,
    active: true,
    ...p,
  };
}

function sub(p: Partial<Subscription>): Subscription {
  return {
    id: "s1",
    createdAt: T0,
    updatedAt: T0,
    deletedAt: null,
    name: "動画配信",
    price: 990,
    billing: "monthly",
    startDate: "2026-06-15",
    nextRenewalDate: "2026-12-15",
    accountId: "acc",
    status: "active",
    cancelledAt: null,
    category: "subscription",
    autoRenew: true,
    budgetMode: "social",
    autoConfirm: true,
    memo: "",
    ...p,
  };
}

const ACC = accounts();
const RULES = makeDefaultCalendarRules({ cash: ACC.cash.id, main: ACC.main.id }, T0);
const rule = (name: string, patch: Partial<CalendarRule> = {}): CalendarRule => ({ ...RULES.find((r) => r.name === name)!, ...patch });

let evSeq = 0;
function ev(summary: string, start: string, end: string, patch: Partial<CalendarEvent> = {}): CalendarEvent {
  const id = `e${++evSeq}`;
  return {
    id: `cal1::${id}`,
    calendarId: "cal1",
    eventId: id,
    summary,
    allDay: false,
    startDate: start.slice(0, 10),
    start,
    end,
    recurringEventId: null,
    updated: T0,
    fetchedAt: T0,
    ...patch,
  };
}
/** 漁港 6:30〜14:30（日本時間） */
const fishing = (date: string) => ev("漁港", `${date}T06:30:00+09:00`, `${date}T14:30:00+09:00`);

const googleWith = (ids: string[]) => ({
  google: {
    clientId: "x",
    connected: true,
    calendars: ids.map((id) => ({ id, summary: id, color: null, primary: false, selected: true })),
    lastSyncAt: null,
    lastError: null,
    syncIntervalMinutes: 15,
  },
});

describe("recurring items", () => {
  it("creates one occurrence per month with deterministic ids and clamps to the month end", () => {
    const occ = recurringOccurrences(recurring({ dayOfMonth: 31 }), "2026-12-01", "2027-03-31");
    expect(occ.map((o) => o.id)).toEqual(["fx-fc1-2026-12", "fx-fc1-2027-01", "fx-fc1-2027-02", "fx-fc1-2027-03"]);
    expect(occ.map((o) => o.date)).toEqual(["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31"]);
  });

  it("supports every-two-months, yearly and custom intervals", () => {
    const bi = recurringOccurrences(recurring({ frequency: "bimonthly", startMonth: "2027-01", dayOfMonth: 10 }), "2026-12-01", "2027-08-31");
    expect(bi.map((o) => o.date)).toEqual(["2027-01-10", "2027-03-10", "2027-05-10", "2027-07-10"]);
    const yearly = recurringOccurrences(recurring({ frequency: "yearly", startMonth: "2026-04", dayOfMonth: 1 }), "2026-12-01", "2028-12-31");
    expect(yearly.map((o) => o.date)).toEqual(["2027-04-01", "2028-04-01"]);
    const every3w = recurringOccurrences(
      recurring({ frequency: "custom", interval: 3, intervalUnit: "week", startDate: "2026-12-04" }),
      "2026-12-10",
      "2027-01-31",
    );
    expect(every3w.map((o) => o.date)).toEqual(["2026-12-25", "2027-01-15"]);
    expect(every3w[0].id).toBe("fx-fc1-2026-12-25");
  });

  it("supports daily and weekly items within the start and end dates", () => {
    const weekly = recurringOccurrences(recurring({ frequency: "weekly", startDate: "2026-12-07", endDate: "2026-12-28" }), "2026-12-01", "2027-01-31");
    expect(weekly.map((o) => o.date)).toEqual(["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"]);
    const daily = recurringOccurrences(recurring({ frequency: "daily", startDate: "2026-12-30" }), "2026-12-01", "2027-01-02");
    expect(daily).toHaveLength(4);
  });

  it("skips inactive and deleted items and respects the end month", () => {
    expect(recurringOccurrences(recurring({ active: false }), "2026-12-01", "2027-12-31")).toHaveLength(0);
    expect(recurringOccurrences(recurring({ deletedAt: T0 }), "2026-12-01", "2027-12-31")).toHaveLength(0);
    expect(recurringOccurrences(recurring({ endMonth: "2027-02" }), "2026-12-01", "2027-12-31")).toHaveLength(3);
  });
});

describe("subscriptions", () => {
  it("charges on each renewal date from the next renewal on", () => {
    const c = subscriptionCharges(sub({ nextRenewalDate: "2027-01-31" }), "2026-12-01", "2027-04-30");
    expect(c.map((o) => o.date)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(c[0].id).toBe("sb-s1-2027-01-31");
  });

  it("charges yearly plans once a year and converts them to a monthly reference amount", () => {
    const y = sub({ billing: "yearly", price: 5900, nextRenewalDate: "2027-03-01" });
    expect(subscriptionCharges(y, "2026-12-01", "2028-12-31").map((o) => o.date)).toEqual(["2027-03-01", "2028-03-01"]);
    expect(monthlyEquivalent(y)).toBe(492);
  });

  it("stops charging after cancellation or at the end of a non-renewing plan", () => {
    expect(subscriptionCharges(sub({ status: "cancelled", cancelledAt: "2027-02-10" }), "2026-12-01", "2027-06-30").map((o) => o.date)).toEqual([
      "2026-12-15",
      "2027-01-15",
    ]);
    expect(subscriptionCharges(sub({ autoRenew: false }), "2026-12-01", "2027-06-30")).toHaveLength(0);
  });
});

describe("calendar rules", () => {
  it("uses only the highest priority rule when several rules match", () => {
    const e = fishing("2027-01-09");
    e.summary = "漁港 → ララコープ";
    expect(matchRule(e, RULES)?.name).toBe("漁港");
    expect(matchRule(e, [rule("漁港", { priority: 50 }), rule("ララコープ日野")])?.name).toBe("ララコープ日野");
  });

  it("matches full-width and case differences, exact matches and selected calendars", () => {
    expect(matchRule(ev("ｕｂｅｒ 配達", "2027-01-09T18:00:00+09:00", "2027-01-09T21:00:00+09:00"), RULES)?.name).toBe("Uber Eats");
    const exact = rule("漁港", { match: "exact" });
    expect(matchRule(ev("漁港の打ち合わせ", "2027-01-09T10:00:00+09:00", "2027-01-09T11:00:00+09:00"), [exact])).toBeNull();
    expect(matchRule(ev(" 漁港 ", "2027-01-09T10:00:00+09:00", "2027-01-09T11:00:00+09:00"), [exact])?.name).toBe("漁港");
    expect(matchRule(fishing("2027-01-09"), [rule("漁港", { calendarIds: ["other"] })])).toBeNull();
    // 例のルール（飲み会など）は最初は無効
    expect(matchRule(ev("飲み会", "2027-01-09T19:00:00+09:00", "2027-01-09T21:00:00+09:00"), RULES)).toBeNull();
  });

  it("computes 9,600 yen per fishing shift, or 7,200 yen hourly with an unpaid 2-hour break", () => {
    const e = fishing("2027-01-09");
    expect(eventAmount(e, rule("漁港")).amount).toBe(9600);
    expect(eventAmount(e, rule("漁港", { amountMode: "hourly" }))).toMatchObject({ amount: 7200, paidHours: 6 });
    expect(eventAmount(e, rule("漁港", { amountMode: "hourly", unpaidBreakMinutes: 0 })).amount).toBe(9600);
    expect(eventAmount(e, rule("漁港"), { id: e.id, amount: 8000, excluded: false, updatedAt: T0 })).toMatchObject({ amount: 8000, reason: "override" });
  });

  it("cannot compute hourly pay until the hourly rate is set", () => {
    const e = ev("ララコープ日野", "2027-01-12T09:00:00+09:00", "2027-01-12T13:00:00+09:00");
    expect(eventAmount(e, rule("ララコープ日野"))).toMatchObject({ amount: null, paidHours: 4, reason: "missing" });
    expect(eventAmount(e, rule("ララコープ日野", { hourlyRate: 1100 })).amount).toBe(4400);
  });

  it("works out the payday from the work date", () => {
    expect(payDateFor("2027-01-09", { mode: "same_day" })).toBe("2027-01-09");
    // 月末締め・翌月25日払い
    expect(payDateFor("2027-01-31", { mode: "monthly", closingDay: 0, payDay: 25, monthOffset: 1 })).toBe("2027-02-25");
    // 15日締め・当月25日払い：16日以降は翌月25日
    expect(payDateFor("2027-01-15", { mode: "monthly", closingDay: 15, payDay: 25, monthOffset: 0 })).toBe("2027-01-25");
    expect(payDateFor("2027-01-16", { mode: "monthly", closingDay: 15, payDay: 25, monthOffset: 0 })).toBe("2027-02-25");
    // 週払い（月曜日）：月曜の勤務は翌週の月曜
    expect(payDateFor("2027-01-11", { mode: "weekly", weekday: 1 })).toBe("2027-01-18");
    expect(payDateFor("2027-01-09", { mode: "weekly", weekday: 1 })).toBe("2027-01-11");
  });
});

describe("calendar-based planned income", () => {
  const settings = { ...settingsFor({ setupDate: "2026-12-01" }), ...googleWith(["cal1"]) };

  it("adds 9,600 yen per fishing shift: 2 shifts = 19,200, 3 shifts = 28,800", () => {
    const events = [fishing("2027-01-09"), fishing("2027-01-16"), fishing("2027-01-23")];
    const data = appData({ settings, accounts: ACC.list, calendarRules: RULES, calendarEvents: events });
    const changes = planScheduleChanges(data, "2026-12-20", T0);
    const fish = changes.filter((t) => t.incomeSource === "fishing_port");
    expect(fish.map((t) => [t.date, t.amount, t.status])).toEqual([
      ["2027-01-09", 9600, "planned"],
      ["2027-01-16", 9600, "planned"],
      ["2027-01-23", 9600, "planned"],
    ]);
    expect(fish[0].accountId).toBe(ACC.cash.id);
    expect(fish.slice(0, 2).reduce((s, t) => s + t.amount, 0)).toBe(19200);
    expect(fish.reduce((s, t) => s + t.amount, 0)).toBe(28800);
    // 予定は実績（確定済みの収入）には入らない
    expect(summarizeMonth(changes, "2027-01", settings).income).toBe(0);
  });

  it("groups shifts paid on the same payday into one planned salary", () => {
    const events = [
      ev("ララコープ日野", "2027-01-12T09:00:00+09:00", "2027-01-12T13:00:00+09:00"),
      ev("ララコープ日野", "2027-01-19T09:00:00+09:00", "2027-01-19T14:00:00+09:00"),
      ev("ララコープ日野", "2027-02-02T09:00:00+09:00", "2027-02-02T13:00:00+09:00"),
    ];
    const rules = RULES.map((r) => (r.name === "ララコープ日野" ? { ...r, hourlyRate: 1100 } : r));
    const items = calendarItems({ settings, calendarRules: rules, calendarEvents: events, calendarOverrides: [] });
    const txs = buildCalendarTxs(items, ACC.main.id, T0);
    expect(txs.map((t) => [t.date, t.amount, t.hours])).toEqual([
      ["2027-02-25", 9900, 9],
      ["2027-03-25", 4400, 4],
    ]);
    expect(txs[0].memo).toBe("ララコープ日野 2回（1/12・1/19勤務分）");
    expect(txs[0].calendarEventIds).toHaveLength(2);
  });

  it("follows calendar changes and deletions but never touches confirmed records", () => {
    const a = fishing("2027-01-09");
    const b = fishing("2027-01-16");
    const base = appData({ settings, accounts: ACC.list, calendarRules: RULES, calendarEvents: [a, b] });
    const first = planScheduleChanges(base, "2026-12-20", T0);
    const fishA = first.find((t) => t.date === "2027-01-09")!;
    const fishB = first.find((t) => t.date === "2027-01-16")!;
    // A は実績として確定済み。B の予定はカレンダーから削除された
    const confirmedA = { ...fishA, status: "confirmed" as const, amount: 9000 };
    const next = planScheduleChanges({ ...base, transactions: [confirmedA, fishB], calendarEvents: [] }, "2027-01-10", T0);
    expect(next.find((t) => t.id === fishA.id)).toBeUndefined();
    expect(next.find((t) => t.id === fishB.id)?.deletedAt).not.toBeNull();
  });

  it("can exclude a single event or change its amount", () => {
    const a = fishing("2027-01-09");
    const b = fishing("2027-01-16");
    const data = appData({
      settings,
      accounts: ACC.list,
      calendarRules: RULES,
      calendarEvents: [a, b],
      calendarOverrides: [
        { id: a.id, amount: null, excluded: true, updatedAt: T0 },
        { id: b.id, amount: 8000, excluded: false, updatedAt: T0 },
      ],
    });
    const fish = planScheduleChanges(data, "2026-12-20", T0).filter((t) => t.incomeSource === "fishing_port");
    expect(fish.map((t) => [t.date, t.amount])).toEqual([["2027-01-16", 8000]]);
  });

  it("ignores events from calendars that are not selected", () => {
    const data = appData({
      settings: { ...settings, ...googleWith([]) },
      accounts: ACC.list,
      calendarRules: RULES,
      calendarEvents: [fishing("2027-01-09")],
    });
    expect(planScheduleChanges(data, "2026-12-20", T0).filter((t) => t.calendarRuleId)).toHaveLength(0);
  });
});

describe("planned and actual records stay separate", () => {
  const settings = settingsFor({ setupDate: "2026-12-01" });

  it("auto-confirms only items that allow it, once the date comes", () => {
    const rent = recurring({ autoConfirm: true, autoConfirmFrom: "2026-12-01", accountId: ACC.main.id });
    const elec = recurring({ id: "fc2", name: "電気代", category: "electricity", amount: 3600, variable: true, accountId: ACC.main.id });
    const data = appData({ settings, accounts: ACC.list, fixedCosts: [rent, elec] });
    const changes = planScheduleChanges(data, "2026-12-26", T0);
    const dec = changes.filter((t) => t.period === "2026-12");
    expect(dec.find((t) => t.fixedCostId === "fc1")).toMatchObject({ status: "confirmed", autoConfirmed: true, plannedAmount: 26000 });
    expect(dec.find((t) => t.fixedCostId === "fc2")).toMatchObject({ status: "planned" });
    // 二度目は何も変わらない
    expect(planScheduleChanges({ ...data, transactions: changes }, "2026-12-26", T0)).toHaveLength(0);
  });

  it("does not auto-confirm dates before auto-confirm was turned on", () => {
    const rent = recurring({ autoConfirm: true, autoConfirmFrom: "2027-01-01", accountId: ACC.main.id });
    const changes = planScheduleChanges(appData({ settings, accounts: ACC.list, fixedCosts: [rent] }), "2027-01-26", T0);
    expect(changes.find((t) => t.period === "2026-12")?.status).toBe("planned");
    expect(changes.find((t) => t.period === "2027-01")?.status).toBe("confirmed");
  });

  it("does not overwrite a planned record the user edited or past months' planned amounts", () => {
    const rent = recurring({ accountId: ACC.main.id });
    const data = appData({ settings, accounts: ACC.list, fixedCosts: [rent] });
    const first = planScheduleChanges(data, "2026-12-10", T0);
    const edited = first.map((t) => (t.period === "2027-02" ? { ...t, amount: 30000, userEdited: true } : t));
    const raised = { ...rent, amount: 28000 };
    const next = planScheduleChanges({ ...data, fixedCosts: [raised], transactions: edited }, "2027-01-05", T0);
    const all = new Map([...edited, ...next].map((t) => [t.id, t]));
    expect(all.get("fx-fc1-2026-12")?.amount).toBe(26000);
    expect(all.get("fx-fc1-2027-01")?.amount).toBe(28000);
    expect(all.get("fx-fc1-2027-02")?.amount).toBe(30000);
  });

  it("puts subscription charges into the social budget or keeps them as a separate fixed cost", () => {
    const data = appData({ settings, accounts: ACC.list, subscriptions: [sub({ accountId: ACC.main.id }), sub({ id: "s2", budgetMode: "fixed", accountId: ACC.main.id })] });
    const changes = planScheduleChanges(data, "2026-12-15", T0);
    const dec = changes.filter((t) => t.period === "2026-12");
    expect(dec.map((t) => [t.subscriptionId, t.dailyBudgetKey, t.status])).toEqual([
      ["s1", "social", "confirmed"],
      ["s2", "none", "confirmed"],
    ]);
  });
});
