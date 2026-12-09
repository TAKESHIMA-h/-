import { describe, expect, it } from "vitest";
import Dexie from "dexie";
import {
  allottedThrough,
  baseBudgetOn,
  dailyBudgetKeyOf,
  dailyBudgetStatus,
  dailyBudgetStatuses,
  monthlyAllotment,
} from "@/lib/calc/daily-budget";
import { DEFAULT_DAILY_BUDGETS } from "@/lib/constants";
import { daysInMonth, todayISO } from "@/lib/calc/dates";
import { summarizeMonth } from "@/lib/calc/ledger";
import { computeSnapshot } from "@/lib/calc/snapshot";
import { buildAdvice } from "@/lib/calc/advice";
import { monthlyReport } from "@/lib/calc/report";
import { migrateSettings } from "@/lib/defaults";
import { AppDB, DB_NAME } from "@/lib/db/db";
import { parseBackup } from "@/lib/db/backup";
import { saveDailyBudgets, ValidationError } from "@/lib/db/repo";
import { setDB } from "@/lib/db/db";
import { accounts, appData, expense, income, settingsFor } from "./helpers";
import type { Settings } from "@/lib/types";

const FOOD = DEFAULT_DAILY_BUDGETS.food;
const SOCIAL = DEFAULT_DAILY_BUDGETS.social;
const { cash, main } = accounts();
const s = settingsFor({ setupDate: "2026-12-01" });
const food = (date: string, amount: number, patch = {}) => expense(date, amount, cash.id, { category: "food", ...patch });
const social = (date: string, amount: number, patch = {}) => expense(date, amount, cash.id, { category: "social", ...patch });

describe("daily budget allotment", () => {
  it("gives food 1,000 yen a day but never more than 30,000 yen a month", () => {
    expect(allottedThrough(FOOD, "2027-01", 30)).toBe(30000);
    expect(baseBudgetOn(FOOD, "2027-01", 30)).toBe(1000);
    expect(baseBudgetOn(FOOD, "2027-01", 31)).toBe(0); // 31日目は付与しない
    expect(monthlyAllotment(FOOD, "2027-01")).toBe(30000);
    expect(monthlyAllotment(FOOD, "2027-04")).toBe(30000); // 30日
    expect(monthlyAllotment(FOOD, "2027-02")).toBe(28000); // 28日（1日1,000円が基本）
    expect(monthlyAllotment(FOOD, "2028-02")).toBe(29000); // うるう年
  });

  it("spreads 35,000 yen over each month without rounding errors", () => {
    for (const month of ["2027-02", "2028-02", "2027-04", "2027-01"]) {
      const dim = daysInMonth(month);
      const bases = Array.from({ length: dim }, (_, i) => baseBudgetOn(SOCIAL, month, i + 1));
      expect(bases.reduce((a, b) => a + b, 0)).toBe(35000);
      const lo = Math.floor(35000 / dim);
      for (const b of bases) expect(b === lo || b === lo + 1).toBe(true);
    }
    expect(baseBudgetOn(SOCIAL, "2027-04", 1)).toBe(1166);
    expect(baseBudgetOn(SOCIAL, "2027-02", 1)).toBe(1250);
  });

  it("assigns each category to at most one budget", () => {
    expect(dailyBudgetKeyOf(s, "food")).toBe("food");
    expect(dailyBudgetKeyOf(s, "dining")).toBe("food");
    expect(dailyBudgetKeyOf(s, "social")).toBe("social");
    expect(dailyBudgetKeyOf(s, "other")).toBe("social");
    expect(dailyBudgetKeyOf(s, "rent")).toBeNull();
    expect(dailyBudgetKeyOf(s, "wh_prep")).toBeNull();
  });
});

