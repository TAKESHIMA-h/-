import { describe, expect, it } from "vitest";
import type { FixedCost } from "@/lib/types";
import { forecastMonth, planSummary, savingsForecast } from "@/lib/calc/forecast";
import { planScheduleChanges } from "@/lib/calc/schedule";
import { DAILY_BUDGET_LABELS, DEFAULT_CATEGORY_BUDGETS, EXPENSE_CATEGORY_LABELS } from "@/lib/constants";
import { accounts, appData, expense, income, settingsFor } from "./helpers";

const T0 = "2026-12-01T00:00:00.000Z";
const ACC = accounts();

/** 2027年の計画（収入186,000円・支出99,500円）どおりの設定 */
const settings = settingsFor({
  setupDate: "2026-12-01",
  livingBudget: 86000,
  categoryBudgets: { ...DEFAULT_CATEGORY_BUDGETS },
});

function monthly(p: Partial<FixedCost>): FixedCost {
  return {
    id: "fc",
    createdAt: T0,
    updatedAt: T0,
    deletedAt: null,
    name: "家賃",
    category: "rent",
    amount: 26000,
    dayOfMonth: 25,
    accountId: ACC.main.id,
    startMonth: "2026-12",
    endMonth: null,
    active: true,
    ...p,
  };
}

describe("plan summary", () => {
  it("shows the plan from the income targets and budgets: 186,000 − 99,500 = 86,500", () => {
    const p = planSummary(settings, { category: EXPENSE_CATEGORY_LABELS, daily: DAILY_BUDGET_LABELS });
    expect(p.income).toBe(186000);
    expect(p.expense).toBe(99500);
    expect(p.savings).toBe(86500);
    expect(p.annual).toBe(1038000);
    expect(p.expenseLines.map((l) => l.label)).toEqual(["家賃", "電気", "水道", "ガス", "食費", "交際費・その他"]);
  });
});

describe("savings forecast", () => {
  it("falls back to the income targets when nothing is scheduled", () => {
    const f = forecastMonth(appData({ settings }), "2027-03", "2026-12-10");
    expect(f.income).toBe(186000);
    expect(f.bySource.lalacoop).toMatchObject({ amount: 50000, basis: "target" });
    // 3月は31日なので食費の日次予算は上限の30,000円
    expect(f.expense).toBe(99500);
    expect(f.net).toBe(86500);
  });

  it("uses scheduled income instead of the target and never adds both", () => {
    const fish = [9, 16, 23].map((d) => income(`2027-03-${d}`, 9600, ACC.cash.id, { status: "planned", calendarRuleId: "r" }));
    const lala = income("2027-03-25", 52000, ACC.main.id, { status: "planned", incomeSource: "lalacoop" });
    const f = forecastMonth(appData({ settings, transactions: [...fish, lala] }), "2027-03", "2026-12-10");
    expect(f.bySource.fishing_port).toMatchObject({ amount: 28800, basis: "schedule" });
    expect(f.bySource.lalacoop.amount).toBe(52000);
    // 予定が目標より少ない未来の月は目標で見込む（まだ勤務予定を入れていないだけかもしれない）
    const one = forecastMonth(appData({ settings, transactions: [fish[0]] }), "2027-03", "2026-12-10");
    expect(one.bySource.fishing_port).toMatchObject({ amount: 20000, basis: "target" });
  });

  it("uses the recurring allowance amount instead of the target", () => {
    const allowance = monthly({ id: "al", name: "仕送り", type: "income", incomeSource: "allowance", amount: 80000, dayOfMonth: 1 });
    const data = appData({ settings, accounts: ACC.list, fixedCosts: [allowance] });
    const txs = planScheduleChanges(data, "2026-12-10", T0);
    const f = forecastMonth({ ...data, transactions: txs }, "2027-03", "2026-12-10");
    expect(f.bySource.allowance).toMatchObject({ amount: 80000, basis: "schedule" });
  });

  it("counts Uber Eats as net profit and does not count its fuel twice", () => {
    const txs = [
      income("2026-12-05", 12000, ACC.main.id, { incomeSource: "uber_eats" }),
      expense("2026-12-05", 2000, ACC.cash.id, { category: "fuel", businessSource: "uber_eats" }),
      expense("2026-12-06", 500, ACC.cash.id, { category: "food" }),
    ];
    const f = forecastMonth(appData({ settings, transactions: txs }), "2026-12", "2027-01-10");
    expect(f.kind).toBe("past");
    expect(f.bySource.uber_eats.amount).toBe(10000);
    expect(f.expense).toBe(500);
    expect(f.net).toBe(9500);
    expect(f.net).toBe(f.actualNet);
  });

  it("keeps spending above the budget when more has already been spent or planned", () => {
    const txs = [
      expense("2027-03-02", 40000, ACC.cash.id, { category: "social" }),
      expense("2027-03-20", 990, ACC.main.id, { category: "subscription", status: "planned", dailyBudgetKey: "none" }),
    ];
    const f = forecastMonth(appData({ settings, transactions: txs }), "2027-03", "2027-03-05");
    expect(f.dailyBudgets.social).toBe(40000);
    expect(f.expense).toBe(99500 + 5000 + 990);
  });

  it("totals the goal period and compares it with the minimum and ideal goals", () => {
    const f = savingsForecast(appData({ settings }), "2026-12-10");
    expect(f.months).toHaveLength(12);
    // 2月は28日なので食費が28,000円
    expect(f.total).toBe(86500 * 12 + 2000);
    expect(f.minGoal).toBe(1000000);
    expect(f.idealGoal).toBe(1200000);
    expect(f.vsMin).toBe(f.total - 1000000);
    expect(f.vsIdeal).toBeLessThan(0);
  });
});