describe("carry-over", () => {
  it("carries unused budget to the next day (example: +600 yen)", () => {
    const d = dailyBudgetStatus(s, [food("2027-01-01", 400)], "2027-01-02", "food");
    expect(d).toMatchObject({ base: 1000, carryIn: 600, available: 1600, todaySpent: 0, todayRemaining: 1600 });
    expect(d.monthSpent).toBe(400);
    expect(d.monthRemaining).toBe(29600);
  });

  it("subtracts overspending from the next day's budget", () => {
    const d = dailyBudgetStatus(s, [food("2027-01-01", 1500)], "2027-01-02", "food");
    expect(d).toMatchObject({ carryIn: -500, available: 500, todayRemaining: 500 });
    const today = dailyBudgetStatus(s, [food("2027-01-01", 1500)], "2027-01-01", "food");
    expect(today).toMatchObject({ available: 1000, todaySpent: 1500, todayRemaining: -500 });
  });

  it("follows the formula every day, including days the app was not opened", () => {
    const txs = [food("2027-01-01", 300), food("2027-01-03", 2000), food("2027-01-06", 800)];
    const d = dailyBudgetStatus(s, txs, "2027-01-06", "food");
    expect(d.days).toHaveLength(6);
    for (let i = 0; i < d.days.length; i++) {
      const day = d.days[i];
      expect(day.available).toBe(day.carryIn + day.base);
      expect(day.carryOut).toBe(day.available - day.spent);
      if (i > 0) expect(day.carryIn).toBe(d.days[i - 1].carryOut);
    }
    expect(d.carryIn).toBe(5000 - 2300);
    expect(d.available).toBe(3700);
    expect(d.todayRemaining).toBe(2900);
  });

  it("recalculates when a past expense is edited or deleted", () => {
    const big = food("2027-01-03", 2000);
    const txs = [food("2027-01-01", 300), big];
    expect(dailyBudgetStatus(s, txs, "2027-01-06", "food").carryIn).toBe(2700);
    const edited = [txs[0], { ...big, amount: 500 }];
    expect(dailyBudgetStatus(s, edited, "2027-01-06", "food").carryIn).toBe(4200);
    const deleted = [txs[0], { ...big, deletedAt: "2027-01-06T00:00:00.000Z" }];
    expect(dailyBudgetStatus(s, deleted, "2027-01-06", "food").carryIn).toBe(4700);
  });

  it("keeps food and social independent", () => {
    const txs = [food("2027-01-01", 5000), social("2027-01-01", 100)];
    const all = dailyBudgetStatuses(s, txs, "2027-01-02");
    expect(all.food.carryIn).toBe(-4000);
    expect(all.social.carryIn).toBe(baseBudgetOn(SOCIAL, "2027-01", 1) - 100);
    expect(all.social.available).toBe(allottedThrough(SOCIAL, "2027-01", 2) - 100);
  });

  it("counts only confirmed living expenses of the budget's categories", () => {
    const txs = [
      food("2027-01-01", 100),
      expense("2027-01-01", 200, cash.id, { category: "dining" }),
      food("2027-01-01", 9999, { status: "planned" }),
      food("2027-01-01", 9999, { deletedAt: "2027-01-01T00:00:00.000Z" }),
      expense("2027-01-01", 9999, cash.id, { category: "rent" }),
      expense("2027-01-01", 9999, cash.id, { category: "fuel", businessSource: "uber_eats" }),
      income("2027-01-01", 9999, cash.id),
    ];
    const all = dailyBudgetStatuses(s, txs, "2027-01-01");
    expect(all.food.todaySpent).toBe(300);
    expect(all.social.todaySpent).toBe(0);
  });
});

describe("monthly reset", () => {
  it("does not carry last month's surplus or overspending into the 1st", () => {
    const over = [food("2027-01-31", 10000), social("2027-01-31", 20000)];
    const feb = dailyBudgetStatuses(s, over, "2027-02-01");
    expect(feb.food).toMatchObject({ carryIn: 0, base: 1000, available: 1000, monthSpent: 0, monthBudget: 28000 });
    expect(feb.social).toMatchObject({ carryIn: 0, base: 1250, available: 1250, monthBudget: 35000 });
    const surplus = dailyBudgetStatus(s, [], "2027-02-01", "food");
    expect(surplus.carryIn).toBe(0);
    // 実際のお金の動き（貯金額）には前月の超過がそのまま残る
    expect(summarizeMonth(over, "2027-01", s).net).toBe(-30000);
  });

  it("stops at the month's end: the last day of a 31-day month has no new food budget", () => {
    const d = dailyBudgetStatus(s, [], "2027-01-31", "food");
    expect(d).toMatchObject({ base: 0, carryIn: 30000, available: 30000, tomorrowBase: null, monthBudget: 30000 });
  });

  it("starts counting from the setup date in the first month", () => {
    const setup = settingsFor({ setupDate: "2026-12-09" });
    const txs = [food("2026-12-08", 5000), social("2026-12-08", 5000), food("2026-12-09", 300)];
    const d = dailyBudgetStatuses(setup, txs, "2026-12-09");
    expect(d.food).toMatchObject({ startDate: "2026-12-09", carryIn: 0, base: 1000, todayRemaining: 700, monthBudget: 22000, monthSpent: 300 });
    expect(d.social.monthBudget).toBe(35000 - Math.floor((35000 * 8) / 31));
    expect(d.social.carryIn).toBe(0);
  });
});

describe("dates and settings", () => {
  it("switches the date at midnight Japan time", () => {
    expect(todayISO(new Date("2026-12-31T14:59:00Z"))).toBe("2026-12-31");
    expect(todayISO(new Date("2026-12-31T15:00:00Z"))).toBe("2027-01-01");
    expect(todayISO(new Date("2027-02-28T15:30:00Z"))).toBe("2027-03-01");
  });

  it("migrates old settings without losing other values", () => {
    const old = { ...settingsFor(), categoryBudgets: { rent: 26000, food: 30000, social: 10000, telecom: 5000 } } as Partial<Settings>;
    delete old.dailyBudgets;
    const m = migrateSettings(old);
    expect(m.categoryBudgets).toEqual({ rent: 26000, telecom: 5000 });
    expect(m.dailyBudgets?.food).toMatchObject({ dailyAmount: 1000, monthlyAmount: 30000 });
    expect(m.dailyBudgets?.social.monthlyAmount).toBe(35000);
    expect(m.livingBudget).toBe(old.livingBudget);
    expect(migrateSettings(m)).toBe(m);
  });

  it("upgrades an existing database and keeps all records", async () => {
    const name = `upgrade-${Date.now()}`;
    const v1 = new Dexie(name);
    v1.version(1).stores({
      settings: "id",
      accounts: "id, updatedAt",
      transactions: "id, date, type, status, fixedCostId, updatedAt",
      fixedCosts: "id, updatedAt",
      funds: "id, updatedAt",
      meta: "key",
    });
    const old = { ...settingsFor(), categoryBudgets: { rent: 26000, food: 30000, social: 10000 } } as Partial<Settings>;
    delete old.dailyBudgets;
    await v1.table("settings").put(old);
    await v1.table("transactions").bulkPut([food("2026-12-02", 1200), social("2026-12-03", 800)]);
    v1.close();

    const db = new AppDB(name);
    const st = await db.settings.get("settings");
    expect(st?.dailyBudgets.food.monthlyAmount).toBe(30000);
    expect(st?.categoryBudgets).toEqual({ rent: 26000 });
    expect(await db.transactions.count()).toBe(2);
    db.close();
    expect(DB_NAME).toBe("wh-planner");
  });

  it("restores old backups into the new format", () => {
    const old = { ...settingsFor(), categoryBudgets: { food: 30000, social: 10000 } } as Partial<Settings>;
    delete old.dailyBudgets;
    const file = parseBackup(
      JSON.stringify({ app: "wh-planner", schemaVersion: 1, exportedAt: "x", data: { settings: [old], accounts: [], transactions: [], fixedCosts: [], funds: [] } }),
    );
    expect(file.data.settings[0].dailyBudgets.social.monthlyAmount).toBe(35000);
    expect(file.data.settings[0].categoryBudgets).toEqual({});
  });

  it("rejects a category in both budgets", async () => {
    const db = new AppDB(`daily-${Date.now()}`);
    setDB(db);
    await expect(
      saveDailyBudgets({ food: { ...FOOD, categories: ["food", "social"] }, social: SOCIAL }),
    ).rejects.toBeInstanceOf(ValidationError);
    setDB(null);
  });
});

describe("dashboard, advice and report", () => {
  const data = appData({
    settings: s,
    accounts: [cash, main],
    transactions: [
      income("2027-01-01", 86000, main.id, { incomeSource: "allowance", incomeKind: "allowance" }),
      food("2027-01-01", 400),
      food("2027-01-02", 2500),
      social("2027-01-02", 500),
    ],
  });

  it("shows today's numbers for both budgets in the snapshot", () => {
    const snap = computeSnapshot(data, "2027-01-02");
    expect(snap.daily.food).toMatchObject({ carryIn: 600, available: 1600, todaySpent: 2500, todayRemaining: -900 });
    expect(snap.daily.social.todaySpent).toBe(500);
    // 余った予算は貯金額に足さない（貯金額は実際の収入−支出だけ）
    expect(snap.budget.summary.net).toBe(86000 - 3400);
  });

  it("explains that today's overspending comes out of tomorrow's budget", () => {
    const snap = computeSnapshot(data, "2027-01-02");
    const a = buildAdvice(data, snap).find((x) => x.id === "daily-today-over-food");
    expect(a?.text).toBe("食費が今日の予算を900円超えています。");
    expect(a?.detail).toBe("超えた分は明日の予算から差し引かれます（明日使える金額は100円）。");
  });

  it("reports the month's leftover without carrying it over", () => {
    const r = monthlyReport(data, "2027-01", "2027-02-03")!;
    expect(r.lines.find((l) => l.key === "daily-food")?.text).toBe(
      "食費は2,900円で、予算30,000円に対して27,100円余りました。余った分は翌月に繰り越さず、この月の貯金額に含まれています。",
    );
  });
});
